"""Screen reading for the Shopee app on an Android device.

Two sources of on-screen text are combined:
  1) the Android accessibility tree (`uiautomator dump`): exact text + bounds,
     but slow or failing on screens that never go idle (countdown timers);
  2) a screenshot read with Tesseract OCR: works on any screen.

`classify_shopee_screen` turns the text into a stage (product page, variant
sheet, checkout, CAPTCHA, ...) that `auto_runner.AutoBuyRunner` acts on.
"""
from __future__ import annotations

import io
import os
import re
import shutil
import struct
import subprocess
import time
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from difflib import SequenceMatcher
from typing import Any, Iterable, Optional, Sequence


class Stage:
    CAPTCHA = "CAPTCHA"
    PIN_ENTRY = "PIN_ENTRY"
    ORDER_SUCCESS = "ORDER_SUCCESS"
    BUSY = "BUSY"
    ERROR_POPUP = "ERROR_POPUP"
    CHECKOUT = "CHECKOUT_REVIEW"
    VARIANT_SHEET = "VARIANT_SHEET"
    PRODUCT_PAGE = "PRODUCT_PAGE"
    SOLD_OUT = "SOLD_OUT"
    NOT_STARTED = "NOT_STARTED"
    FLASH_SALE_LIST = "FLASH_SALE_LIST"
    UNKNOWN = "UNKNOWN"


# --- Screen markers (lower-case). Adjust here if Shopee changes its wording. ---

# CAPTCHA / slider: the only step the user solves by hand.
CHALLENGE_KEYWORDS: tuple[str, ...] = (
    "captcha",
    "verifikasi keamanan",
    "geser untuk verifikasi",
    "geser kepingan",
    "geser slider",
    "puzzle",
    "bukan robot",
    "security verification",
    "slide to verify",
    "drag the slider",
)

# Virtual queue / server busy: wait without tapping, then continue.
BUSY_KEYWORDS: tuple[str, ...] = (
    "antrean",
    "antrian",
    "virtual queue",
    "traffic sedang padat",
    "sedang ramai",
    "mohon tunggu",
)

# PIN pad: the bot never stores or types a payment PIN.
PIN_KEYWORDS: tuple[str, ...] = (
    "masukkan pin",
    "pin shopeepay",
    "enter pin",
    "enter your pin",
)

ORDER_SUCCESS_KEYWORDS: tuple[str, ...] = (
    "pesanan berhasil",
    "pembayaran berhasil",
    "menunggu pembayaran",
    "pesanan telah dibuat",
    "order placed",
    "order successful",
)

ERROR_POPUP_KEYWORDS: tuple[str, ...] = (
    "terjadi kesalahan",
    "silakan coba lagi",
    "coba lagi nanti",
    "something went wrong",
)

CHECKOUT_REVIEW_MARKERS: tuple[str, ...] = (
    "buat pesanan",
    "total pembayaran",
    "rincian pembayaran",
    "metode pembayaran",
    "place order",
)

VARIANT_SHEET_MARKERS: tuple[str, ...] = (
    "jumlah",
    "quantity",
)

PRODUCT_PAGE_MARKERS: tuple[str, ...] = (
    "beli dengan voucher",
    "beli sekarang",
    "masukkan keranjang",
    "buy now",
)

SOLD_OUT_KEYWORDS: tuple[str, ...] = (
    "stok habis",
    "habis terjual",
    "produk habis",
    "sold out",
    "kuota flash sale telah habis",
    "melebihi batas pembelian",
)

NOT_STARTED_KEYWORDS: tuple[str, ...] = (
    "segera hadir",
    "akan dimulai",
    "dimulai dalam",
    "starts in",
    "ingatkan saya",
)

FLASH_SALE_LIST_MARKERS: tuple[str, ...] = (
    "flash sale",
    "sedang berjalan",
    "akan datang",
)

DEFAULT_BUY_LABELS: tuple[str, ...] = (
    "Beli Dengan Voucher",
    "Beli Sekarang",
    "Beli",
)
DEFAULT_SHEET_CONFIRM_LABELS: tuple[str, ...] = (
    "Beli Sekarang",
    "Beli Dengan Voucher",
    "Konfirmasi",
    "OK",
)
DEFAULT_PLACE_ORDER_LABELS: tuple[str, ...] = (
    "Buat Pesanan",
    "Place Order",
)
DEFAULT_POPUP_DISMISS_LABELS: tuple[str, ...] = (
    "OK",
    "Coba Lagi",
    "Mengerti",
    "Tutup",
)
# Kept for the manual "scan" preview in the GUI.
DEFAULT_TARGET_LABELS: tuple[str, ...] = DEFAULT_BUY_LABELS + DEFAULT_PLACE_ORDER_LABELS

BOUNDS_RE = re.compile(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]")
RUPIAH_RE = re.compile(r"rp\s*([0-9][0-9.,]*)", re.I)


@dataclass(frozen=True)
class OcrTextBox:
    text: str
    confidence: float
    left: int
    top: int
    right: int
    bottom: int

    @property
    def center_x(self) -> int:
        return (self.left + self.right) // 2

    @property
    def center_y(self) -> int:
        return (self.top + self.bottom) // 2


@dataclass(frozen=True)
class OcrMatchResult:
    found: bool
    matched_box: Optional[OcrTextBox]
    challenge_detected: bool
    challenge_text: Optional[str]
    screen_stage: str
    checkout_boundary_reached: bool
    all_boxes_count: int
    message: str


def normalize_ocr_text(text: str) -> str:
    return re.sub(r"\s+", " ", text.strip().lower())


def parse_target_labels(raw: str) -> list[str]:
    return [part.strip() for part in raw.split(",") if part.strip()]


def _contains_any(boxes: Sequence[OcrTextBox], keywords: Iterable[str]) -> Optional[str]:
    for box in boxes:
        norm = normalize_ocr_text(box.text)
        for keyword in keywords:
            if keyword in norm:
                return box.text
    return None


def detect_challenge_text(boxes: Sequence[OcrTextBox]) -> Optional[str]:
    return _contains_any(boxes, CHALLENGE_KEYWORDS)


def classify_shopee_screen(boxes: Sequence[OcrTextBox]) -> str:
    """Classifies the visible Shopee screen. Order matters: blocking states
    (CAPTCHA, PIN) win over anything actionable behind them."""
    if detect_challenge_text(boxes) is not None:
        return Stage.CAPTCHA
    if _contains_any(boxes, PIN_KEYWORDS):
        return Stage.PIN_ENTRY
    if _contains_any(boxes, ORDER_SUCCESS_KEYWORDS):
        return Stage.ORDER_SUCCESS
    if _contains_any(boxes, BUSY_KEYWORDS):
        return Stage.BUSY
    if _contains_any(boxes, ERROR_POPUP_KEYWORDS):
        return Stage.ERROR_POPUP
    if _contains_any(boxes, CHECKOUT_REVIEW_MARKERS):
        return Stage.CHECKOUT
    if _contains_any(boxes, VARIANT_SHEET_MARKERS):
        return Stage.VARIANT_SHEET
    if _contains_any(boxes, PRODUCT_PAGE_MARKERS):
        return Stage.PRODUCT_PAGE
    if _contains_any(boxes, SOLD_OUT_KEYWORDS):
        return Stage.SOLD_OUT
    if _contains_any(boxes, NOT_STARTED_KEYWORDS):
        return Stage.NOT_STARTED
    if _contains_any(boxes, FLASH_SALE_LIST_MARKERS):
        return Stage.FLASH_SALE_LIST
    return Stage.UNKNOWN


def _match_tier(target: str, text: str) -> int:
    """3 = exact, 2 = target is a whole-word phrase inside text,
    1 = text is a fragment of a multi-line target label, or a near-identical
    OCR misread ('Buat Pesana', 'Beli Sekarag'), 0 = no match."""
    if target == text:
        return 3
    if re.search(rf"(?<!\w){re.escape(target)}(?!\w)", text):
        return 2
    if len(text) >= 4 and re.search(rf"(?<!\w){re.escape(text)}(?!\w)", target):
        return 1
    if len(target) >= 6 and SequenceMatcher(None, target, text).ratio() >= 0.88:
        return 1
    return 0


def find_best_box(
    boxes: Sequence[OcrTextBox],
    labels: Sequence[str],
    *,
    min_confidence: float = 0.45,
    min_y_ratio: float = 0.0,
) -> Optional[OcrTextBox]:
    """Finds the box that best matches one of `labels`.
    Preference: match tier, earlier label, confidence, lower on screen
    (action buttons live in the bottom bar). `min_y_ratio` ignores boxes in
    the top part of the screen (e.g. the product title behind a sheet)."""
    targets = [normalize_ocr_text(lbl) for lbl in labels if lbl.strip()]
    if not targets or not boxes:
        return None
    screen_h = max(b.bottom for b in boxes) or 1
    best: Optional[OcrTextBox] = None
    best_score: tuple[int, int, float, int] = (0, 0, 0.0, 0)
    for box in boxes:
        if box.confidence < min_confidence:
            continue
        if box.center_y < screen_h * min_y_ratio:
            continue
        norm = normalize_ocr_text(box.text)
        if not norm:
            continue
        for idx, target in enumerate(targets):
            tier = _match_tier(target, norm)
            if not tier:
                continue
            score = (tier, -idx, box.confidence, box.center_y)
            if best is None or score > best_score:
                best, best_score = box, score
    return best


def parse_rupiah(text: str) -> Optional[int]:
    m = RUPIAH_RE.search(text)
    if not m:
        return None
    digits = re.sub(r"[^0-9]", "", m.group(1))
    return int(digits) if digits else None


def extract_total_price(boxes: Sequence[OcrTextBox]) -> Optional[int]:
    """Reads 'Total Pembayaran Rp...' from the checkout screen. The amount may
    be in the same box, to the right on the same row, or just below."""
    labels = [
        b for b in boxes
        if "total pembayaran" in normalize_ocr_text(b.text)
        or "total payment" in normalize_ocr_text(b.text)
    ]
    labels.sort(key=lambda b: -b.center_y)  # bottom bar first
    for lb in labels:
        own = parse_rupiah(lb.text)
        if own is not None:
            return own
        row_tol = max(lb.bottom - lb.top, 40) * 1.5
        same_row = [
            b for b in boxes
            if b is not lb and abs(b.center_y - lb.center_y) <= row_tol and parse_rupiah(b.text) is not None
        ]
        if same_row:
            same_row.sort(key=lambda b: (b.left < lb.left, abs(b.center_x - lb.center_x)))
            return parse_rupiah(same_row[0].text)
        below = [
            b for b in boxes
            if 0 <= b.top - lb.bottom <= 90
            and abs(b.center_x - lb.center_x) <= 350
            and parse_rupiah(b.text) is not None
        ]
        if below:
            below.sort(key=lambda b: b.top)
            return parse_rupiah(below[0].text)
    return None


def match_target_box(
    boxes: Sequence[OcrTextBox],
    target_labels: Sequence[str],
    min_confidence: float = 0.45,
) -> OcrMatchResult:
    """Manual preview helper used by the GUI's scan button."""
    stage = classify_shopee_screen(boxes)
    challenge = detect_challenge_text(boxes)
    if challenge is not None:
        return OcrMatchResult(
            found=False,
            matched_box=None,
            challenge_detected=True,
            challenge_text=challenge,
            screen_stage=stage,
            checkout_boundary_reached=False,
            all_boxes_count=len(boxes),
            message=f"CAPTCHA terdeteksi ('{challenge}'). Geser/selesaikan manual di HP atau scrcpy.",
        )
    box = find_best_box(boxes, target_labels, min_confidence=min_confidence)
    if box is None:
        return OcrMatchResult(
            found=False,
            matched_box=None,
            challenge_detected=False,
            challenge_text=None,
            screen_stage=stage,
            checkout_boundary_reached=stage == Stage.CHECKOUT,
            all_boxes_count=len(boxes),
            message=(
                f"Layar [{stage}]: teks target ({', '.join(target_labels)}) belum terlihat "
                f"({len(boxes)} teks terbaca)."
            ),
        )
    return OcrMatchResult(
        found=True,
        matched_box=box,
        challenge_detected=False,
        challenge_text=None,
        screen_stage=stage,
        checkout_boundary_reached=stage == Stage.CHECKOUT,
        all_boxes_count=len(boxes),
        message=(
            f"Layar [{stage}]: teks '{box.text}' ditemukan (skor={box.confidence:.2f}) "
            f"di ({box.center_x}, {box.center_y})."
        ),
    )


def parse_uiautomator_xml(xml_text: str) -> list[OcrTextBox]:
    start = xml_text.find("<hierarchy")
    if start < 0:
        return []
    clean_xml = xml_text[start:]
    end = clean_xml.rfind("</hierarchy>")
    if end >= 0:
        clean_xml = clean_xml[: end + len("</hierarchy>")]
    try:
        root = ET.fromstring(clean_xml)
    except ET.ParseError:
        return []

    boxes: list[OcrTextBox] = []
    for node in root.iter("node"):
        label = (node.attrib.get("text") or "").strip() or (
            node.attrib.get("content-desc") or ""
        ).strip()
        if not label:
            continue
        m = BOUNDS_RE.search(node.attrib.get("bounds") or "")
        if not m:
            continue
        left, top, right, bottom = (int(g) for g in m.groups())
        if right <= left or bottom <= top:
            continue
        boxes.append(OcrTextBox(text=label, confidence=1.0, left=left, top=top, right=right, bottom=bottom))
    return boxes


def group_tesseract_words(data: dict[str, list[Any]], scale: float = 1.0) -> list[OcrTextBox]:
    """Groups pytesseract.image_to_data words into lines so multi-word buttons
    form one box. `scale` is the factor the image was resized by; coordinates
    are mapped back to device pixels."""
    texts = data.get("text") or []
    confs = data.get("conf") or []
    lefts = data.get("left") or []
    tops = data.get("top") or []
    widths = data.get("width") or []
    heights = data.get("height") or []
    blocks = data.get("block_num") or []
    pars = data.get("par_num") or []
    lines = data.get("line_num") or []
    inv = 1.0 / scale if scale > 0 else 1.0

    grouped: dict[tuple[int, int, int], list[tuple[str, float, int, int, int, int]]] = {}
    for i in range(len(texts)):
        word = str(texts[i]).strip()
        if not word:
            continue
        try:
            raw_conf = float(confs[i])
        except (ValueError, TypeError, IndexError):
            raw_conf = -1.0
        if raw_conf < 0:
            continue
        conf = max(0.0, min(1.0, raw_conf / 100.0))
        left = int(int(lefts[i]) * inv)
        top = int(int(tops[i]) * inv)
        right = left + max(1, int(int(widths[i]) * inv))
        bottom = top + max(1, int(int(heights[i]) * inv))
        key = (
            int(blocks[i]) if i < len(blocks) else 0,
            int(pars[i]) if i < len(pars) else 0,
            int(lines[i]) if i < len(lines) else i,
        )
        grouped.setdefault(key, []).append((word, conf, left, top, right, bottom))

    boxes: list[OcrTextBox] = []
    for items in grouped.values():
        boxes.append(
            OcrTextBox(
                text=" ".join(w[0] for w in items),
                confidence=round(sum(w[1] for w in items) / len(items), 3),
                left=min(w[2] for w in items),
                top=min(w[3] for w in items),
                right=max(w[4] for w in items),
                bottom=max(w[5] for w in items),
            )
        )
    return boxes


def decode_raw_screencap(data: bytes) -> Optional[tuple[int, int, str, bytes]]:
    """Decodes `screencap` raw output (no PNG encoding on the phone, which is
    the slow part of `screencap -p`). Header is 12 bytes, or 16 on Android 10+
    (extra colour-space field). Returns (width, height, PIL raw mode, pixels)."""
    if len(data) < 16:
        return None
    width, height, fmt = struct.unpack_from("<III", data, 0)
    if not (0 < width <= 10000 and 0 < height <= 10000):
        return None
    expected = width * height * 4
    header = len(data) - expected
    if header not in (12, 16):
        return None
    mode = {1: "RGBA", 2: "RGBX", 5: "BGRA"}.get(fmt)
    if mode is None:
        return None
    return width, height, mode, data[header:]


def ocr_grayscale(image: Any) -> Any:
    """Grayscale tuned for Shopee's UI: the darkest channel of each pixel.
    Normal luminance turns Shopee orange (#ee4d2d) into mid-grey, so white
    button text ('Beli Sekarang', 'Buat Pesanan') has too little contrast for
    Tesseract. In the min channel orange becomes near-black (45) while white
    stays 255, and black text on white is unchanged."""
    from PIL import ImageChops  # type: ignore

    rgb = image.convert("RGB")
    r, g, b = rgb.split()
    return ImageChops.darker(ImageChops.darker(r, g), b)


class OcrNotAvailableError(RuntimeError):
    pass


def find_tesseract_executable() -> Optional[str]:
    in_path = shutil.which("tesseract")
    if in_path:
        return in_path
    candidates = [
        r"C:\Program Files\Tesseract-OCR\tesseract.exe",
        r"C:\Program Files (x86)\Tesseract-OCR\tesseract.exe",
        os.path.join(os.environ.get("LOCALAPPDATA", ""), "Programs", "Tesseract-OCR", "tesseract.exe"),
    ]
    for path in candidates:
        if path and os.path.isfile(path):
            return path
    return None


class ScreenOcrScanner:
    """Reads on-screen text from the device as fast as the screen allows.

    mode="auto": try the accessibility tree first; if it fails twice in a row
    (typical on flash-sale pages with a ticking countdown) it is skipped for
    `ui_retry_after_s` seconds and screenshots + Tesseract are used directly.
    A UI-tree read slower than `ui_slow_ms` disables it the same way: on a
    real Shopee page OCR (~0.5 s) then beats a 1-3 s accessibility dump.
    """

    def __init__(
        self,
        adb_path: str = "adb",
        *,
        mode: str = "auto",
        ocr_scale: float = 0.5,
        ui_timeout_s: float = 1.5,
        ui_retry_after_s: float = 60.0,
        ui_slow_ms: float = 800.0,
        fast_scale: float = 0.4,
        fast_top_ratio: float = 0.2,
    ) -> None:
        self.adb_path = adb_path
        self.mode = mode
        self.ocr_scale = ocr_scale
        self.ui_timeout_s = ui_timeout_s
        self.ui_retry_after_s = ui_retry_after_s
        self.ui_slow_ms = ui_slow_ms
        self.fast_scale = fast_scale
        self.fast_top_ratio = fast_top_ratio
        self._ui_failures = 0
        self._ui_disabled_until = 0.0
        self._tess_lang: Optional[str] = None
        self.last_source = ""
        self.last_read_ms = 0.0

    def _resolve_adb(self) -> str:
        resolved = shutil.which(self.adb_path)
        if not resolved:
            raise FileNotFoundError(
                "adb.exe tidak ditemukan di PATH. Jalankan install-windows.bat terlebih dahulu."
            )
        return resolved

    # -- accessibility tree -------------------------------------------------
    def capture_ui_tree_boxes(self, device_serial: str) -> list[OcrTextBox]:
        adb_exe = self._resolve_adb()
        try:
            proc = subprocess.run(
                [adb_exe, "-s", device_serial, "exec-out", "uiautomator", "dump", "/dev/tty"],
                capture_output=True,
                timeout=self.ui_timeout_s,
                check=False,
            )
        except subprocess.TimeoutExpired:
            return []
        if proc.returncode != 0 or not proc.stdout:
            return []
        return parse_uiautomator_xml(proc.stdout.decode("utf-8", errors="replace"))

    # -- screenshot + OCR ---------------------------------------------------
    def capture_screen_image(self, device_serial: str) -> Any:
        try:
            from PIL import Image  # type: ignore
        except ImportError as exc:
            raise OcrNotAvailableError("Pillow belum terpasang. Jalankan install-windows.bat.") from exc
        adb_exe = self._resolve_adb()
        proc = subprocess.run(
            [adb_exe, "-s", device_serial, "exec-out", "screencap"],
            capture_output=True,
            timeout=6,
            check=False,
        )
        decoded = decode_raw_screencap(proc.stdout) if proc.returncode == 0 else None
        if decoded is not None:
            width, height, mode, pixels = decoded
            target_mode = "RGB" if mode == "RGBX" else "RGBA"
            return Image.frombuffer(target_mode, (width, height), pixels, "raw", mode, 0, 1)
        # Fallback: PNG (slower, but works on every device)
        proc = subprocess.run(
            [adb_exe, "-s", device_serial, "exec-out", "screencap", "-p"],
            capture_output=True,
            timeout=8,
            check=False,
        )
        if proc.returncode != 0 or not proc.stdout.startswith(b"\x89PNG"):
            err = proc.stderr.decode("utf-8", errors="replace").strip()
            raise RuntimeError(f"Gagal mengambil tangkapan layar ADB: {err or 'output bukan gambar'}")
        return Image.open(io.BytesIO(proc.stdout))

    def _tesseract_lang(self, pytesseract: Any) -> str:
        if self._tess_lang is None:
            try:
                langs = set(pytesseract.get_languages(config=""))
            except Exception:
                langs = set()
            self._tess_lang = "ind+eng" if "ind" in langs else "eng"
        return self._tess_lang

    def extract_tesseract_boxes(
        self,
        image: Any,
        *,
        scale: Optional[float] = None,
        top_ratio: float = 0.0,
    ) -> list[OcrTextBox]:
        """OCR of `image`. `top_ratio` skips the top part of the screen (status
        bar / header) to save time; box coordinates stay in device pixels."""
        try:
            import pytesseract  # type: ignore
            from PIL import Image  # type: ignore
        except ImportError as exc:
            raise OcrNotAvailableError("pytesseract / Pillow belum terpasang. Jalankan install-windows.bat.") from exc
        tess_exe = find_tesseract_executable()
        if not tess_exe:
            raise OcrNotAvailableError(
                "tesseract.exe belum ditemukan. Jalankan install-windows.bat atau pasang UB-Mannheim.TesseractOCR."
            )
        pytesseract.pytesseract.tesseract_cmd = tess_exe

        gray = ocr_grayscale(image)
        y_offset = 0
        if 0 < top_ratio < 1:
            y_offset = int(gray.height * top_ratio)
            gray = gray.crop((0, y_offset, gray.width, gray.height))
        scale = self.ocr_scale if scale is None else scale
        scale = scale if 0 < scale < 1 else 1.0
        if scale != 1.0:
            gray = gray.resize((int(gray.width * scale), int(gray.height * scale)), Image.BILINEAR)
        data = pytesseract.image_to_data(
            gray,
            lang=self._tesseract_lang(pytesseract),
            config="--psm 11",
            output_type=pytesseract.Output.DICT,
        )
        boxes = group_tesseract_words(data, scale=scale)
        if y_offset:
            boxes = [
                OcrTextBox(b.text, b.confidence, b.left, b.top + y_offset, b.right, b.bottom + y_offset)
                for b in boxes
            ]
        return boxes

    # -- combined -----------------------------------------------------------
    def read_boxes(self, device_serial: str) -> list[OcrTextBox]:
        t0 = time.perf_counter()
        boxes: list[OcrTextBox] = []
        source = ""
        use_ui = self.mode in ("auto", "uiautomator") and time.monotonic() >= self._ui_disabled_until
        if use_ui:
            boxes = self.capture_ui_tree_boxes(device_serial)
            ui_ms = (time.perf_counter() - t0) * 1000
            if boxes:
                self._ui_failures = 0
                source = "ui"
            else:
                self._ui_failures += 1
            if self._ui_failures >= 2 or (self.mode == "auto" and ui_ms > self.ui_slow_ms):
                self._ui_disabled_until = time.monotonic() + self.ui_retry_after_s
                self._ui_failures = 0
        need_ocr = self.mode == "ocr" or (
            self.mode == "auto" and (not boxes or classify_shopee_screen(boxes) == Stage.UNKNOWN)
        )
        if need_ocr:
            image = self.capture_screen_image(device_serial)
            boxes = boxes + self.extract_tesseract_boxes(image)
            source = f"{source}+ocr" if source else "ocr"
        self.last_source = source
        self.last_read_ms = round((time.perf_counter() - t0) * 1000, 1)
        return boxes

    def read_boxes_fast(self, device_serial: str) -> list[OcrTextBox]:
        """Quick read used while a CAPTCHA is on screen: screenshot + OCR of
        the lower 80% at reduced scale, no UI-tree dump. Enough to see whether
        the CAPTCHA is gone and to find the bottom action button."""
        t0 = time.perf_counter()
        image = self.capture_screen_image(device_serial)
        boxes = self.extract_tesseract_boxes(image, scale=self.fast_scale, top_ratio=self.fast_top_ratio)
        self.last_source = "ocr-fast"
        self.last_read_ms = round((time.perf_counter() - t0) * 1000, 1)
        return boxes

    def scan_device_for_text(self, device_serial: str, target_labels: Iterable[str]) -> OcrMatchResult:
        labels = [lbl.strip() for lbl in target_labels if lbl.strip()]
        return match_target_box(self.read_boxes(device_serial), labels)
