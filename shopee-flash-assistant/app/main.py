from __future__ import annotations

import shutil
import sys
import threading
import time
from pathlib import Path
from typing import Any, Optional

from app.audit_log import AuditLogger
from app.auto_runner import AutoBuyConfig, AutoBuyRunner, RunResult, RunStatus
from app.device_io import AdbDeviceIO
from app.device_manager import AdbNotFoundError, DeviceManager
from app.ocr_scanner import (
    DEFAULT_BUY_LABELS,
    DEFAULT_PLACE_ORDER_LABELS,
    OcrNotAvailableError,
    ScreenOcrScanner,
    find_best_box,
    match_target_box,
    parse_target_labels,
)
from app.rust_client import RustExecutorProcess, RustIpcClient, find_executor_binary
from app.scrcpy_manager import ScrcpyManager, ScrcpyNotFoundError
from app.session_manager import (
    SaleSession,
    parse_rupiah_input,
    parse_start_time,
    validate_shopee_url,
)
from app.state import AssistantState
from app.window_capture import ScrcpyWindowCapture

SHOPEE_FLASH_SALE_URL = "https://shopee.co.id/flash_sale"
BASE_DIR = Path(__file__).resolve().parent.parent


def load_config() -> dict[str, Any]:
    """Reads config/app.toml (falls back to app.example.toml)."""
    import tomllib

    for name in ("app.toml", "app.example.toml"):
        path = BASE_DIR / "config" / name
        if path.is_file():
            try:
                with path.open("rb") as fh:
                    return tomllib.load(fh)
            except (OSError, tomllib.TOMLDecodeError):
                return {}
    return {}


def captcha_alarm_loop(active: "threading.Event") -> None:
    """Short beeps until the CAPTCHA is solved, so it cannot be missed."""
    while active.is_set():
        if sys.platform == "win32":
            try:
                import winsound

                winsound.Beep(2000, 120)
            except Exception:
                pass
        else:
            print("\a", end="", flush=True)
        time.sleep(0.35)


def play_alert_sound() -> None:
    if sys.platform == "win32":
        try:
            import winsound

            for _ in range(3):
                winsound.Beep(1800, 250)
            return
        except Exception:
            pass
    print("\a", end="", flush=True)


def main() -> int:
    try:
        from PySide6.QtCore import QObject, Signal
        from PySide6.QtWidgets import (
            QApplication,
            QCheckBox,
            QComboBox,
            QFormLayout,
            QGroupBox,
            QHBoxLayout,
            QLabel,
            QLineEdit,
            QMainWindow,
            QPushButton,
            QSpinBox,
            QTextEdit,
            QVBoxLayout,
            QWidget,
        )
    except ImportError:
        print(
            "PySide6 belum terpasang. Jalankan install-windows.bat atau: pip install -e .",
            file=sys.stderr,
        )
        return 1

    class Bridge(QObject):
        log = Signal(str, str)
        alert = Signal(str)
        finished = Signal(object)

    cfg = load_config()
    adb_cfg = cfg.get("adb", {})
    screen_cfg = cfg.get("screen", {})
    buy_cfg = cfg.get("auto_buy", {})

    app = QApplication(sys.argv)
    window = QMainWindow()
    window.setWindowTitle("Shopee Flash Sale Assistant - Auto Beli (Rust + ADB + OCR + scrcpy)")
    window.resize(980, 820)

    adb_exe = adb_cfg.get("executable", "adb")
    dm = DeviceManager(adb_exe)
    scrcpy = ScrcpyManager()
    scanner = ScreenOcrScanner(
        adb_exe,
        mode=str(screen_cfg.get("mode", "ocr")),
        ocr_scale=float(screen_cfg.get("ocr_scale", 0.5)),
        capture=str(screen_cfg.get("capture", "auto")),
        window_capture=ScrcpyWindowCapture(),
    )
    audit = AuditLogger(str(BASE_DIR / "logs" / "audit.jsonl"))
    bridge = Bridge()
    session = SaleSession(session_id="session-0001")
    state = AssistantState.DISCONNECTED
    stop_event = threading.Event()
    captcha_active = threading.Event()
    worker: Optional[threading.Thread] = None

    # --- rust-executor child process (random port + auth token) ---
    executor: Optional[RustExecutorProcess] = None
    ipc: Optional[RustIpcClient] = None
    startup_error = ""
    binary = find_executor_binary(BASE_DIR)
    if binary is None:
        startup_error = "rust-executor belum dikompilasi. Jalankan install-windows.bat."
    else:
        try:
            executor = RustExecutorProcess(binary, shutil.which(adb_exe) or adb_exe)
            executor.start()
            ipc = executor.client()
        except Exception as exc:
            startup_error = f"Gagal menjalankan rust-executor: {exc}"

    # --- widgets ---
    root = QWidget()
    layout = QVBoxLayout(root)
    status_label = QLabel()
    status_label.setStyleSheet("font-weight: bold; padding: 4px;")
    device_combo = QComboBox()

    shopee_url_input = QLineEdit(SHOPEE_FLASH_SALE_URL)
    shopee_url_input.setPlaceholderText("Tempel tautan PRODUK Shopee (https://shopee.co.id/...)")
    buy_labels_input = QLineEdit(", ".join(buy_cfg.get("buy_labels", DEFAULT_BUY_LABELS)))
    variant_input = QLineEdit(", ".join(buy_cfg.get("variant_labels", [])))
    variant_input.setPlaceholderText("Opsional, persis seperti tulisan di Shopee, misal: Hitam, XL")
    start_time_input = QLineEdit("")
    start_time_input.setPlaceholderText("HH:MM:SS jam flash sale (kosong = mulai sekarang), misal 12:00:00")
    max_price_input = QLineEdit(str(buy_cfg.get("max_total_price", "") or ""))
    max_price_input.setPlaceholderText("Batas Total Pembayaran Rp (kosong = tanpa batas), misal 150000")
    early_ms_spin = QSpinBox()
    early_ms_spin.setRange(0, 3000)
    early_ms_spin.setSuffix(" ms")
    early_ms_spin.setValue(int(buy_cfg.get("early_ms", 0)))
    runtime_spin = QSpinBox()
    runtime_spin.setRange(10, 3600)
    runtime_spin.setSuffix(" detik")
    runtime_spin.setValue(int(buy_cfg.get("max_runtime_s", 180)))
    auto_order_check = QCheckBox("Tekan 'Buat Pesanan' otomatis")
    auto_order_check.setChecked(bool(buy_cfg.get("auto_place_order", True)))
    refresh_check = QCheckBox("Muat ulang produk tepat saat mulai")
    refresh_check.setChecked(bool(buy_cfg.get("refresh_on_start", False)))
    soldout_check = QCheckBox("Berhenti jika stok habis")
    soldout_check.setChecked(bool(buy_cfg.get("stop_on_sold_out", True)))
    dry_run_check = QCheckBox("Mode uji (berhenti sebelum Buat Pesanan)")
    dry_run_check.setChecked(bool(buy_cfg.get("dry_run", False)))

    log_box = QTextEdit()
    log_box.setReadOnly(True)

    btn_refresh = QPushButton("1. Pindai ADB")
    btn_flash_sale = QPushButton("Buka Flash Sale Shopee")
    btn_open_link_scrcpy = QPushButton("2. Buka Link + Mirror scrcpy")
    btn_scan = QPushButton("3. Tes Baca Layar")
    btn_tap_once = QPushButton("Klik Sekali via OCR")
    btn_start = QPushButton("4. MULAI AUTO BELI")
    btn_start.setStyleSheet("background:#ee4d2d; color:white; font-weight:bold; padding:6px;")
    btn_stop = QPushButton("STOP")
    btn_stop.setEnabled(False)

    def set_state(new_state: AssistantState, extra: str = "") -> None:
        nonlocal state
        state = new_state
        text = f"Status: {state.value} | scrcpy: {'ON' if scrcpy.is_running() else 'OFF'}"
        status_label.setText(f"{text} | {extra}" if extra else text)
        color = {
            AssistantState.WAITING_FOR_CAPTCHA: "#ffd54f",
            AssistantState.ORDER_PLACED: "#a5d6a7",
            AssistantState.FAILED_OR_CANCELLED: "#ef9a9a",
            AssistantState.AUTO_RUNNING: "#90caf9",
        }.get(state, "transparent")
        status_label.setStyleSheet(f"font-weight: bold; padding: 4px; background: {color};")

    def append_ui_log(event: str, msg: str) -> None:
        rec = audit.write(event, msg, session.device_serial)
        log_box.append(f"[{rec['timestamp'][11:23]}] {event}: {rec['message']}")

    bridge.log.connect(append_ui_log)

    def on_alert(msg: str) -> None:
        append_ui_log("ALERT", msg)
        manual_step = "CAPTCHA" in msg or "PEMBAYARAN" in msg
        if manual_step:
            if "CAPTCHA" in msg:
                set_state(AssistantState.WAITING_FOR_CAPTCHA, "GESER CAPTCHA MANUAL - bot lanjut otomatis")
            else:
                set_state(AssistantState.WAITING_FOR_CAPTCHA, "PILIH METODE PEMBAYARAN MANUAL - bot lanjut otomatis")
            # Put the phone mirror in front of the mouse right away.
            if scrcpy.bring_to_front():
                append_ui_log("SCRCPY_FOCUS", "Jendela scrcpy dibawa ke depan - selesaikan langkah manual sekarang.")
            if not captcha_active.is_set():
                captcha_active.set()
                threading.Thread(target=captcha_alarm_loop, args=(captcha_active,), daemon=True).start()
        else:
            threading.Thread(target=play_alert_sound, daemon=True).start()
        app.alert(window)

    bridge.alert.connect(on_alert)

    def require_ipc() -> Optional[RustIpcClient]:
        if ipc is None:
            append_ui_log("RUST_UNAVAILABLE", startup_error or "rust-executor tidak aktif.")
        return ipc

    def refresh_devices() -> None:
        device_combo.clear()
        try:
            devices = dm.list_devices()
            for d in devices:
                device_combo.addItem(f"{d.serial} ({d.model} | {d.state})", d.serial)
            set_state(AssistantState.DEVICE_DETECTED if devices else AssistantState.DISCONNECTED)
            append_ui_log("ADB_SCAN", f"Ditemukan {len(devices)} perangkat ADB.")
        except AdbNotFoundError as exc:
            append_ui_log("ADB_MISSING", str(exc))
        except Exception as exc:
            append_ui_log("ADB_ERROR", str(exc))

    def open_url_and_scrcpy(override_url: Optional[str] = None) -> None:
        serial = device_combo.currentData()
        if not serial:
            append_ui_log("NO_DEVICE", "Pilih perangkat Android terlebih dahulu.")
            return
        session.device_serial = serial
        raw_url = override_url if override_url is not None else shopee_url_input.text().strip()
        if override_url is not None:
            shopee_url_input.setText(override_url)
        try:
            clean_url = validate_shopee_url(raw_url)
        except ValueError as exc:
            append_ui_log("INVALID_URL", str(exc))
            return
        try:
            if not scrcpy.is_running():
                scrcpy.start_mirror(serial)
                append_ui_log("SCRCPY_LAUNCHED", "Jendela mirror scrcpy dibuka.")
        except ScrcpyNotFoundError as exc:
            append_ui_log("SCRCPY_MISSING", str(exc))
        except Exception as exc:
            append_ui_log("SCRCPY_ERROR", str(exc))
        client = require_ipc()
        if client is None:
            return
        try:
            resp = client.send(
                action="open_shopee_url",
                session_id=session.session_id,
                device_serial=serial,
                shopee_url=clean_url,
            )
            if resp.get("status") == "accepted":
                set_state(AssistantState.SHOPEE_OPENED)
                append_ui_log("SHOPEE_URL_OPENED", f"{resp.get('message')} ({resp.get('ipc_roundtrip_ms')} ms)")
            else:
                append_ui_log("OPEN_URL_REJECTED", str(resp.get("message")))
        except Exception as exc:
            append_ui_log("RUST_IPC_ERROR", str(exc))

    def scan_preview() -> None:
        serial = device_combo.currentData()
        if not serial:
            append_ui_log("NO_DEVICE", "Pilih perangkat Android terlebih dahulu.")
            return
        labels = parse_target_labels(buy_labels_input.text()) + list(DEFAULT_PLACE_ORDER_LABELS)
        try:
            match = scanner.scan_device_for_text(serial, labels)
            append_ui_log(
                "SCAN",
                f"{match.message} [{scanner.last_detail or scanner.last_source}, {match.all_boxes_count} teks]",
            )
        except OcrNotAvailableError as exc:
            append_ui_log("OCR_MISSING", str(exc))
        except Exception as exc:
            append_ui_log("SCAN_ERROR", str(exc))

    def tap_once() -> None:
        serial = device_combo.currentData()
        client = require_ipc()
        if not serial or client is None:
            return
        labels = parse_target_labels(buy_labels_input.text()) + list(DEFAULT_PLACE_ORDER_LABELS)
        try:
            boxes = scanner.read_boxes(serial)
            match = match_target_box(boxes, labels)
            box = find_best_box(boxes, labels)
            if match.challenge_detected or box is None:
                append_ui_log("TAP_ONCE_SKIPPED", match.message)
                return
            resp = client.send(
                action="dispatch_user_approved_action",
                session_id=session.session_id,
                device_serial=serial,
                user_triggered=True,
                tap_x=box.center_x,
                tap_y=box.center_y,
            )
            append_ui_log("TAP_ONCE", f"'{box.text}' -> {resp.get('message')} ({resp.get('ipc_roundtrip_ms')} ms)")
        except Exception as exc:
            append_ui_log("TAP_ONCE_ERROR", str(exc))

    def on_finished(result: RunResult) -> None:
        captcha_active.clear()
        btn_start.setEnabled(True)
        btn_stop.setEnabled(False)
        first = f", tap pertama t+{result.first_tap_delay_ms} ms" if result.first_tap_delay_ms is not None else ""
        summary = f"{result.status.value} - {result.message} ({result.taps} tap, {result.elapsed_s} detik{first})"
        append_ui_log("AUTO_DONE", summary)
        if result.place_order_ms is not None:
            parts = [f"Waktu sampai 'Buat Pesanan': {result.place_order_ms / 1000:.2f} detik"]
            if result.captcha_s:
                bot_s = result.place_order_ms / 1000 - result.captcha_s
                parts.append(f"CAPTCHA {result.captcha_s:.2f} detik")
                parts.append(f"waktu bot tanpa CAPTCHA {bot_s:.2f} detik")
            if result.captcha_resume_ms:
                parts.append("jeda bot setelah CAPTCHA " + ", ".join(f"{ms:.0f} ms" for ms in result.captcha_resume_ms))
            append_ui_log("SPEED", " | ".join(parts))
        if result.stage_timings:
            append_ui_log("TIMING", ", ".join(f"{s}={ms} ms" for s, ms in result.stage_timings))
        if result.status == RunStatus.ORDER_PLACED:
            set_state(AssistantState.ORDER_PLACED, "PESANAN DIBUAT - selesaikan pembayaran di Shopee")
            threading.Thread(target=play_alert_sound, daemon=True).start()
        elif result.status in (RunStatus.NEEDS_PIN, RunStatus.CHECKOUT_READY, RunStatus.DRY_RUN_DONE):
            set_state(AssistantState.WAITING_FOR_USER, result.message)
        else:
            set_state(AssistantState.FAILED_OR_CANCELLED, result.message)

    bridge.finished.connect(on_finished)

    def start_auto_buy() -> None:
        nonlocal worker
        if worker is not None and worker.is_alive():
            return
        client = require_ipc()
        if client is None:
            return
        session.device_serial = device_combo.currentData()
        session.shopee_url = shopee_url_input.text().strip()
        issues = session.validate_for_auto_buy()
        try:
            start_at = parse_start_time(start_time_input.text())
        except ValueError as exc:
            issues.append(str(exc))
            start_at = None
        buy_labels = parse_target_labels(buy_labels_input.text())
        if not buy_labels:
            issues.append("Teks tombol beli wajib diisi.")
        max_total = parse_rupiah_input(max_price_input.text())
        if auto_order_check.isChecked() and not dry_run_check.isChecked() and not max_total:
            issues.append(
                "Isi 'Batas total harga' untuk auto beli sungguhan, supaya bot tidak pernah "
                "menekan Buat Pesanan pada harga normal (contoh: 150000)."
            )
        if issues:
            append_ui_log("VALIDATION_FAILED", "; ".join(issues))
            return
        if start_time_input.text().strip() and start_at is None:
            append_ui_log("START_NOW", "Jam mulai sudah lewat - auto beli langsung dimulai.")

        # Have the mirror open before the sale so a CAPTCHA can be solved at once.
        if not scrcpy.is_running():
            try:
                scrcpy.start_mirror(session.device_serial or "")
                append_ui_log("SCRCPY_LAUNCHED", "Jendela mirror scrcpy dibuka (siap untuk CAPTCHA).")
            except Exception as exc:
                append_ui_log("SCRCPY_MISSING", f"scrcpy tidak bisa dibuka: {exc}")

        # Verify the device once; afterwards taps skip the `adb devices` check.
        try:
            resp = client.send(
                action="validate_session",
                session_id=session.session_id,
                device_serial=session.device_serial or "",
            )
        except Exception as exc:
            append_ui_log("RUST_IPC_ERROR", str(exc))
            return
        if resp.get("status") != "accepted":
            append_ui_log("DEVICE_NOT_READY", str(resp.get("message")))
            return

        config = AutoBuyConfig(
            shopee_url=validate_shopee_url(session.shopee_url),
            buy_labels=tuple(buy_labels),
            variant_labels=tuple(parse_target_labels(variant_input.text())),
            auto_place_order=auto_order_check.isChecked(),
            max_total_price=max_total,
            start_at=start_at,
            early_ms=early_ms_spin.value(),
            refresh_on_start=refresh_check.isChecked(),
            max_runtime_s=float(runtime_spin.value()),
            stop_on_sold_out=soldout_check.isChecked(),
            dry_run=dry_run_check.isChecked(),
        )
        io = AdbDeviceIO(
            serial=session.device_serial or "",
            scanner=scanner,
            ipc=client,
            session_id=session.session_id,
            on_alert=bridge.alert.emit,
        )

        runner = AutoBuyRunner(io, config, log=bridge.log.emit)
        stop_event.clear()

        def work() -> None:
            try:
                result = runner.run(stop_event)
            except Exception as exc:  # never leave the GUI stuck
                result = RunResult(status=RunStatus.ERROR, message=str(exc), taps=runner.taps)
            bridge.finished.emit(result)

        worker = threading.Thread(target=work, daemon=True)
        btn_start.setEnabled(False)
        btn_stop.setEnabled(True)
        mode = "MODE UJI" if config.dry_run else "AUTO BELI"
        when = start_time_input.text().strip() if start_at else "sekarang"
        set_state(AssistantState.AUTO_RUNNING, f"{mode} - mulai {when}")
        append_ui_log(
            "AUTO_START",
            f"{mode}: tombol={list(config.buy_labels)}, variasi={list(config.variant_labels)}, "
            f"batas harga={config.max_total_price or '-'}, Buat Pesanan otomatis={config.auto_place_order}",
        )
        worker.start()

    def stop_auto_buy() -> None:
        stop_event.set()
        captcha_active.clear()
        append_ui_log("AUTO_STOP", "Menghentikan auto beli...")

    def on_log_state(event: str, _msg: str) -> None:
        if event in ("CAPTCHA_SOLVED", "PAYMENT_SELECTED"):
            captcha_active.clear()
            set_state(AssistantState.AUTO_RUNNING, "Langkah manual selesai - lanjut otomatis")

    bridge.log.connect(on_log_state)

    btn_refresh.clicked.connect(refresh_devices)
    btn_flash_sale.clicked.connect(lambda: open_url_and_scrcpy(SHOPEE_FLASH_SALE_URL))
    btn_open_link_scrcpy.clicked.connect(lambda: open_url_and_scrcpy(None))
    btn_scan.clicked.connect(scan_preview)
    btn_tap_once.clicked.connect(tap_once)
    btn_start.clicked.connect(start_auto_buy)
    btn_stop.clicked.connect(stop_auto_buy)

    # --- layout ---
    form_box = QGroupBox("Pengaturan Auto Beli")
    form = QFormLayout(form_box)
    form.addRow("Perangkat Android (ADB):", device_combo)
    form.addRow("Tautan produk Shopee:", shopee_url_input)
    form.addRow("Teks tombol beli:", buy_labels_input)
    form.addRow("Variasi (opsional):", variant_input)
    form.addRow("Jam mulai flash sale:", start_time_input)
    form.addRow("Mulai lebih awal:", early_ms_spin)
    form.addRow("Batas total harga (Rp):", max_price_input)
    form.addRow("Durasi maksimum:", runtime_spin)
    checks = QHBoxLayout()
    for cb in (auto_order_check, refresh_check, soldout_check, dry_run_check):
        checks.addWidget(cb)
    form.addRow(checks)

    row1 = QHBoxLayout()
    for b in (btn_refresh, btn_flash_sale, btn_open_link_scrcpy):
        row1.addWidget(b)
    row2 = QHBoxLayout()
    for b in (btn_scan, btn_tap_once, btn_start, btn_stop):
        row2.addWidget(b)

    hint = QLabel(
        "Semua langkah otomatis sampai 'Buat Pesanan'. Hanya CAPTCHA/slider (dan pilih metode "
        "pembayaran bila Shopee meminta) yang manual (akan berbunyi), lalu bot lanjut sendiri. PIN ShopeePay tidak pernah diketik bot - "
        "pakai Virtual Account/Transfer/COD agar pesanan langsung terkunci."
    )
    hint.setWordWrap(True)

    layout.addWidget(status_label)
    layout.addWidget(form_box)
    layout.addLayout(row1)
    layout.addLayout(row2)
    layout.addWidget(hint)
    layout.addWidget(log_box)

    window.setCentralWidget(root)

    def shutdown() -> None:
        stop_event.set()
        captcha_active.clear()
        scrcpy.stop_mirror()
        if ipc is not None:
            ipc.close()
        if executor is not None:
            executor.stop()

    app.aboutToQuit.connect(shutdown)
    set_state(AssistantState.DISCONNECTED)
    if startup_error:
        append_ui_log("RUST_UNAVAILABLE", startup_error)
    else:
        append_ui_log("RUST_READY", f"rust-executor aktif di 127.0.0.1:{executor.port if executor else '?'} (token acak).")
    window.show()
    refresh_devices()
    return app.exec()


if __name__ == "__main__":
    raise SystemExit(main())
