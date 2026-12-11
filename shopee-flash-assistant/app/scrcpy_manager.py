from __future__ import annotations
import shutil
import subprocess
import sys
from typing import Optional

WINDOW_TITLE_PREFIX = "Shopee Flash Assistant"


class ScrcpyNotFoundError(RuntimeError):
    pass


class ScrcpyManager:
    """Manages launching Genymobile scrcpy on Windows so the user can view
    and directly interact with the Android Shopee screen alongside the assistant."""

    def __init__(self, executable: str = "scrcpy") -> None:
        self.executable = executable
        self._process: Optional[subprocess.Popen[bytes]] = None

    def locate_scrcpy(self) -> str:
        resolved = shutil.which(self.executable)
        if not resolved:
            raise ScrcpyNotFoundError(
                "scrcpy tidak ditemukan di PATH. Jalankan install-windows.ps1 atau: winget install Genymobile.scrcpy"
            )
        return resolved

    def build_command(
        self,
        device_serial: str,
        *,
        window_title: str = f"{WINDOW_TITLE_PREFIX} — Android Mirror",
        max_size: int = 1024,
        max_fps: int = 60,
        always_on_top: bool = True,
        stay_awake: bool = True,
    ) -> list[str]:
        if not device_serial or any(c.isspace() for c in device_serial):
            raise ValueError("Serial perangkat ADB tidak valid untuk scrcpy.")
        cmd = [
            self.executable,
            "--serial",
            device_serial,
            "--window-title",
            window_title,
            "--max-size",
            str(max_size),
            "--max-fps",
            str(max_fps),
            "--no-audio",
        ]
        if always_on_top:
            cmd.append("--always-on-top")
        if stay_awake:
            cmd.append("--stay-awake")
        return cmd

    def start_mirror(self, device_serial: str, model: str = "Android") -> list[str]:
        exe = self.locate_scrcpy()
        self.stop_mirror()
        cmd = self.build_command(
            device_serial,
            window_title=f"{WINDOW_TITLE_PREFIX} — {model}",
        )
        cmd[0] = exe
        # Never use shell=True; pass explicit argv list
        self._process = subprocess.Popen(cmd)
        return cmd

    def is_running(self) -> bool:
        return self._process is not None and self._process.poll() is None

    def stop_mirror(self) -> None:
        if self._process is not None and self._process.poll() is None:
            self._process.terminate()
            try:
                self._process.wait(timeout=3)
            except subprocess.TimeoutExpired:
                self._process.kill()
        self._process = None

    def bring_to_front(self) -> bool:
        """Raises and focuses the scrcpy window (Windows only) so a CAPTCHA can
        be dragged immediately with the mouse. Returns True on success."""
        if sys.platform != "win32" or not self.is_running():
            return False
        return _focus_window_with_title(WINDOW_TITLE_PREFIX)


def find_window_with_title(prefix: str) -> int:
    """Handle of the first visible top-level window whose title starts with
    `prefix` (Windows only), or 0."""
    import ctypes
    from ctypes import wintypes

    user32 = ctypes.windll.user32  # type: ignore[attr-defined]
    found: list[int] = []

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def _enum(hwnd: int, _lparam: int) -> bool:
        if not user32.IsWindowVisible(hwnd):
            return True
        length = user32.GetWindowTextLengthW(hwnd)
        buf = ctypes.create_unicode_buffer(length + 1)
        user32.GetWindowTextW(hwnd, buf, length + 1)
        if buf.value.startswith(prefix):
            found.append(hwnd)
            return False
        return True

    user32.EnumWindows(_enum, 0)
    return found[0] if found else 0


def _focus_window_with_title(prefix: str) -> bool:
    import ctypes

    user32 = ctypes.windll.user32  # type: ignore[attr-defined]
    hwnd = find_window_with_title(prefix)
    if not hwnd:
        return False
    SW_RESTORE, VK_MENU, KEYEVENTF_KEYUP = 9, 0x12, 0x0002
    if user32.IsIconic(hwnd):
        user32.ShowWindow(hwnd, SW_RESTORE)
    # Windows only lets the foreground process change focus; a synthetic ALT
    # press is the standard way to be allowed to call SetForegroundWindow.
    user32.keybd_event(VK_MENU, 0, 0, 0)
    ok = bool(user32.SetForegroundWindow(hwnd))
    user32.keybd_event(VK_MENU, 0, KEYEVENTF_KEYUP, 0)
    user32.BringWindowToTop(hwnd)
    return ok
