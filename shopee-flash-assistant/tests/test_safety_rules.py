import unittest
from app.audit_log import mask_serial, redact_text
from app.device_manager import AdbDevice, DeviceManager
from app.ocr_scanner import (
    OcrTextBox,
    classify_shopee_screen,
    detect_challenge_text,
    group_tesseract_words,
    decode_raw_screencap,
    extract_total_price,
    find_best_box,
    match_target_box,
    parse_uiautomator_xml,
    Stage,
)
from app.rust_client import ALLOWLISTED_ACTIONS
from app.scrcpy_manager import ScrcpyManager
from app.session_manager import SaleSession, parse_rupiah_input, parse_start_time, validate_shopee_url
from app.state import AssistantState, can_transition


class SafetyRulesTest(unittest.TestCase):
    def test_state_transitions(self) -> None:
        self.assertFalse(can_transition(AssistantState.DISCONNECTED, AssistantState.AUTO_RUNNING))
        self.assertTrue(can_transition(AssistantState.AUTO_RUNNING, AssistantState.WAITING_FOR_CAPTCHA))
        self.assertTrue(can_transition(AssistantState.WAITING_FOR_CAPTCHA, AssistantState.AUTO_RUNNING))
        self.assertTrue(can_transition(AssistantState.AUTO_RUNNING, AssistantState.FAILED_OR_CANCELLED))

    def test_unknown_actions_rejected_from_allowlist(self) -> None:
        self.assertIn("open_shopee_url", ALLOWLISTED_ACTIONS)
        self.assertNotIn("shell_exec", ALLOWLISTED_ACTIONS)
        self.assertNotIn("bypass_captcha", ALLOWLISTED_ACTIONS)
        self.assertNotIn("type_pin", ALLOWLISTED_ACTIONS)
        self.assertIn("press_back", ALLOWLISTED_ACTIONS)

    def test_shopee_url_validation(self) -> None:
        self.assertEqual(
            validate_shopee_url("https://shopee.co.id/product/123/456"),
            "https://shopee.co.id/product/123/456",
        )
        self.assertEqual(
            validate_shopee_url("https://shopee.co.id/flash_sale"),
            "https://shopee.co.id/flash_sale",
        )
        self.assertEqual(
            validate_shopee_url("https://s.shopee.co.id/9f2aBC"),
            "https://s.shopee.co.id/9f2aBC",
        )
        with self.assertRaises(ValueError):
            validate_shopee_url("https://evil.com/shopee.co.id")
        with self.assertRaises(ValueError):
            validate_shopee_url("https://shopee.co.id/x;rm -rf /")
        with self.assertRaises(ValueError):
            validate_shopee_url("javascript:alert(1)")

    def test_scrcpy_command_builder(self) -> None:
        mgr = ScrcpyManager()
        cmd = mgr.build_command("R5CW40ABC12", window_title="Shopee Mirror")
        self.assertEqual(cmd[0], "scrcpy")
        self.assertIn("--serial", cmd)
        self.assertIn("R5CW40ABC12", cmd)
        self.assertIn("--always-on-top", cmd)

    def test_ocr_locates_scrolled_button_by_text(self) -> None:
        boxes = [
            OcrTextBox(text="BAKPIA JUWARA SATOE", confidence=0.96, left=420, top=640, right=980, bottom=720),
            OcrTextBox(text="Beli Dengan Voucher", confidence=0.94, left=560, top=2160, right=1040, bottom=2260),
        ]
        res = match_target_box(boxes, ["Beli Dengan Voucher", "Beli Sekarang"])
        self.assertTrue(res.found)
        self.assertFalse(res.challenge_detected)
        self.assertIsNotNone(res.matched_box)
        assert res.matched_box is not None
        self.assertEqual(res.matched_box.center_x, 800)
        self.assertEqual(res.matched_box.center_y, 2210)

        # Product text scan anywhere on scrolled Flash Sale list
        prod_res = match_target_box(boxes, ["BAKPIA JUWARA SATOE"])
        self.assertTrue(prod_res.found)
        assert prod_res.matched_box is not None
        self.assertEqual(prod_res.matched_box.center_x, 700)
        self.assertEqual(prod_res.matched_box.center_y, 680)

    def test_ocr_detects_captcha(self) -> None:
        captcha_boxes = [
            OcrTextBox(text="Geser untuk verifikasi", confidence=0.95, left=100, top=500, right=900, bottom=600),
            OcrTextBox(text="Beli Sekarang", confidence=0.92, left=500, top=2000, right=1000, bottom=2100),
        ]
        self.assertIsNotNone(detect_challenge_text(captcha_boxes))
        res = match_target_box(captcha_boxes, ["Beli Sekarang"])
        self.assertFalse(res.found)
        self.assertTrue(res.challenge_detected)
        self.assertEqual(classify_shopee_screen(captcha_boxes), Stage.CAPTCHA)

    def test_whole_word_matching_avoids_false_hits(self) -> None:
        boxes = [
            OcrTextBox(text="Batas pembelian 1", confidence=0.9, left=40, top=900, right=400, bottom=950),
            OcrTextBox(text="Beli Sekarang", confidence=0.9, left=600, top=2200, right=1040, bottom=2300),
        ]
        box = find_best_box(boxes, ["Beli"])
        assert box is not None
        self.assertEqual(box.text, "Beli Sekarang")

    def test_fuzzy_match_tolerates_small_ocr_misreads(self) -> None:
        boxes = [OcrTextBox(text="Buat Pesana", confidence=0.8, left=720, top=2200, right=1080, bottom=2340)]
        self.assertIsNotNone(find_best_box(boxes, ["Buat Pesanan"]))
        self.assertIsNone(find_best_box(boxes, ["Beli Sekarang"]))

    def test_ocr_grayscale_gives_contrast_to_white_on_orange(self) -> None:
        try:
            from PIL import Image
        except ImportError:
            self.skipTest("Pillow not installed")
        from app.ocr_scanner import ocr_grayscale
        img = Image.new("RGB", (2, 1))
        img.putpixel((0, 0), (0xEE, 0x4D, 0x2D))  # Shopee orange
        img.putpixel((1, 0), (255, 255, 255))     # white text
        g = ocr_grayscale(img)
        self.assertLess(g.getpixel((0, 0)), 60)
        self.assertEqual(g.getpixel((1, 0)), 255)

    def test_classify_shopee_screen_stages_and_checkout_boundary(self) -> None:
        flash_boxes = [
            OcrTextBox(text="FLASH SALE", confidence=0.98, left=40, top=120, right=400, bottom=180),
            OcrTextBox(text="12:00 Sedang Berjalan", confidence=0.95, left=40, top=200, right=500, bottom=250),
        ]
        self.assertEqual(classify_shopee_screen(flash_boxes), "FLASH_SALE_LIST")

        checkout_boxes = [
            OcrTextBox(text="Metode Pembayaran", confidence=0.97, left=40, top=1200, right=500, bottom=1260),
            OcrTextBox(text="Buat Pesanan", confidence=0.98, left=600, top=2200, right=1040, bottom=2300),
        ]
        self.assertEqual(classify_shopee_screen(checkout_boxes), Stage.CHECKOUT)
        order_btn = find_best_box(checkout_boxes, ["Buat Pesanan"])
        assert order_btn is not None
        self.assertEqual((order_btn.center_x, order_btn.center_y), (820, 2250))

        sheet_boxes = [
            OcrTextBox(text="Jumlah", confidence=1.0, left=40, top=1900, right=200, bottom=1950),
            OcrTextBox(text="Beli Sekarang", confidence=1.0, left=0, top=2200, right=1080, bottom=2300),
        ]
        self.assertEqual(classify_shopee_screen(sheet_boxes), Stage.VARIANT_SHEET)
        pin_boxes = [OcrTextBox(text="Masukkan PIN ShopeePay", confidence=1.0, left=0, top=300, right=1080, bottom=400)]
        self.assertEqual(classify_shopee_screen(pin_boxes), Stage.PIN_ENTRY)

    def test_extract_total_price(self) -> None:
        same_box = [OcrTextBox(text="Total Pembayaran Rp123.456", confidence=1.0, left=40, top=2200, right=600, bottom=2260)]
        self.assertEqual(extract_total_price(same_box), 123456)
        same_row = [
            OcrTextBox(text="Total Pembayaran", confidence=1.0, left=300, top=2200, right=600, bottom=2250),
            OcrTextBox(text="Rp 99.000", confidence=1.0, left=620, top=2205, right=800, bottom=2250),
            OcrTextBox(text="Buat Pesanan", confidence=1.0, left=820, top=2180, right=1080, bottom=2300),
        ]
        self.assertEqual(extract_total_price(same_row), 99000)
        stacked = [
            OcrTextBox(text="Total Pembayaran", confidence=1.0, left=300, top=2180, right=600, bottom=2220),
            OcrTextBox(text="Rp15.500", confidence=1.0, left=380, top=2230, right=600, bottom=2280),
        ]
        self.assertEqual(extract_total_price(stacked), 15500)
        self.assertIsNone(extract_total_price([OcrTextBox("Buat Pesanan", 1.0, 0, 0, 10, 10)]))

    def test_decode_raw_screencap(self) -> None:
        import struct
        w, h = 4, 2
        pixels = bytes(range(w * h * 4))
        for header in (struct.pack("<III", w, h, 1), struct.pack("<IIII", w, h, 1, 0)):
            decoded = decode_raw_screencap(header + pixels)
            assert decoded is not None
            self.assertEqual(decoded[:3], (w, h, "RGBA"))
            self.assertEqual(decoded[3], pixels)
        self.assertIsNone(decode_raw_screencap(b"\x89PNG\r\n\x1a\n" + b"0" * 64))

    def test_uiautomator_and_tesseract_parsers(self) -> None:
        sample_xml = (
            'UI hierchary dumped to: /dev/tty'
            '<hierarchy rotation="0">'
            '<node text="Beli Dengan Voucher" content-desc="" bounds="[560,2160][1040,2260]" />'
            '</hierarchy>'
        )
        ui_boxes = parse_uiautomator_xml(sample_xml)
        self.assertEqual(len(ui_boxes), 1)
        self.assertEqual(ui_boxes[0].text, "Beli Dengan Voucher")
        self.assertEqual(ui_boxes[0].center_x, 800)
        self.assertEqual(ui_boxes[0].center_y, 2210)

        tess_data = {
            "text": ["Beli", "Dengan", "Voucher"],
            "conf": ["95", "92", "94"],
            "left": [560, 650, 810],
            "top": [2170, 2170, 2170],
            "width": [80, 150, 230],
            "height": [80, 80, 80],
            "block_num": [1, 1, 1],
            "par_num": [1, 1, 1],
            "line_num": [1, 1, 1],
        }
        tess_boxes = group_tesseract_words(tess_data)
        self.assertEqual(len(tess_boxes), 1)
        self.assertEqual(tess_boxes[0].text, "Beli Dengan Voucher")
        self.assertEqual(tess_boxes[0].left, 560)
        self.assertEqual(tess_boxes[0].right, 1040)

    def test_multi_device_requires_explicit_selection(self) -> None:
        devices = [
            AdbDevice(serial="DEV001", state="device", model="Galaxy"),
            AdbDevice(serial="DEV002", state="device", model="Pixel"),
        ]
        with self.assertRaises(ValueError):
            DeviceManager.validate_selected_device(devices, None)

    def test_session_validation_and_inputs(self) -> None:
        from datetime import datetime
        s = SaleSession(session_id="s1")
        self.assertEqual(len(s.validate_for_auto_buy()), 2)
        s = SaleSession(session_id="s1", shopee_url="https://shopee.co.id/a-i.1.2", device_serial="X")
        self.assertEqual(s.validate_for_auto_buy(), [])
        now = datetime(2026, 12, 10, 11, 59, 0)
        self.assertEqual(parse_start_time("12:00:00", now), datetime(2026, 12, 10, 12, 0, 0).timestamp())
        self.assertIsNone(parse_start_time("11:00", now))
        self.assertIsNone(parse_start_time("", now))
        with self.assertRaises(ValueError):
            parse_start_time("25:00", now)
        self.assertEqual(parse_rupiah_input("Rp 150.000"), 150000)
        self.assertIsNone(parse_rupiah_input(""))

    def test_redaction_strips_secrets_and_masks_serial(self) -> None:
        out = redact_text("password=secret123 otp=849201 token=abcXYZ987")
        self.assertNotIn("secret123", out)
        self.assertNotIn("849201", out)
        self.assertNotIn("abcXYZ987", out)
        self.assertEqual(mask_serial("R5CW40ABC12"), "R5C***C12")


if __name__ == "__main__":
    unittest.main()
