"""Real-phone implementation of `auto_runner.DeviceIO`:
screen reading via ADB (UI tree / screenshot + Tesseract), input via rust-executor."""
from __future__ import annotations

from typing import Callable

from app.ocr_scanner import OcrTextBox, ScreenOcrScanner
from app.rust_client import RustIpcClient


class AdbDeviceIO:
    def __init__(
        self,
        serial: str,
        scanner: ScreenOcrScanner,
        ipc: RustIpcClient,
        session_id: str,
        on_alert: Callable[[str], None],
    ) -> None:
        self.serial = serial
        self.scanner = scanner
        self.ipc = ipc
        self.session_id = session_id
        self.on_alert = on_alert

    def _send(self, action: str, **kwargs: object) -> dict:
        resp = self.ipc.send(
            action=action,
            session_id=self.session_id,
            device_serial=self.serial,
            **kwargs,  # type: ignore[arg-type]
        )
        if resp.get("status") not in ("accepted", "dispatched"):
            raise RuntimeError(f"{action} gagal: {resp.get('code')} {resp.get('message')}")
        return resp

    @property
    def last_detail(self) -> str:
        """How the last screen read was done (source, ms) - shown in the log."""
        return getattr(self.scanner, "last_detail", "")

    def read_screen(self) -> list[OcrTextBox]:
        return self.scanner.read_boxes(self.serial)

    def read_screen_fast(self) -> list[OcrTextBox]:
        return self.scanner.read_boxes_fast(self.serial)

    def tap(self, x: int, y: int) -> None:
        self._send("dispatch_user_approved_action", user_triggered=True, tap_x=x, tap_y=y)

    def back(self) -> None:
        self._send("press_back", user_triggered=True)

    def open_url(self, url: str) -> None:
        self._send("open_shopee_url", shopee_url=url)

    def alert(self, message: str) -> None:
        self.on_alert(message)
