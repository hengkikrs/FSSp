"""End-to-end tests of the auto-buy loop against a simulated Shopee app."""
import threading
import unittest
from typing import Optional

from app.auto_runner import AutoBuyConfig, AutoBuyRunner, RunStatus
from app.ocr_scanner import OcrTextBox

URL = "https://shopee.co.id/produk-i.1.2"


class FakeClock:
    def __init__(self, start: float = 1_000_000.0) -> None:
        self.t = start

    def time(self) -> float:
        return self.t

    def sleep(self, dt: float) -> None:
        self.t += max(dt, 0.001)


def box(text: str, l: int, t: int, r: int, b: int) -> OcrTextBox:
    return OcrTextBox(text=text, confidence=1.0, left=l, top=t, right=r, bottom=b)


BUY_BTN = box("Beli Sekarang", 540, 2200, 1080, 2340)
SHEET_BTN = box("Beli Sekarang", 0, 2200, 1080, 2340)
HITAM = box("Hitam", 60, 1500, 300, 1580)
PUTIH = box("Putih", 340, 1500, 580, 1580)
ORDER_BTN = box("Buat Pesanan", 720, 2200, 1080, 2340)


class FakeShopee:
    """Minimal model of the Shopee app: product -> variant sheet -> checkout -> done."""

    def __init__(
        self,
        clock: FakeClock,
        sale_start: float,
        *,
        read_s: float = 0.5,
        tap_s: float = 0.2,
        captcha_reads: int = 0,
        totals: Optional[list[int]] = None,
        pin_after_order: bool = False,
        sold_out: bool = False,
        start_screen: str = "product",
        loading_reads: int = 0,
        fast_read_s: Optional[float] = None,
        hang_after_order: bool = False,
        price_live_at: Optional[float] = None,
        payment_popup_reads: int = 0,
        standby_total: Optional[int] = None,
    ) -> None:
        self.clock = clock
        self.sale_start = sale_start
        self.read_s = read_s
        self.tap_s = tap_s
        self.captcha_reads = captcha_reads
        self.totals = totals or [10_000]
        self.pin_after_order = pin_after_order
        self.sold_out = sold_out
        self.screen = start_screen
        self.selected: set[str] = set()
        self.taps: list[tuple[float, str]] = []
        self.alerts: list[str] = []
        self.urls_opened = 0
        self.backs = 0
        self.orders = 0
        self.early_taps = 0
        self.checkout_visits = 0
        self.loading_reads = loading_reads
        self.loading = 0
        self.hang_after_order = hang_after_order
        self.fast_reads = 0
        self.price_live_at = price_live_at
        self.payment_popup_reads = payment_popup_reads
        self.popup_left = 0
        self.standby_total = standby_total
        self.expect_changes = 0
        self.warm_ups = 0
        if fast_read_s is not None:
            self.fast_read_s = fast_read_s
            self.read_screen_fast = self._read_fast  # type: ignore[method-assign]

    # DeviceIO -------------------------------------------------------------
    def _read_fast(self) -> list[OcrTextBox]:
        self.fast_reads += 1
        boxes = self._screen_boxes(self.fast_read_s)
        return [b for b in boxes if b.top >= 480]  # lower 80% only

    def read_screen(self) -> list[OcrTextBox]:
        return self._screen_boxes(self.read_s)

    def _screen_boxes(self, cost: float) -> list[OcrTextBox]:
        self.clock.sleep(cost)
        if self.loading > 0:
            self.loading -= 1
            return [box("Memuat...", 400, 1150, 680, 1200)]
        title = box("Produk Flash Sale Keren", 40, 900, 1040, 980)
        if self.screen == "product":
            if self.sold_out:
                return [title, box("Stok Habis", 540, 2200, 1080, 2340)]
            if self.clock.time() < self.sale_start:
                return [title, box("Flash Sale dimulai dalam 00:00:05", 40, 1000, 900, 1060), BUY_BTN]
            return [title, box("Flash Sale Rp10.000", 40, 1000, 900, 1060), BUY_BTN]
        if self.screen == "blank":
            return []
        if self.screen == "sheet":
            price = "Rp10.000"
            if self.price_live_at is not None:
                live = self.clock.time() >= self.price_live_at
                price = "Rp12" if live else "Rp15.056.550"
            return [title, box(price, 300, 1250, 700, 1320), HITAM, PUTIH, box("Jumlah", 60, 1900, 260, 1960), SHEET_BTN]
        if self.screen == "captcha":
            self.captcha_reads -= 1
            if self.captcha_reads <= 0:
                self.screen = "checkout"  # user solved it
            return [box("Geser untuk verifikasi", 100, 1000, 980, 1100)]
        if self.screen == "checkout":
            if self.checkout_visits == 0 and self.standby_total is not None:
                total = self.standby_total  # checkout opened by the user before the sale
            else:
                total = self.totals[min(self.checkout_visits - 1, len(self.totals) - 1)]
            return [
                box("Metode Pembayaran", 40, 1500, 600, 1560),
                box("Total Pembayaran", 300, 2230, 700, 2270),
                box(f"Rp{total:,}".replace(",", "."), 300, 2280, 700, 2320),
                ORDER_BTN,
            ]
        if self.screen == "payment":
            self.popup_left -= 1
            if self.popup_left <= 0:
                self.screen = "checkout"  # user picked a payment method
            return [box("Silakan pilih metode pembayaran", 100, 1100, 980, 1180), box("OK", 480, 1300, 600, 1360)]
        if self.screen == "pin":
            return [box("Masukkan PIN ShopeePay", 100, 400, 980, 480)]
        if self.screen == "done":
            return [box("Pesanan Berhasil Dibuat", 100, 400, 980, 480), box("Menunggu Pembayaran", 100, 500, 980, 560)]
        raise AssertionError(self.screen)

    def tap(self, x: int, y: int) -> None:
        self.clock.sleep(self.tap_s)
        hit = lambda b: b.left <= x <= b.right and b.top <= y <= b.bottom  # noqa: E731
        before = self.screen
        self.taps.append((self.clock.time(), self.screen))
        if self.screen == "product" and hit(BUY_BTN):
            if self.clock.time() < self.sale_start:
                self.early_taps += 1
            self.screen = "sheet"
        elif self.screen == "sheet":
            if hit(HITAM):
                self.selected ^= {"hitam"}
            elif hit(PUTIH):
                self.selected ^= {"putih"}
            elif hit(SHEET_BTN) and self.selected:
                self.checkout_visits += 1
                self.screen = "captcha" if self.captcha_reads else "checkout"
        elif self.screen == "checkout" and hit(ORDER_BTN):
            if self.payment_popup_reads:
                self.popup_left, self.payment_popup_reads = self.payment_popup_reads, 0
                self.screen = "payment"
                return
            self.orders += 1
            self.screen = "pin" if self.pin_after_order else "done"
            if self.hang_after_order:
                self.screen = "blank"
        if self.screen != before:
            self.loading = self.loading_reads

    def back(self) -> None:
        self.backs += 1
        if self.screen == "checkout":
            self.screen = "product"
            self.selected.clear()

    def open_url(self, url: str) -> None:
        self.urls_opened += 1
        self.clock.sleep(0.5)
        self.screen = "product"
        self.selected.clear()

    def alert(self, message: str) -> None:
        self.alerts.append(message)

    def expect_change(self) -> None:
        self.expect_changes += 1

    def warm_up(self) -> str:
        self.warm_ups += 1
        self.clock.sleep(2.0)  # e.g. first ADB capture + Tesseract start
        return "ok"


def make(clock: FakeClock, shop: FakeShopee, **cfg: object) -> AutoBuyRunner:
    config = AutoBuyConfig(shopee_url=URL, variant_labels=("Hitam",), **cfg)  # type: ignore[arg-type]
    return AutoBuyRunner(shop, config, clock=clock.time, sleep=clock.sleep)


class AutoRunnerTest(unittest.TestCase):
    def test_full_flow_waits_for_start_and_places_order(self) -> None:
        clock = FakeClock()
        start = clock.time() + 20
        shop = FakeShopee(clock, start)
        result = make(clock, shop, start_at=start, max_total_price=15_000).run()
        self.assertEqual(result.status, RunStatus.ORDER_PLACED, result.message)
        self.assertEqual(shop.orders, 1)
        self.assertEqual(shop.early_taps, 0)
        # First tap goes to the pre-scanned button without a screen read.
        assert result.first_tap_delay_ms is not None
        self.assertLess(result.first_tap_delay_ms, 250)
        self.assertGreaterEqual(shop.taps[0][0], start)
        self.assertLess(shop.taps[0][0] - start, 0.25)
        self.assertEqual(shop.selected, {"hitam"})

    def test_warm_up_runs_before_start_and_taps_hint_screen_change(self) -> None:
        clock = FakeClock()
        shop = FakeShopee(clock, clock.time())
        result = make(clock, shop).run()
        self.assertEqual(result.status, RunStatus.ORDER_PLACED, result.message)
        self.assertEqual(shop.warm_ups, 1)
        # Warm-up time is not counted as bot time.
        self.assertLess(result.elapsed_s, 4.0)
        # BELI, KONFIRMASI_VARIASI and BUAT_PESANAN open a new screen.
        self.assertEqual(shop.expect_changes, 3)

    def test_checkout_standby_orders_at_start_when_price_is_live(self) -> None:
        clock = FakeClock()
        start = clock.time() + 20
        shop = FakeShopee(clock, start, start_screen="checkout", standby_total=12_000)
        result = make(clock, shop, start_at=start, max_total_price=15_000, refresh_on_start=True).run()
        self.assertEqual(result.status, RunStatus.ORDER_PLACED, result.message)
        self.assertEqual(shop.urls_opened, 0)
        self.assertEqual(shop.orders, 1)
        self.assertGreaterEqual(shop.taps[0][0], start)
        self.assertLess(shop.taps[0][0] - start, 1.0)

    def test_checkout_standby_with_old_price_reloads_product(self) -> None:
        clock = FakeClock()
        start = clock.time() + 20
        shop = FakeShopee(clock, start, start_screen="checkout", standby_total=15_140_050)
        result = make(clock, shop, start_at=start, max_total_price=15_000, refresh_on_start=True).run()
        self.assertEqual(result.status, RunStatus.ORDER_PLACED, result.message)
        self.assertEqual(shop.urls_opened, 1)
        self.assertEqual(shop.orders, 1)
        self.assertTrue(all(t >= start for t, _ in shop.taps))

    def test_captcha_pauses_then_resumes_automatically(self) -> None:
        clock = FakeClock()
        shop = FakeShopee(clock, clock.time(), captcha_reads=6)
        result = make(clock, shop).run()
        self.assertEqual(result.status, RunStatus.ORDER_PLACED, result.message)
        self.assertEqual(len([a for a in shop.alerts if "CAPTCHA" in a]), 1)
        self.assertEqual(shop.orders, 1)
        # No taps while the CAPTCHA was on screen.
        self.assertFalse(any(screen == "captcha" for _, screen in shop.taps))

    def test_captcha_uses_fast_reads_and_reports_timings(self) -> None:
        clock = FakeClock()
        shop = FakeShopee(clock, clock.time(), captcha_reads=10, fast_read_s=0.2)
        result = make(clock, shop).run()
        self.assertEqual(result.status, RunStatus.ORDER_PLACED, result.message)
        self.assertGreaterEqual(shop.fast_reads, 9)
        self.assertGreater(result.captcha_s, 1.0)
        self.assertEqual(len(result.captcha_resume_ms), 1)
        # last CAPTCHA read -> fast read sees checkout -> tap: ~0.2 s + tap 0.2 s
        self.assertLessEqual(result.captcha_resume_ms[0], 450)
        self.assertIsNotNone(result.place_order_ms)

    def test_loading_screens_do_not_trigger_reload(self) -> None:
        clock = FakeClock()
        shop = FakeShopee(clock, clock.time(), loading_reads=3)
        result = make(clock, shop).run()
        self.assertEqual(result.status, RunStatus.ORDER_PLACED, result.message)
        self.assertEqual(shop.urls_opened, 0)
        self.assertEqual(shop.orders, 1)

    def test_never_buys_again_after_place_order(self) -> None:
        clock = FakeClock()
        shop = FakeShopee(clock, clock.time(), hang_after_order=True)
        result = make(clock, shop, post_order_wait_s=5).run()
        self.assertEqual(result.status, RunStatus.ORDER_UNCONFIRMED)
        self.assertEqual(shop.orders, 1)
        self.assertEqual(shop.urls_opened, 0)

    def test_price_above_limit_reloads_product_and_retries(self) -> None:
        clock = FakeClock()
        shop = FakeShopee(clock, clock.time(), totals=[50_000, 50_000, 12_000])
        result = make(clock, shop, max_total_price=15_000).run()
        self.assertEqual(result.status, RunStatus.ORDER_PLACED, result.message)
        self.assertEqual(shop.urls_opened, 2)
        self.assertEqual(shop.orders, 1)

    def test_high_sheet_price_reloads_before_checkout(self) -> None:
        # Product opened just before 12:00: the sheet still shows the normal
        # price. The bot must reload instead of going to checkout.
        clock = FakeClock()
        shop = FakeShopee(clock, clock.time(), price_live_at=clock.time() + 6, totals=[80_512])
        result = make(clock, shop, max_total_price=100_000).run()
        self.assertEqual(result.status, RunStatus.ORDER_PLACED, result.message)
        self.assertGreaterEqual(shop.urls_opened, 1)
        self.assertEqual(shop.checkout_visits, 1)
        self.assertEqual(shop.orders, 1)

    def test_tiny_total_is_confirmed_then_ordered(self) -> None:
        clock = FakeClock()
        shop = FakeShopee(clock, clock.time(), price_live_at=clock.time(), totals=[12])
        result = make(clock, shop, max_total_price=100_000).run()
        self.assertEqual(result.status, RunStatus.ORDER_PLACED, result.message)

    def test_total_far_below_item_price_is_not_trusted(self) -> None:
        # Sheet showed Rp10.000, checkout "total" reads Rp12 (cut-off read).
        clock = FakeClock()
        shop = FakeShopee(clock, clock.time(), totals=[12])
        result = make(clock, shop, max_total_price=15_000).run()
        self.assertEqual(result.status, RunStatus.ERROR)
        self.assertEqual(shop.orders, 0)

    def test_payment_method_popup_is_manual_then_resumes(self) -> None:
        clock = FakeClock()
        shop = FakeShopee(clock, clock.time(), payment_popup_reads=5)
        logs: list[tuple[str, str]] = []
        config = AutoBuyConfig(shopee_url=URL, variant_labels=("Hitam",))
        runner = AutoBuyRunner(shop, config, lambda e, m: logs.append((e, m)), clock=clock.time, sleep=clock.sleep)
        result = runner.run()
        self.assertEqual(result.status, RunStatus.ORDER_PLACED, result.message)
        self.assertEqual(shop.orders, 1)
        self.assertEqual(len([a for a in shop.alerts if "PEMBAYARAN" in a]), 1)
        self.assertIn("PAYMENT_SELECTED", [e for e, _ in logs])
        self.assertFalse(any(screen == "payment" for _, screen in shop.taps))

    def test_old_order_page_is_ignored_before_place_order(self) -> None:
        clock = FakeClock()
        shop = FakeShopee(clock, clock.time(), start_screen="done")
        result = make(clock, shop).run()
        self.assertEqual(result.status, RunStatus.ORDER_PLACED, result.message)
        self.assertEqual(shop.orders, 1)
        self.assertEqual(shop.urls_opened, 1)

    def test_unknown_screen_reloads_are_limited(self) -> None:
        clock = FakeClock()
        shop = FakeShopee(clock, clock.time(), start_screen="blank")
        shop.open_url = lambda url: setattr(shop, "urls_opened", shop.urls_opened + 1)  # type: ignore[method-assign]
        result = make(clock, shop, max_runtime_s=30).run()
        self.assertEqual(result.status, RunStatus.TIMEOUT)
        # 3 quick reloads, then one every 10 s instead of every 2.5 s.
        self.assertLessEqual(shop.urls_opened, 6)
        self.assertEqual(len([a for a in shop.alerts if "tidak dikenali" in a]), 1)

    def test_price_limit_never_places_order(self) -> None:
        clock = FakeClock()
        shop = FakeShopee(clock, clock.time(), totals=[50_000])
        result = make(clock, shop, max_total_price=15_000, max_price_retries=2).run()
        self.assertEqual(result.status, RunStatus.PRICE_LIMIT)
        self.assertEqual(shop.orders, 0)

    def test_dry_run_stops_before_order(self) -> None:
        clock = FakeClock()
        shop = FakeShopee(clock, clock.time())
        result = make(clock, shop, dry_run=True).run()
        self.assertEqual(result.status, RunStatus.DRY_RUN_DONE)
        self.assertEqual(shop.orders, 0)
        self.assertEqual(shop.screen, "checkout")

    def test_manual_order_mode(self) -> None:
        clock = FakeClock()
        shop = FakeShopee(clock, clock.time())
        result = make(clock, shop, auto_place_order=False).run()
        self.assertEqual(result.status, RunStatus.CHECKOUT_READY)
        self.assertEqual(shop.orders, 0)

    def test_pin_screen_is_left_to_user(self) -> None:
        clock = FakeClock()
        shop = FakeShopee(clock, clock.time(), pin_after_order=True)
        result = make(clock, shop).run()
        self.assertEqual(result.status, RunStatus.NEEDS_PIN)
        self.assertEqual(shop.orders, 1)

    def test_sold_out_stops(self) -> None:
        clock = FakeClock()
        shop = FakeShopee(clock, clock.time(), sold_out=True)
        result = make(clock, shop).run()
        self.assertEqual(result.status, RunStatus.SOLD_OUT)
        self.assertEqual(shop.taps, [])

    def test_unknown_screen_reloads_product_link(self) -> None:
        clock = FakeClock()
        shop = FakeShopee(clock, clock.time(), start_screen="blank")
        result = make(clock, shop).run()
        self.assertEqual(result.status, RunStatus.ORDER_PLACED)
        self.assertEqual(shop.urls_opened, 1)

    def test_transient_tap_failures_are_retried(self) -> None:
        clock = FakeClock()
        shop = FakeShopee(clock, clock.time())
        real_tap = shop.tap
        failures = {"left": 2}

        def flaky_tap(x: int, y: int) -> None:
            if failures["left"]:
                failures["left"] -= 1
                raise RuntimeError("USB hiccup")
            real_tap(x, y)

        shop.tap = flaky_tap  # type: ignore[method-assign]
        result = make(clock, shop).run()
        self.assertEqual(result.status, RunStatus.ORDER_PLACED, result.message)

        clock = FakeClock()
        shop = FakeShopee(clock, clock.time())
        shop.tap = lambda x, y: (_ for _ in ()).throw(RuntimeError("cable unplugged"))  # type: ignore[method-assign]
        result = make(clock, shop).run()
        self.assertEqual(result.status, RunStatus.ERROR)
        self.assertIn("cable unplugged", result.message)

    def test_stop_event_and_timeout(self) -> None:
        clock = FakeClock()
        shop = FakeShopee(clock, clock.time() + 100)
        stop = threading.Event()
        stop.set()
        self.assertEqual(make(clock, shop, start_at=clock.time() + 100).run(stop).status, RunStatus.STOPPED)

        clock = FakeClock()
        shop = FakeShopee(clock, clock.time(), start_screen="blank")
        shop.open_url = lambda url: None  # type: ignore[method-assign]
        result = make(clock, shop, max_runtime_s=5).run()
        self.assertEqual(result.status, RunStatus.TIMEOUT)


if __name__ == "__main__":
    unittest.main()
