from __future__ import annotations
import sys

from app.audit_log import AuditLogger
from app.device_manager import AdbNotFoundError, DeviceManager
from app.ocr_scanner import (
    DEFAULT_TARGET_LABELS,
    OcrNotAvailableError,
    ScreenOcrScanner,
    parse_target_labels,
)
from app.rust_client import RustIpcClient
from app.scrcpy_manager import ScrcpyManager, ScrcpyNotFoundError
from app.session_manager import SaleSession, validate_shopee_url
from app.state import AssistantState

SHOPEE_FLASH_SALE_URL = "https://shopee.co.id/flash_sale"


def main() -> int:
    try:
        from PySide6.QtWidgets import (
            QApplication,
            QComboBox,
            QHBoxLayout,
            QLabel,
            QLineEdit,
            QMainWindow,
            QPushButton,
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

    app = QApplication(sys.argv)
    window = QMainWindow()
    window.setWindowTitle("Shopee Flash Sale Assistant - Python + Tesseract OCR + Rust + scrcpy")
    window.resize(960, 720)

    dm = DeviceManager()
    ipc = RustIpcClient()
    scrcpy = ScrcpyManager()
    ocr = ScreenOcrScanner()
    audit = AuditLogger()
    state = AssistantState.DISCONNECTED
    session = SaleSession(
        session_id="session-0001",
        session_name="Flash Sale",
        product_note="Produk target",
    )

    root = QWidget()
    layout = QVBoxLayout(root)

    status_label = QLabel(f"Status: {state.value} | scrcpy: OFF | OCR: SIAP | Order Confirmed: UNCONFIRMED")
    device_combo = QComboBox()

    shopee_url_input = QLineEdit(SHOPEE_FLASH_SALE_URL)
    shopee_url_input.setPlaceholderText(
        "Tempel tautan Flash Sale atau produk Shopee (contoh: https://shopee.co.id/flash_sale atau https://shopee.co.id/...)"
    )

    ocr_target_input = QLineEdit(", ".join(DEFAULT_TARGET_LABELS))
    ocr_target_input.setPlaceholderText(
        "Teks tombol/produk target OCR (dipisah koma, misal: Beli Dengan Voucher, Beli Sekarang, BAKPIA JUWARA SATOE)"
    )

    session_name_input = QLineEdit("Flash Sale Shopee")
    product_note_input = QLineEdit("Verifikasi layar produk & varian di jendela scrcpy")
    log_box = QTextEdit()
    log_box.setReadOnly(True)

    btn_refresh = QPushButton("1. Pindai ADB")
    btn_flash_sale = QPushButton("Buka Flash Sale Shopee")
    btn_open_link_scrcpy = QPushButton("2. Buka Link + Mirror scrcpy")
    btn_scan_ocr = QPushButton("3. Pindai Teks OCR")
    btn_arm = QPushButton("4. Siagakan Sesi (Arm)")
    btn_dispatch = QPushButton("5. Klik Target via OCR (Rust -> ADB)")
    btn_dispatch.setEnabled(False)

    def update_status_bar(extra: str = "") -> None:
        base = (
            f"Status: {state.value} | scrcpy: {'ON' if scrcpy.is_running() else 'OFF'} "
            f"| Order Confirmed: UNCONFIRMED"
        )
        status_label.setText(f"{base} | {extra}" if extra else base)

    def append_ui_log(event: str, msg: str) -> None:
        rec = audit.write(event, msg, session.device_serial)
        log_box.append(f"[{rec['timestamp']}] {event}: {rec['message']}")

    def refresh_devices() -> None:
        nonlocal state
        device_combo.clear()
        try:
            devices = dm.list_devices()
            for d in devices:
                device_combo.addItem(f"{d.serial} ({d.model} | {d.state})", d.serial)
            state = AssistantState.DEVICE_DETECTED if devices else AssistantState.DISCONNECTED
            update_status_bar()
            append_ui_log("ADB_SCAN", f"Ditemukan {len(devices)} perangkat ADB.")
        except AdbNotFoundError as exc:
            append_ui_log("ADB_MISSING", str(exc))
        except Exception as exc:
            append_ui_log("ADB_ERROR", str(exc))

    def open_url_and_scrcpy(override_url: str | None = None) -> None:
        nonlocal state
        serial = device_combo.currentData()
        if not serial:
            append_ui_log("NO_DEVICE", "Pilih perangkat Android terotorisasi terlebih dahulu.")
            return
        session.device_serial = serial
        raw_url = override_url if override_url is not None else shopee_url_input.text().strip()
        if override_url is not None:
            shopee_url_input.setText(override_url)
        try:
            clean_url = validate_shopee_url(raw_url)
            session.shopee_url = clean_url
        except ValueError as exc:
            append_ui_log("INVALID_URL", str(exc))
            return

        # 1) Launch Genymobile scrcpy window on Windows
        try:
            scrcpy.start_mirror(serial)
            append_ui_log("SCRCPY_LAUNCHED", "Jendela mirror Android scrcpy dibuka di Windows.")
        except ScrcpyNotFoundError as exc:
            append_ui_log("SCRCPY_MISSING", str(exc))
        except Exception as exc:
            append_ui_log("SCRCPY_ERROR", str(exc))

        # 2) Ask Rust executor to open the validated Shopee URL on Android via ADB intent
        try:
            resp = ipc.send(
                action="open_shopee_url",
                session_id=session.session_id,
                device_serial=serial,
                shopee_url=clean_url,
            )
            if resp.get("status") == "accepted":
                state = AssistantState.SHOPEE_OPENED_BY_USER
                update_status_bar()
                append_ui_log("SHOPEE_URL_OPENED", f"{resp.get('message')} ({resp.get('elapsed_ms')} ms)")
            else:
                append_ui_log("OPEN_URL_REJECTED", str(resp.get("message")))
        except Exception as exc:
            append_ui_log("RUST_IPC_ERROR", str(exc))

    def scan_ocr_preview() -> None:
        serial = device_combo.currentData()
        if not serial:
            append_ui_log("NO_DEVICE", "Pilih perangkat Android terotorisasi sebelum memindai OCR.")
            return
        try:
            targets = parse_target_labels(ocr_target_input.text())
        except ValueError as exc:
            append_ui_log("OCR_TARGET_BLOCKED", str(exc))
            return

        try:
            match = ocr.scan_device_for_text(serial, targets)
            if match.challenge_detected:
                append_ui_log("OCR_CHALLENGE_SAFE_STOP", match.message)
                update_status_bar("CAPTCHA/TANTANGAN TERDETEKSI - GESER MANUAL DI SCRCPY")
            elif match.checkout_boundary_reached:
                append_ui_log("CHECKOUT_MANUAL_HANDOFF", match.message)
                update_status_bar("CHECKOUT SIAP - KONFIRMASI & BAYAR MANUAL DI SCRCPY")
            elif match.found and match.matched_box is not None:
                append_ui_log("OCR_MATCH_FOUND", match.message)
                update_status_bar(
                    f"[{match.screen_stage}] OCR: '{match.matched_box.text}' @ ({match.matched_box.center_x}, {match.matched_box.center_y})"
                )
            else:
                append_ui_log("OCR_NO_MATCH", match.message)
                update_status_bar(f"[{match.screen_stage}] OCR: Target belum terlihat di layar")
        except OcrNotAvailableError as exc:
            append_ui_log("OCR_MISSING", str(exc))
        except Exception as exc:
            append_ui_log("OCR_ERROR", str(exc))

    def arm_session() -> None:
        nonlocal state
        session.session_name = session_name_input.text().strip()
        session.product_note = product_note_input.text().strip()
        session.device_serial = device_combo.currentData()
        issues = session.validate_metadata()
        if issues:
            append_ui_log("VALIDATION_FAILED", "; ".join(issues))
            return
        try:
            parse_target_labels(ocr_target_input.text())
        except ValueError as exc:
            append_ui_log("OCR_TARGET_BLOCKED", str(exc))
            return

        try:
            resp = ipc.send(
                action="validate_session",
                session_id=session.session_id,
                device_serial=session.device_serial or "",
            )
            if resp.get("status") == "accepted":
                session.armed = True
                state = AssistantState.ARMED
                btn_dispatch.setEnabled(True)
                update_status_bar("SIAGA OCR (Menunggu pemicu pengguna)")
                append_ui_log("SESSION_ARMED", f"Rust IPC OK ({resp.get('ipc_roundtrip_ms')} ms)")
            else:
                append_ui_log("RUST_REJECTED", str(resp.get("message")))
        except Exception as exc:
            append_ui_log("RUST_IPC_ERROR", str(exc))

    def dispatch_action_via_ocr() -> None:
        nonlocal state
        if not session.armed or not session.device_serial:
            return

        # Single-shot: always disarm immediately upon trigger
        session.armed = False
        btn_dispatch.setEnabled(False)

        try:
            targets = parse_target_labels(ocr_target_input.text())
            match = ocr.scan_device_for_text(session.device_serial, targets)
        except Exception as exc:
            state = AssistantState.FAILED_OR_CANCELLED
            update_status_bar("SAFE STOP (OCR error)")
            append_ui_log("OCR_DISPATCH_ABORTED", str(exc))
            return

        if match.challenge_detected:
            # Never bypass CAPTCHA or verification challenges; pause safely for manual user handling
            state = AssistantState.FAILED_OR_CANCELLED
            update_status_bar("SAFE STOP - GESER CAPTCHA MANUAL DI SCRCPY")
            append_ui_log("SAFE_STOP_CAPTCHA", match.message)
            return

        if match.checkout_boundary_reached:
            # Never auto-click Buat Pesanan / Bayar Sekarang; hand over to user in scrcpy
            state = AssistantState.WAITING_FOR_USER_REVIEW
            update_status_bar("BATAS CHECKOUT - KONFIRMASI & BAYAR MANUAL DI SCRCPY")
            append_ui_log("CHECKOUT_MANUAL_HANDOFF", match.message)
            return

        if not match.found or match.matched_box is None:
            state = AssistantState.FAILED_OR_CANCELLED
            update_status_bar("TARGET OCR TIDAK DITEMUKAN")
            append_ui_log("OCR_TARGET_NOT_FOUND", match.message)
            return

        tap_x = match.matched_box.center_x
        tap_y = match.matched_box.center_y
        try:
            resp = ipc.send(
                action="dispatch_user_approved_action",
                session_id=session.session_id,
                device_serial=session.device_serial,
                user_triggered=True,
                tap_x=tap_x,
                tap_y=tap_y,
            )
            state = AssistantState.WAITING_FOR_USER_REVIEW
            update_status_bar(
                f"Terkirim ke '{match.matched_box.text}' ({tap_x},{tap_y}) - Selesaikan pembayaran manual di scrcpy"
            )
            append_ui_log(
                "OCR_ACTION_DISPATCHED",
                (
                    f"OCR klik '{match.matched_box.text}' @ ({tap_x},{tap_y}) -> "
                    f"{resp.get('message')} (elapsed={resp.get('elapsed_ms')} ms, purchase_confirmed=False)"
                ),
            )
        except Exception as exc:
            state = AssistantState.FAILED_OR_CANCELLED
            update_status_bar("SAFE STOP")
            append_ui_log("SAFE_STOP", str(exc))

    btn_refresh.clicked.connect(refresh_devices)
    btn_flash_sale.clicked.connect(lambda: open_url_and_scrcpy(SHOPEE_FLASH_SALE_URL))
    btn_open_link_scrcpy.clicked.connect(lambda: open_url_and_scrcpy(None))
    btn_scan_ocr.clicked.connect(scan_ocr_preview)
    btn_arm.clicked.connect(arm_session)
    btn_dispatch.clicked.connect(dispatch_action_via_ocr)

    row1 = QHBoxLayout()
    row1.addWidget(btn_refresh)
    row1.addWidget(btn_flash_sale)
    row1.addWidget(btn_open_link_scrcpy)

    row2 = QHBoxLayout()
    row2.addWidget(btn_scan_ocr)
    row2.addWidget(btn_arm)
    row2.addWidget(btn_dispatch)

    layout.addWidget(status_label)
    layout.addWidget(QLabel("Perangkat Android (ADB):"))
    layout.addWidget(device_combo)
    layout.addWidget(QLabel("Tautan Shopee (Flash Sale / Halaman Produk):"))
    layout.addWidget(shopee_url_input)
    layout.addWidget(QLabel("Teks Target OCR (scan tulisan dinamis tanpa koordinat tetap, dipisah koma):"))
    layout.addWidget(ocr_target_input)
    layout.addWidget(QLabel("Nama Sesi & Catatan Produk:"))
    layout.addWidget(session_name_input)
    layout.addWidget(product_note_input)
    layout.addLayout(row1)
    layout.addLayout(row2)
    layout.addWidget(log_box)

    window.setCentralWidget(root)
    app.aboutToQuit.connect(scrcpy.stop_mirror)
    window.show()
    return app.exec()


if __name__ == "__main__":
    raise SystemExit(main())
