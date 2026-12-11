"""Reads the phone screen from the scrcpy mirror window (Windows).

`adb exec-out screencap` takes 0.5-3 s per frame on many PCs: the phone has
to encode a PNG, or send ~10 MB of RAW pixels over USB. scrcpy already
streams the screen as video, so copying its window from the PC screen takes
a few tens of milliseconds. The result is scaled to device pixels, so OCR
boxes can be tapped with `adb input tap` directly.
"""
from __future__ import annotations

import sys
from typing import Any, Optional

from app.scrcpy_manager import WINDOW_TITLE_PREFIX, find_window_with_title

# Points (fractions of the phone area) that must belong to the scrcpy window;
# if another window covers one of them the capture is refused.
_PROBE_POINTS = ((0.5, 0.03), (0.05, 0.5), (0.95, 0.5), (0.5, 0.5), (0.1, 0.97), (0.9, 0.97))


def fit_content_rect(client_w: int, client_h: int, dev_w: int, dev_h: int) -> tuple[int, int, int, int]:
    """Area of the client rect that shows the phone: scrcpy keeps the aspect
    ratio and fills the rest of a resized window with black bars."""
    if client_w <= 0 or client_h <= 0 or dev_w <= 0 or dev_h <= 0:
        return (0, 0, 0, 0)
    scale = min(client_w / dev_w, client_h / dev_h)
    w, h = int(round(dev_w * scale)), int(round(dev_h * scale))
    return ((client_w - w) // 2, (client_h - h) // 2, w, h)


class ScrcpyWindowCapture:
    def __init__(self, title_prefix: str = WINDOW_TITLE_PREFIX, min_width: int = 250) -> None:
        self.title_prefix = title_prefix
        # Below ~250 px wide the text is too small to read reliably.
        self.min_width = min_width
        self._hwnd = 0
        self.last_problem = ""

    @staticmethod
    def supported() -> bool:
        return sys.platform == "win32"

    def grab(self, device_size: tuple[int, int]) -> Optional[Any]:
        """The phone screen as an RGB image of `device_size`, or None when the
        window is missing, minimised, too small or covered (see last_problem)."""
        if not self.supported():
            self.last_problem = "hanya Windows"
            return None
        try:
            return self._grab(device_size)
        except Exception as exc:  # never break a run: the caller falls back to ADB
            self.last_problem = f"gagal: {exc}"
            return None

    def _grab(self, device_size: tuple[int, int]) -> Optional[Any]:
        import ctypes
        from ctypes import wintypes

        from PIL import Image, ImageGrab  # type: ignore

        user32 = ctypes.windll.user32  # type: ignore[attr-defined]
        HWND = wintypes.HWND
        user32.IsWindow.argtypes = [HWND]
        user32.IsWindowVisible.argtypes = [HWND]
        user32.IsIconic.argtypes = [HWND]
        user32.GetClientRect.argtypes = [HWND, ctypes.POINTER(wintypes.RECT)]
        user32.ClientToScreen.argtypes = [HWND, ctypes.POINTER(wintypes.POINT)]
        user32.WindowFromPoint.argtypes = [wintypes.POINT]
        user32.WindowFromPoint.restype = HWND
        user32.GetAncestor.argtypes = [HWND, wintypes.UINT]
        user32.GetAncestor.restype = HWND
        try:
            # Physical pixels, the same units Pillow's screen grab uses.
            user32.SetThreadDpiAwarenessContext(ctypes.c_void_p(-4))
        except Exception:
            pass

        hwnd = self._hwnd
        if not hwnd or not user32.IsWindow(hwnd) or not user32.IsWindowVisible(hwnd):
            hwnd = self._hwnd = find_window_with_title(self.title_prefix)
        if not hwnd:
            self.last_problem = "jendela scrcpy tidak ditemukan"
            return None
        if user32.IsIconic(hwnd):
            self.last_problem = "jendela scrcpy diminimalkan"
            return None
        rect = wintypes.RECT()
        user32.GetClientRect(hwnd, ctypes.byref(rect))
        origin = wintypes.POINT(0, 0)
        user32.ClientToScreen(hwnd, ctypes.byref(origin))
        dev_w, dev_h = device_size
        x, y, w, h = fit_content_rect(rect.right - rect.left, rect.bottom - rect.top, dev_w, dev_h)
        if w < self.min_width:
            self.last_problem = f"jendela scrcpy terlalu kecil ({w} px)"
            return None
        left, top = origin.x + x, origin.y + y
        for fx, fy in _PROBE_POINTS:
            under = user32.WindowFromPoint(wintypes.POINT(int(left + w * fx), int(top + h * fy)))
            root = user32.GetAncestor(under, 2) if under else None  # GA_ROOT
            if root != hwnd:
                self.last_problem = "jendela scrcpy tertutup jendela lain / keluar layar"
                return None
        img = ImageGrab.grab(bbox=(left, top, left + w, top + h), all_screens=True)
        self.last_problem = ""
        return img.convert("RGB").resize((dev_w, dev_h), Image.BICUBIC)
