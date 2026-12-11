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

    def test_real_shopee_checkout_bar(self) -> None:
        # Layout of a real checkout screen: 'Total 1 Produk' and 'Hemat' must
        # not be taken for the amount to pay; 'Batal Pesanan' is never tapped.
        boxes = [
            OcrTextBox("Total 1 Produk", 1.0, 40, 1500, 400, 1550),
            OcrTextBox("Rp15.929.500", 1.0, 700, 1500, 1040, 1550),
            OcrTextBox("Total Rp15.140.050", 1.0, 300, 2200, 700, 2250),
            OcrTextBox("Hemat Rp995.950", 1.0, 420, 2260, 700, 2300),
            OcrTextBox("Batal Pesanan", 1.0, 40, 1800, 400, 1860),
            OcrTextBox("Buat Pesanan", 1.0, 740, 2180, 1080, 2320),
        ]
        self.assertEqual(extract_total_price(boxes), 15140050)
        self.assertEqual(classify_shopee_screen(boxes), Stage.CHECKOUT)
        btn = find_best_box(boxes, ["Buat Pesanan"])
        assert btn is not None
        self.assertEqual(btn.text, "Buat Pesanan")
        self.assertIsNone(find_best_box(boxes[:5], ["Buat Pesanan"]))
        # Flash price without thousands group.
        self.assertEqual(extract_total_price([OcrTextBox("Total Rp12", 1.0, 300, 2200, 700, 2250)]), 12)

    def test_real_shopee_product_and_sheet(self) -> None:
        from app.ocr_scanner import extract_sheet_price
        product = [
            OcrTextBox("Harga Spesial Live", 1.0, 40, 1300, 500, 1350),
            OcrTextBox("Bel Veagan Voucher", 0.6, 560, 2240, 1040, 2290),
            OcrTextBox("Rp15.056.550", 0.9, 620, 2300, 980, 2340),
        ]
        self.assertEqual(classify_shopee_screen(product), Stage.PRODUCT_PAGE)
        self.assertIsNotNone(find_best_box(product, ["Beli Dengan Voucher"]))
        sheet = [
            OcrTextBox("Rp12", 1.0, 300, 1250, 500, 1320),
            OcrTextBox("Rp15.929.500", 1.0, 520, 1260, 800, 1310),  # crossed out
            OcrTextBox("Stok: 83", 1.0, 300, 1330, 500, 1370),
            OcrTextBox("Jumlah", 1.0, 40, 1900, 200, 1950),
            OcrTextBox("Rp1.254.713 x 12 bulan", 1.0, 40, 2000, 600, 2050),
            OcrTextBox("Bell Sekarang", 0.7, 0, 2280, 1080, 2400),
        ]
        self.assertEqual(classify_shopee_screen(sheet), Stage.VARIANT_SHEET)
        self.assertEqual(extract_sheet_price(sheet), 12)
        self.assertIsNotNone(find_best_box(sheet, ["Beli Sekarang"], min_y_ratio=0.5))
        popup = [OcrTextBox("Silakan pilih metode pembayaran", 1.0, 100, 1100, 980, 1180)]
        self.assertEqual(classify_shopee_screen(popup), Stage.PAYMENT_REQUIRED)

    def test_binarize_turns_white_on_orange_button_into_dark_text(self) -> None:
        try:
            from PIL import Image, ImageDraw
        except ImportError:
            self.skipTest("Pillow not installed")
        from app.ocr_scanner import ocr_binarize
        img = Image.new("RGB", (400, 300), (255, 255, 255))
        d = ImageDraw.Draw(img)
        d.rectangle([60, 80, 340, 220], fill=(0xEE, 0x4D, 0x2D))   # button
        d.rectangle([180, 140, 220, 160], fill=(255, 255, 255))   # white label
        d.rectangle([20, 20, 60, 30], fill=(30, 30, 30))          # normal dark text
        g = ocr_binarize(img, 1.0)
        self.assertEqual(g.getpixel((200, 150)), 0)    # label -> black
        self.assertEqual(g.getpixel((120, 120)), 255)  # button colour -> white
        self.assertEqual(g.getpixel((61, 81)), 255)    # no frame around the button
        self.assertEqual(g.getpixel((40, 25)), 0)      # dark text stays dark
        self.assertEqual(g.getpixel((10, 10)), 255)

    def test_waits_for_new_screen_after_tap(self) -> None:
        try:
            from PIL import Image
        except ImportError:
            self.skipTest("Pillow not installed")
        from app.ocr_scanner import ScreenOcrScanner, screen_thumb

        old = Image.new("RGB", (108, 240), (255, 255, 255))
        moving = Image.new("RGB", (108, 240), (255, 255, 255))
        moving.paste((240, 80, 40), (0, 200, 108, 240))  # sheet sliding in
        new = Image.new("RGB", (108, 240), (255, 255, 255))
        new.paste((240, 80, 40), (0, 120, 108, 240))     # sheet in place
        frames = [old, old, moving, new, new, new]
        scanner = ScreenOcrScanner()

        def fake_capture(_serial: str) -> object:
            scanner.last_capture_ms = 30.0
            return frames.pop(0) if len(frames) > 1 else frames[0]

        scanner.capture_screen_image = fake_capture  # type: ignore[method-assign]
        image, captures = scanner._capture_after_change("X", screen_thumb(old), 1.0)
        self.assertIs(image, new)
        self.assertGreaterEqual(captures, 3)
        # Without a tap hint: one capture, no waiting.
        frames[:] = [old, new]
        image, captures = scanner._capture_after_change("X", None, 1.0)
        self.assertIs(image, old)
        self.assertEqual(captures, 0)

    def test_scrcpy_window_geometry_and_wm_size(self) -> None:
        from app.ocr_scanner import parse_wm_size
        from app.window_capture import fit_content_rect

        self.assertEqual(fit_content_rect(410, 934, 1080, 2460), (0, 0, 410, 934))
        # Window made wider than the phone: black bars left and right.
        self.assertEqual(fit_content_rect(600, 934, 1080, 2460), (95, 0, 410, 934))
        self.assertEqual(parse_wm_size("Physical size: 1080x2460\n"), (1080, 2460))
        self.assertEqual(parse_wm_size("Physical size: 1080x2460\nOverride size: 720x1640\n"), (720, 1640))
        self.assertIsNone(parse_wm_size("error"))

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
