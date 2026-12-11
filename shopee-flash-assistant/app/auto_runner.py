"""Automatic flash-sale buying loop.

Flow (all automatic):
  product page -> tap Beli -> variant sheet -> tap variants + Beli Sekarang
  -> checkout -> (optional price check) -> tap Buat Pesanan -> order created.

Only manual steps: a CAPTCHA / slider, and choosing a payment method if
Shopee asks for one. When one appears the loop pauses, alerts the user, waits
until it is gone, and then continues by itself.
If Shopee asks for a ShopeePay PIN after the order, the loop stops: the PIN
is never stored or typed by the bot.

The runner only talks to a `DeviceIO`, so it can be tested without a phone.
"""
from __future__ import annotations

import threading
import time
from dataclasses import dataclass, field
from enum import Enum
from typing import Callable, Optional, Protocol, Sequence

from app.ocr_scanner import (
    DEFAULT_BUY_LABELS,
    DEFAULT_PLACE_ORDER_LABELS,
    DEFAULT_POPUP_DISMISS_LABELS,
    DEFAULT_SHEET_CONFIRM_LABELS,
    OcrTextBox,
    Stage,
    classify_shopee_screen,
    extract_sheet_price,
    extract_total_price,
    find_best_box,
    normalize_ocr_text,
)


class DeviceIO(Protocol):
    def read_screen(self) -> list[OcrTextBox]: ...
    # Optional: `read_screen_fast()` - a cheaper, partial read used while a
    # CAPTCHA is on screen. Falls back to read_screen() when absent.
    # Optional: `warm_up()` - called once before waiting for the start time.
    # Optional: `expect_change()` - called after a tap that opens another
    # screen, so the next read can wait for the new screen.
    def tap(self, x: int, y: int) -> None: ...
    def back(self) -> None: ...
    def open_url(self, url: str) -> None: ...
    def alert(self, message: str) -> None: ...


class RunStatus(str, Enum):
    ORDER_PLACED = "ORDER_PLACED"
    NEEDS_PIN = "NEEDS_PIN"
    CHECKOUT_READY = "CHECKOUT_READY"
    DRY_RUN_DONE = "DRY_RUN_DONE"
    SOLD_OUT = "SOLD_OUT"
    PRICE_LIMIT = "PRICE_LIMIT"
    TIMEOUT = "TIMEOUT"
    STOPPED = "STOPPED"
    ORDER_UNCONFIRMED = "ORDER_UNCONFIRMED"
    ERROR = "ERROR"


@dataclass
class AutoBuyConfig:
    shopee_url: str = ""
    buy_labels: Sequence[str] = DEFAULT_BUY_LABELS
    variant_labels: Sequence[str] = ()
    sheet_confirm_labels: Sequence[str] = DEFAULT_SHEET_CONFIRM_LABELS
    place_order_labels: Sequence[str] = DEFAULT_PLACE_ORDER_LABELS
    popup_dismiss_labels: Sequence[str] = DEFAULT_POPUP_DISMISS_LABELS
    auto_place_order: bool = True
    # Maximum "Total Pembayaran" in Rupiah; None = no limit.
    max_total_price: Optional[int] = None
    # Wall-clock (time.time()) moment the flash sale starts; None = now.
    start_at: Optional[float] = None
    # Start tapping this many ms before start_at (compensates clock drift).
    early_ms: int = 0
    # Seconds before start_at during which the screen is pre-scanned so the
    # first tap can go to a known button position without reading the screen.
    prescan_lead_s: float = 8.0
    refresh_on_start: bool = False
    refresh_interval_s: float = 2.5
    max_runtime_s: float = 180.0
    stop_on_sold_out: bool = True
    dry_run: bool = False
    # Do not tap the same button again within this window (screen may lag;
    # a second tap could land on the sheet/page that is just opening).
    retap_guard_s: float = 1.5
    place_order_retap_s: float = 3.0
    max_place_order_taps: int = 3
    # Price too high (flash price not live yet): reload the product this many
    # times before giving up.
    max_price_retries: int = 8
    # Unrecognised screen: reload at most this many times in a row, then
    # alert once and keep reloading only every 4x refresh_interval_s.
    max_unknown_reloads: int = 3
    max_read_errors: int = 5
    # After "Buat Pesanan" was tapped: how long to wait for a result screen
    # before stopping (the bot never goes back to buy again by itself).
    post_order_wait_s: float = 20.0


@dataclass
class RunResult:
    status: RunStatus
    message: str
    taps: int = 0
    elapsed_s: float = 0.0
    first_tap_delay_ms: Optional[float] = None
    stage_timings: list[tuple[str, float]] = field(default_factory=list)
    # Time from start to the first "Buat Pesanan" tap.
    place_order_ms: Optional[float] = None
    # Total seconds a CAPTCHA was on screen.
    captcha_s: float = 0.0
    # Bot delay after each CAPTCHA: last read that still showed it -> next tap.
    captcha_resume_ms: list[float] = field(default_factory=list)


LogFn = Callable[[str, str], None]


class AutoBuyRunner:
    def __init__(
        self,
        io: DeviceIO,
        config: AutoBuyConfig,
        log: Optional[LogFn] = None,
        *,
        clock: Callable[[], float] = time.time,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self.io = io
        self.cfg = config
        self.log: LogFn = log or (lambda _e, _m: None)
        self.clock = clock
        self.sleep = sleep
        self.taps = 0
        self._start_moment = 0.0
        self._first_tap_delay_ms: Optional[float] = None
        self._last_tap: dict[str, float] = {}
        self._stage_timings: list[tuple[str, float]] = []
        self._io_errors = 0
        self._last_io_error = ""
        self._last_any_tap = -1e9
        self._place_order_ms: Optional[float] = None
        self._captcha_s = 0.0
        self._captcha_resume_ms: list[float] = []
        self._captcha_cleared_at: Optional[float] = None
        self.sheet_price: Optional[int] = None
        self._prescan_stage = ""

    # ------------------------------------------------------------------ helpers
    def _since_start_ms(self) -> float:
        return round((self.clock() - self._start_moment) * 1000, 1)

    def _tap(
        self,
        box: OcrTextBox,
        what: str,
        *,
        guard_s: Optional[float] = None,
        expect_change: bool = False,
    ) -> bool:
        key = f"{what}:{normalize_ocr_text(box.text)}"
        guard = self.cfg.retap_guard_s if guard_s is None else guard_s
        now = self.clock()
        if now - self._last_tap.get(key, -1e9) < guard:
            return False
        if self.cfg.dry_run and what == "BUAT_PESANAN":
            return False
        if not self._safe(f"tap {what}", self.io.tap, box.center_x, box.center_y):
            return False
        self._last_tap[key] = self._last_any_tap = self.clock()
        self.taps += 1
        if expect_change:
            hint = getattr(self.io, "expect_change", None)
            if hint is not None:
                hint()
        if what == "BUAT_PESANAN" and self._place_order_ms is None:
            self._place_order_ms = self._since_start_ms()
        if self._captcha_cleared_at is not None:
            self._captcha_resume_ms.append(round((self.clock() - self._captcha_cleared_at) * 1000, 1))
            self._captcha_cleared_at = None
        if self._first_tap_delay_ms is None and self._start_moment:
            self._first_tap_delay_ms = self._since_start_ms()
        self.log("TAP", f"{what}: '{box.text}' @ ({box.center_x},{box.center_y}) t+{self._since_start_ms()} ms")
        return True

    def _safe(self, what: str, fn: Callable[..., None], *args: object) -> bool:
        """Runs a device action; a failure is logged and retried by the loop
        instead of ending the run (USB hiccups happen)."""
        try:
            fn(*args)
        except Exception as exc:
            self._io_errors += 1
            self._last_io_error = f"{what}: {exc}"
            self.log("IO_ERROR", self._last_io_error)
            self.sleep(0.15)
            return False
        self._io_errors = 0
        return True

    def _reload_product(self, why: str) -> bool:
        """Re-opens the product link (falls back to BACK without a link)."""
        if self.cfg.shopee_url:
            ok = self._safe("buka URL", self.io.open_url, self.cfg.shopee_url)
            self.log("REFRESH", f"Membuka ulang tautan produk ({why}).")
            return ok
        self.log("BACK", f"Menekan BACK ({why}).")
        return self._safe("BACK", self.io.back)

    def _detail(self) -> str:
        detail = getattr(self.io, "last_detail", "")
        return f" [{detail}]" if isinstance(detail, str) and detail else ""

    def _result(self, status: RunStatus, message: str) -> RunResult:
        elapsed = self.clock() - self._start_moment if self._start_moment else 0.0
        self.log("RESULT", f"{status.value}: {message}")
        return RunResult(
            status=status,
            message=message,
            taps=self.taps,
            elapsed_s=round(elapsed, 3),
            first_tap_delay_ms=self._first_tap_delay_ms,
            stage_timings=list(self._stage_timings),
            place_order_ms=self._place_order_ms,
            captcha_s=round(self._captcha_s, 3),
            captcha_resume_ms=list(self._captcha_resume_ms),
        )

    def _read(self, fast: bool = False) -> list[OcrTextBox]:
        if fast:
            fast_fn = getattr(self.io, "read_screen_fast", None)
            if fast_fn is not None:
                return fast_fn()
        return self.io.read_screen()

    # ---------------------------------------------------------------- phase 1
    def _wait_and_prescan(self, stop: threading.Event, start_moment: float) -> Optional[OcrTextBox]:
        """Waits for the sale to start. During the last `prescan_lead_s`
        seconds it reads the screen to remember where the buy button is, but
        never taps (before the start the price is not the flash-sale price)."""
        cached: Optional[OcrTextBox] = None
        captcha_warned = False
        last_read_s = 0.0
        announced = False
        while True:
            if stop.is_set():
                return None
            remaining = start_moment - self.clock()
            if remaining <= 0:
                return cached
            if not announced:
                self.log("WAITING", f"Menunggu flash sale dimulai ({remaining:.1f} detik lagi).")
                announced = True
            if remaining > self.cfg.prescan_lead_s:
                self.sleep(min(0.5, remaining - self.cfg.prescan_lead_s))
                continue
            # Do not start a screen read that would finish after the start.
            if remaining <= last_read_s * 1.2 + 0.05:
                self.sleep(max(0.0, min(remaining, 0.005)))
                continue
            t0 = self.clock()
            try:
                boxes = self._read()
            except Exception as exc:  # keep waiting; the main loop reports errors
                self.log("PRESCAN_ERROR", str(exc))
                self.sleep(0.2)
                continue
            last_read_s = self.clock() - t0
            stage = classify_shopee_screen(boxes)
            if stage == Stage.CHECKOUT and self._prescan_stage != Stage.CHECKOUT:
                self.log(
                    "CHECKOUT_STANDBY",
                    "Standby di halaman checkout: saat mulai total dibaca dulu; Buat Pesanan hanya "
                    "ditekan jika total <= batas harga, selain itu produk dimuat ulang.",
                )
            self._prescan_stage = stage
            if stage == Stage.CAPTCHA and not captcha_warned:
                self.io.alert("CAPTCHA muncul sebelum sale dimulai - geser manual di HP/scrcpy.")
                captcha_warned = True
            if stage in (Stage.PRODUCT_PAGE, Stage.NOT_STARTED, Stage.SOLD_OUT):
                box = find_best_box(boxes, self.cfg.buy_labels)
                if box is not None and (cached is None or box != cached):
                    cached = box
                    self.log("PRESCAN", f"Tombol '{box.text}' siap di ({box.center_x},{box.center_y}).")

    # ---------------------------------------------------------------- phase 2
    def run(self, stop: Optional[threading.Event] = None) -> RunResult:
        stop = stop or threading.Event()
        cfg = self.cfg
        now = self.clock()
        start_moment = now
        if cfg.start_at is not None:
            start_moment = max(now, cfg.start_at - cfg.early_ms / 1000.0)

        warm_up = getattr(self.io, "warm_up", None)
        if warm_up is not None and not stop.is_set():
            t0 = self.clock()
            try:
                detail = warm_up()
                self.log("WARMUP", f"Pemanasan baca layar {1000 * (self.clock() - t0):.0f} ms: {detail}")
            except Exception as exc:
                self.log("WARMUP_ERROR", str(exc))
            if cfg.start_at is None:
                start_moment = self.clock()

        cached_buy = self._wait_and_prescan(stop, start_moment)
        if stop.is_set():
            return self._result(RunStatus.STOPPED, "Dihentikan pengguna sebelum mulai.")

        self._start_moment = self.clock()
        deadline = self._start_moment + cfg.max_runtime_s
        self.log("START", "Auto beli dimulai.")

        last_refresh = -1e9
        if self._prescan_stage == Stage.CHECKOUT:
            # Already on checkout: read the total first (no reload).
            cached_buy = None
        elif cfg.refresh_on_start and cfg.shopee_url:
            self._safe("buka URL", self.io.open_url, cfg.shopee_url)
            last_refresh = self.clock()
            cached_buy = None
        if cached_buy is not None:
            # Fastest possible first tap: no screen read needed.
            self._tap(cached_buy, "BELI", expect_change=True)

        last_stage = ""
        stage_entered = self._start_moment
        variants_done: set[str] = set()
        missing_variant_logged: set[str] = set()
        captcha_since: Optional[float] = None
        captcha_last_seen = 0.0
        payment_since: Optional[float] = None
        unknown_reloads = 0
        unknown_alerted = False
        pending_total: Optional[int] = None
        success_ignored = False
        busy_logged = False
        order_attempted_at: Optional[float] = None
        place_taps = 0
        last_place_tap = -1e9
        price_retries = 0
        unreadable_total = 0
        read_errors = 0

        while True:
            if stop.is_set():
                return self._result(RunStatus.STOPPED, "Dihentikan pengguna.")
            if self.clock() > deadline:
                return self._result(RunStatus.TIMEOUT, f"Batas waktu {cfg.max_runtime_s:.0f} detik habis.")
            if self._io_errors >= cfg.max_read_errors:
                return self._result(RunStatus.ERROR, f"Perintah ke HP gagal berulang kali: {self._last_io_error}")

            try:
                boxes = self._read(fast=captcha_since is not None)
                read_errors = 0
            except Exception as exc:
                read_errors += 1
                self.log("READ_ERROR", str(exc))
                if read_errors >= cfg.max_read_errors:
                    return self._result(RunStatus.ERROR, f"Gagal membaca layar: {exc}")
                self.sleep(0.2)
                continue
            stage = classify_shopee_screen(boxes)

            if stage != last_stage:
                now = self.clock()
                if last_stage:
                    self._stage_timings.append((last_stage, round((now - stage_entered) * 1000, 1)))
                self.log("STAGE", f"{last_stage or '-'} -> {stage} (t+{self._since_start_ms()} ms){self._detail()}")
                if last_stage == Stage.VARIANT_SHEET:
                    variants_done.clear()
                if last_stage == Stage.CHECKOUT:
                    place_taps = 0
                    unreadable_total = 0
                    pending_total = None
                if stage == Stage.UNKNOWN:
                    texts = " | ".join(b.text for b in boxes[:12]) or "(tidak ada teks)"
                    self.log("UNKNOWN_TEXT", f"Teks terbaca: {texts}")
                last_stage, stage_entered = stage, now

            # --- CAPTCHA: the only manual step. Pause, alert, auto-resume. ---
            if stage == Stage.CAPTCHA:
                captcha_last_seen = self.clock()
                if captcha_since is None:
                    captcha_since = captcha_last_seen
                    self.io.alert("CAPTCHA! Geser/selesaikan manual di HP atau jendela scrcpy. Bot lanjut otomatis setelahnya.")
                # No pause: poll with fast reads so the bot reacts the moment it is gone.
                self.sleep(0.01)
                continue
            if captcha_since is not None:
                paused = self.clock() - captcha_since
                deadline += paused  # time spent on the CAPTCHA does not count
                self._captcha_s += paused
                self._captcha_cleared_at = captcha_last_seen
                self.log("CAPTCHA_SOLVED", f"CAPTCHA selesai ({paused:.1f} detik). Melanjutkan otomatis.")
                captcha_since = None
                if stage in (Stage.UNKNOWN, Stage.NOT_STARTED, Stage.FLASH_SALE_LIST, Stage.SOLD_OUT):
                    # The fast read only sees part of the screen: confirm with a full read.
                    continue

            # --- Payment method missing: second manual step, same pattern. ---
            if stage == Stage.PAYMENT_REQUIRED:
                if payment_since is None:
                    payment_since = self.clock()
                    self.io.alert("PILIH METODE PEMBAYARAN manual di HP/scrcpy (mis. Transfer Bank). Bot lanjut otomatis setelahnya.")
                self.sleep(0.05)
                continue
            if payment_since is not None:
                paused = self.clock() - payment_since
                deadline += paused
                payment_since = None
                # Shopee refused the order because no method was chosen, so no
                # order exists yet: "Buat Pesanan" may be tapped again.
                order_attempted_at = None
                place_taps = 0
                self.log("PAYMENT_SELECTED", f"Metode pembayaran dipilih ({paused:.1f} detik). Melanjutkan otomatis.")

            if stage != Stage.UNKNOWN:
                unknown_reloads = 0

            if stage == Stage.BUSY:
                if not busy_logged:
                    self.log("BUSY", "Antrean/server padat - menunggu tanpa mengetuk.")
                    busy_logged = True
                self.sleep(0.3)
                continue
            busy_logged = False

            if stage == Stage.ORDER_SUCCESS and order_attempted_at is None:
                # A leftover success/payment page from an earlier order: this
                # run did not create it. Reload the product instead.
                if not success_ignored:
                    self.log("IGNORED", "Layar pesanan lama terlihat sebelum Buat Pesanan ditekan - diabaikan.")
                    success_ignored = True
                stage = Stage.UNKNOWN
            elif stage == Stage.ORDER_SUCCESS:
                return self._result(RunStatus.ORDER_PLACED, "Pesanan berhasil dibuat. Cek & selesaikan pembayaran di aplikasi Shopee.")

            # After "Buat Pesanan" the bot only finishes this checkout; it never
            # taps "Beli" or reloads the product again (no double orders).
            if order_attempted_at is not None and stage not in (
                Stage.CHECKOUT, Stage.PIN_ENTRY, Stage.ERROR_POPUP
            ):
                if self.clock() - order_attempted_at > cfg.post_order_wait_s:
                    self.io.alert("Status pesanan tidak terbaca - cek 'Pesanan Saya' di Shopee.")
                    return self._result(
                        RunStatus.ORDER_UNCONFIRMED,
                        "Buat Pesanan sudah ditekan tapi hasilnya tidak terbaca. Cek 'Pesanan Saya' di Shopee.",
                    )
                self.sleep(0.1)
                continue

            if stage == Stage.PIN_ENTRY:
                self.io.alert("Pesanan dibuat - masukkan PIN ShopeePay manual di HP.")
                return self._result(RunStatus.NEEDS_PIN, "Layar PIN muncul. Masukkan PIN manual (bot tidak pernah menyimpan/mengetik PIN).")

            if stage == Stage.ERROR_POPUP:
                box = find_best_box(boxes, cfg.popup_dismiss_labels)
                if box is not None:
                    self._tap(box, "TUTUP_POPUP", expect_change=True)
                else:
                    self._safe("BACK", self.io.back)
                    self.log("BACK", "Popup error tanpa tombol - menekan BACK.")
                self.sleep(0.15)
                continue

            if stage == Stage.CHECKOUT:
                if cfg.max_total_price:
                    total = extract_total_price(boxes)
                    if total is not None and self.sheet_price and total < self.sheet_price * 0.5:
                        # Cannot be cheaper than the item itself: a misread.
                        self.log("TOTAL_SUSPECT", f"Total Rp{total:,} jauh di bawah harga barang Rp{self.sheet_price:,} - dibaca ulang.")
                        total = None
                    if total is None:
                        unreadable_total += 1
                        if unreadable_total >= 6:
                            self.io.alert("Total pembayaran tidak terbaca - periksa & tekan Buat Pesanan manual.")
                            return self._result(RunStatus.ERROR, "Total pembayaran tidak terbaca; tidak menekan Buat Pesanan.")
                        self.sleep(0.1)
                        continue
                    if total > cfg.max_total_price:
                        price_retries += 1
                        self.log("PRICE_TOO_HIGH", f"Total Rp{total:,} > batas Rp{cfg.max_total_price:,} (percobaan {price_retries}).")
                        if price_retries > cfg.max_price_retries:
                            return self._result(RunStatus.PRICE_LIMIT, f"Total Rp{total:,} melebihi batas Rp{cfg.max_total_price:,}.")
                        # Flash price may not be live yet: reload the product.
                        self._reload_product("harga belum harga flash sale")
                        last_refresh = self.clock()
                        pending_total = None
                        self.sleep(0.1)
                        continue
                    if total < 1000 and pending_total != total:
                        # Tiny amounts ('Rp12') have no thousands group, so a
                        # cut-off read looks the same: confirm with one more read.
                        pending_total = total
                        continue
                    unreadable_total = 0
                if not cfg.auto_place_order:
                    self.io.alert("Checkout siap - tekan Buat Pesanan manual.")
                    return self._result(RunStatus.CHECKOUT_READY, "Halaman checkout siap (klik Buat Pesanan otomatis dimatikan).")
                box = find_best_box(boxes, cfg.place_order_labels, min_y_ratio=0.5)
                if box is None:
                    self.sleep(0.05)
                    continue
                if cfg.dry_run:
                    self.log("DRY_RUN", f"Mode uji: akan menekan '{box.text}' @ ({box.center_x},{box.center_y}).")
                    return self._result(RunStatus.DRY_RUN_DONE, "Mode uji selesai di halaman checkout (Buat Pesanan tidak ditekan).")
                if place_taps and self.clock() - last_place_tap < cfg.place_order_retap_s:
                    self.sleep(0.1)
                    continue
                if place_taps >= cfg.max_place_order_taps:
                    self.io.alert("Buat Pesanan sudah ditekan berkali-kali tapi layar tidak berubah - cek HP.")
                    return self._result(RunStatus.ERROR, "Layar checkout tidak berubah setelah menekan Buat Pesanan.")
                if self._tap(box, "BUAT_PESANAN", guard_s=0.0, expect_change=True):
                    place_taps += 1
                    last_place_tap = self.clock()
                    if order_attempted_at is None:
                        order_attempted_at = last_place_tap
                continue

            if stage == Stage.VARIANT_SHEET:
                sheet_price = extract_sheet_price(boxes)
                if sheet_price is not None:
                    self.sheet_price = sheet_price
                if (
                    cfg.max_total_price
                    and sheet_price is not None
                    and sheet_price > cfg.max_total_price * 1.1
                ):
                    # The item alone costs more than the limit: the flash price
                    # is not live yet. Reload now instead of going to checkout.
                    price_retries += 1
                    self.log("PRICE_TOO_HIGH", f"Harga barang Rp{sheet_price:,} > batas Rp{cfg.max_total_price:,} (percobaan {price_retries}).")
                    if price_retries > cfg.max_price_retries:
                        return self._result(RunStatus.PRICE_LIMIT, f"Harga Rp{sheet_price:,} melebihi batas Rp{cfg.max_total_price:,}.")
                    self._reload_product("harga belum harga flash sale")
                    last_refresh = self.clock()
                    self.sleep(0.1)
                    continue
                for label in cfg.variant_labels:
                    key = normalize_ocr_text(label)
                    if key in variants_done:
                        continue
                    vbox = find_best_box(boxes, [label], min_y_ratio=0.3)
                    if vbox is None:
                        if key not in missing_variant_logged:
                            self.log("VARIANT_MISSING", f"Variasi '{label}' belum terlihat di layar.")
                            missing_variant_logged.add(key)
                        continue
                    if self._tap(vbox, "VARIASI", guard_s=0.0):
                        variants_done.add(key)
                confirm = find_best_box(boxes, cfg.sheet_confirm_labels, min_y_ratio=0.5)
                if confirm is not None:
                    self._tap(confirm, "KONFIRMASI_VARIASI", expect_change=True)
                else:
                    self.sleep(0.05)
                continue

            if stage == Stage.PRODUCT_PAGE:
                box = find_best_box(boxes, cfg.buy_labels, min_y_ratio=0.5)
                if box is not None:
                    self._tap(box, "BELI", expect_change=True)
                    continue

            if stage == Stage.SOLD_OUT and cfg.stop_on_sold_out:
                return self._result(RunStatus.SOLD_OUT, "Stok habis / kuota flash sale habis.")

            # NOT_STARTED, UNKNOWN, list page, product page without button:
            # reload the product link periodically so the buy button appears.
            # Only reload after the screen stayed quiet (no tap, no reload) for a
            # while: right after a tap an unknown screen is usually just loading.
            quiet_for = self.clock() - max(last_refresh, self._last_any_tap)
            interval = cfg.refresh_interval_s
            if stage == Stage.UNKNOWN and unknown_reloads >= cfg.max_unknown_reloads:
                if not unknown_alerted:
                    unknown_alerted = True
                    self.io.alert(
                        "Layar tidak dikenali setelah beberapa kali muat ulang - cek HP. "
                        "Lihat log UNKNOWN_TEXT untuk teks yang terbaca."
                    )
                interval *= 4
            if cfg.shopee_url and quiet_for >= interval:
                self._reload_product(f"layar {stage}")
                last_refresh = self.clock()
                if stage == Stage.UNKNOWN:
                    unknown_reloads += 1
            self.sleep(0.1)
