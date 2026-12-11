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
    PAYMENT_REQUIRED = "PAYMENT_REQUIRED"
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

# Checkout without a chosen payment method: the user picks one by hand.
PAYMENT_REQUIRED_KEYWORDS: tuple[str, ...] = (
    "pilih metode pembayaran",
    "silakan pilih metode",
    "select payment method",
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

# Screens after "Buat Pesanan" (only trusted once the bot pressed it).
ORDER_SUCCESS_KEYWORDS: tuple[str, ...] = (
    "pesanan berhasil",
    "pembayaran berhasil",
    "menunggu pembayaran",
    "pesanan telah dibuat",
    "bayar sebelum",
    "batas waktu pembayaran",
    "selesaikan pembayaran",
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
    "opsi pengiriman",
    "pesan untuk penjual",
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
# Buttons that identify a product page (fuzzy-matched, unlike the bare "Beli").
PRODUCT_BUTTON_LABELS: tuple[str, ...] = ("Beli Dengan Voucher", "Beli Sekarang", "Masukkan Keranjang")
# Kept for the manual "scan" preview in the GUI.
DEFAULT_TARGET_LABELS: tuple[str, ...] = DEFAULT_BUY_LABELS + DEFAULT_PLACE_ORDER_LABELS

# Never tap a box containing one of these words, even on a fuzzy match
# ('Batal Pesanan' is 88% similar to 'Buat Pesanan').
NEVER_TAP_WORDS: tuple[str, ...] = ("batal", "batalkan", "hapus", "cancel", "kembali", "belanja lagi")

BOUNDS_RE = re.compile(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]")
RUPIAH_RE = re.compile(r"rp\s*([0-9][0-9.,]*)", re.I)
# A full Rupiah amount like 'Rp15.140.050'. OCR may misread the 'p'
# ('RP', 'RB', 'RD'), so any one letter after 'R' is accepted; the digits must
# form complete groups of three, so a garbled amount is rejected, not guessed.
STRICT_RUPIAH_RE = re.compile(r"(?<![a-z])r[a-z]?\s*(\d{1,3}(?:[.,]\d{3})+)(?![\d.,]*\d)", re.I)
# Amounts below Rp1.000 (flash prices such as 'Rp12') have no thousands group.
SMALL_RUPIAH_RE = re.compile(r"(?<![a-z])r[a-z]?\s*(\d{1,3})(?![\d.,])", re.I)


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
    if _contains_any(boxes, PAYMENT_REQUIRED_KEYWORDS):
        return Stage.PAYMENT_REQUIRED
    if _contains_any(boxes, CHECKOUT_REVIEW_MARKERS) or find_best_box(boxes, DEFAULT_PLACE_ORDER_LABELS):
        return Stage.CHECKOUT
    if _contains_any(boxes, VARIANT_SHEET_MARKERS):
        return Stage.VARIANT_SHEET
    if _contains_any(boxes, PRODUCT_PAGE_MARKERS) or find_best_box(boxes, PRODUCT_BUTTON_LABELS):
        return Stage.PRODUCT_PAGE
    if _contains_any(boxes, SOLD_OUT_KEYWORDS):
        return Stage.SOLD_OUT
    if _contains_any(boxes, NOT_STARTED_KEYWORDS):
        return Stage.NOT_STARTED
    if _contains_any(boxes, FLASH_SALE_LIST_MARKERS):
        return Stage.FLASH_SALE_LIST
    return Stage.UNKNOWN


def _letters(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^a-z ]", " ", text)).strip()


def _match_tier(target: str, text: str) -> int:
    """3 = exact, 2 = target is a whole-word phrase inside text,
    1 = text is a fragment of a multi-line target label, or an OCR misread
    ('Bell Sekarang', 'Bel Veagan Voucher'), 0 = no match."""
    if target == text:
        return 3
    if re.search(rf"(?<!\w){re.escape(target)}(?!\w)", text):
        return 2
    if len(text) >= 4 and re.search(rf"(?<!\w){re.escape(text)}(?!\w)", target):
        return 1
    clean = _letters(text)
    if len(target) >= 6 and clean:
        threshold = 0.80 if len(target) >= 10 else 0.88
        if SequenceMatcher(None, target, clean).ratio() >= threshold:
            return 1
    return 0


def _never_tap(norm_text: str) -> bool:
    return any(re.search(rf"(?<!\w){re.escape(w)}(?!\w)", norm_text) for w in NEVER_TAP_WORDS)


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
        if not norm or _never_tap(norm):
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


def parse_strict_rupiah(text: str, allow_small: bool = False) -> Optional[int]:
    m = STRICT_RUPIAH_RE.search(text)
    if not m and allow_small:
        m = SMALL_RUPIAH_RE.search(text)
    if not m:
        return None
    return int(re.sub(r"[^0-9]", "", m.group(1)))


_TOTAL_EXCLUDE_RE = re.compile(r"^(sub)?total (\d+ )?(produk|proteksi|diskon|pengiriman)|subtotal")


def extract_total_price(boxes: Sequence[OcrTextBox]) -> Optional[int]:
    """Reads the amount to pay on the checkout screen.

    Shopee's bottom bar shows 'Total Rp15.140.050' (with 'Hemat Rp...' below);
    the 'Rincian Pembayaran' section shows 'Total Pembayaran Rp...'. Lines such
    as 'Total 1 Produk' or 'Subtotal ...' are ignored. Only complete amounts
    ('Rp' + groups of 3 digits) are accepted, so a garbled read gives None.
    Small amounts such as 'Rp12' are accepted too; the runner confirms them
    with a second read before trusting them."""
    labels = []
    for b in boxes:
        norm = normalize_ocr_text(b.text)
        if not norm.startswith("total") or _TOTAL_EXCLUDE_RE.search(norm):
            continue
        labels.append(b)
    labels.sort(key=lambda b: -b.center_y)  # bottom bar first
    for lb in labels:
        own = parse_strict_rupiah(lb.text, True)
        if own is not None:
            return own
        row_tol = max(lb.bottom - lb.top, 40) * 1.5
        same_row = [
            b for b in boxes
            if b is not lb
            and abs(b.center_y - lb.center_y) <= row_tol
            and b.left >= lb.left
            and "hemat" not in normalize_ocr_text(b.text)
            and parse_strict_rupiah(b.text, True) is not None
        ]
        if same_row:
            same_row.sort(key=lambda b: abs(b.left - lb.right))
            return parse_strict_rupiah(same_row[0].text, True)
        below = [
            b for b in boxes
            if 0 <= b.top - lb.bottom <= 90
            and abs(b.center_x - lb.center_x) <= 350
            and "hemat" not in normalize_ocr_text(b.text)
            and parse_strict_rupiah(b.text, True) is not None
        ]
        if below:
            below.sort(key=lambda b: b.top)
            return parse_strict_rupiah(below[0].text, True)
    return None


def extract_sheet_price(boxes: Sequence[OcrTextBox]) -> Optional[int]:
    """Item price at the top of the 'Beli Sekarang' sheet (above 'Jumlah').
    Instalment amounts below 'Jumlah' are ignored. When a crossed-out normal
    price is shown next to the flash price, the lower one is the real price."""
    jumlah = [b for b in boxes if normalize_ocr_text(b.text).startswith("jumlah")]
    if not jumlah:
        return None
    limit = min(b.top for b in jumlah)
    prices = [parse_strict_rupiah(b.text, True) for b in boxes if b.bottom <= limit]
    prices = [p for p in prices if p]
    return min(prices) if prices else None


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


def ocr_binarize(image: Any, scale: float = 1.0) -> Any:
    """Black-on-white image for Tesseract, tuned for Shopee's UI.

    Shopee's action buttons are white text on solid red/orange. Tesseract reads
    dark text on light background best, so solid coloured blocks (found on a
    1/8-size saturation map, which ignores thin red price text) are inverted:
    inside them light pixels become ink, elsewhere dark pixels become ink."""
    from PIL import Image, ImageChops, ImageFilter  # type: ignore

    rgb = image.convert("RGB")
    if scale != 1.0:
        rgb = rgb.resize((max(1, int(rgb.width * scale)), max(1, int(rgb.height * scale))), Image.BILINEAR)
    r, g, b = rgb.split()
    mn = ImageChops.darker(ImageChops.darker(r, g), b)
    mx = ImageChops.lighter(ImageChops.lighter(r, g), b)
    sat = ImageChops.subtract(mx, mn)
    w, h = rgb.size
    # Saturation map on ~16 device-pixel cells: a solid button fills a cell,
    # even big bold red text ('Rp15.140.050') covers well under half of one.
    cell = max(4, int(round(16 * scale)))
    small = sat.resize((max(1, w // cell), max(1, h // cell)), Image.BOX).point(lambda v: 255 if v > 110 else 0)
    # Close the mask (fill the text holes). The edge of each button is then
    # blanked out (neither ink rule applies there): otherwise the white rim
    # outside or the red rim inside becomes a thick black frame, and Tesseract
    # skips text inside a frame.
    closed = small.filter(ImageFilter.MaxFilter(3)).filter(ImageFilter.MinFilter(3))
    # Opening with a 5-cell window (~80 device px) drops coloured shapes that
    # are not as tall as a button: big orange price text stays normal text.
    closed = closed.filter(ImageFilter.MinFilter(5)).filter(ImageFilter.MaxFilter(5))
    inner = closed.filter(ImageFilter.MinFilter(3)).resize((w, h), Image.NEAREST)
    outer = closed.filter(ImageFilter.MaxFilter(3)).resize((w, h), Image.NEAREST)
    dark_ink = mn.point(lambda v: 0 if v < 160 else 255)
    light_ink = mn.point(lambda v: 0 if v > 110 else 255)
    white = Image.new("L", (w, h), 255)
    out = Image.composite(white, dark_ink, outer)
    return Image.composite(light_ink, out, inner)


# Screen bands read by OCR: (top, bottom, scale), as fractions of the height.
# The bottom bar (all action buttons and the checkout total) is read at full
# resolution; the rest at half resolution.
TOP_BAND = (0.0, 0.25, 0.5)
MIDDLE_BAND = (0.25, 0.86, 0.5)
BOTTOM_BAR = (0.86, 1.0, 1.0)
FULL_REGIONS = (TOP_BAND, MIDDLE_BAND, BOTTOM_BAR)
# Quick read: everything the buy flow needs (buttons, 'Jumlah', totals, a
# CAPTCHA in the middle), without the header and product photo.
QUICK_REGIONS = (MIDDLE_BAND, BOTTOM_BAR)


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


def screen_thumb(image: Any) -> Any:
    """Tiny grayscale copy used to notice that the screen changed."""
    from PIL import Image  # type: ignore

    return image.convert("L").resize((24, 54), Image.BOX)


def thumb_diff(a: Any, b: Any) -> float:
    """Mean absolute difference (0-255) between two thumbnails."""
    from PIL import ImageChops, ImageStat  # type: ignore

    if a is None or b is None or a.size != b.size:
        return 255.0
    return float(ImageStat.Stat(ImageChops.difference(a, b)).mean[0])


# A new screen, sheet or popup changes the thumbnail by far more than this;
# a highlighted variant or a blinking cursor by less.
SCREEN_CHANGED_DIFF = 6.0
SCREEN_STABLE_DIFF = 1.5
FAST_CAPTURE_MS = 150.0


def parse_wm_size(output: str) -> Optional[tuple[int, int]]:
    """`adb shell wm size` -> (width, height); an override size wins."""
    found: dict[str, tuple[int, int]] = {}
    for line in output.splitlines():
        m = re.search(r"(physical|override) size:\s*(\d+)x(\d+)", line, re.I)
        if m:
            found[m.group(1).lower()] = (int(m.group(2)), int(m.group(3)))
    return found.get("override") or found.get("physical")


class ScreenOcrScanner:
    """Reads on-screen text from the device.

    mode="ocr" (default): screenshot + Tesseract, read per screen band in
    parallel (one tesseract process per band).
    mode="auto": try the Android accessibility tree first; it is skipped for
    `ui_retry_after_s` after failing twice or taking longer than `ui_slow_ms`.
    The screenshot format (RAW or PNG) is timed once and the faster one kept.

    capture="auto" (default): copy the screen from the scrcpy mirror window
    when it is visible (~30 ms), else `adb screencap` (0.5-3 s).
    capture="adb": always `adb screencap`.
    """

    def __init__(
        self,
        adb_path: str = "adb",
        *,
        mode: str = "ocr",
        ocr_scale: float = 0.5,
        ui_timeout_s: float = 1.5,
        ui_retry_after_s: float = 60.0,
        ui_slow_ms: float = 800.0,
        capture: str = "auto",
        window_capture: Optional[Any] = None,
    ) -> None:
        self.adb_path = adb_path
        self.mode = mode
        self.ocr_scale = ocr_scale
        self.ui_timeout_s = ui_timeout_s
        self.ui_retry_after_s = ui_retry_after_s
        self.ui_slow_ms = ui_slow_ms
        self._ui_failures = 0
        self._ui_disabled_until = 0.0
        self._tess_lang: Optional[str] = None
        self._capture_format: Optional[str] = None
        self._pool: Optional[Any] = None
        self.capture = capture
        self.window_capture = window_capture
        self._device_sizes: dict[str, tuple[int, int]] = {}
        self.last_capture_source = ""
        self.last_capture_ms = 0.0
        self.last_thumb: Optional[Any] = None
        self.last_source = ""
        self.last_read_ms = 0.0
        self.last_detail = ""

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

    # -- screenshot ---------------------------------------------------------
    def _capture_raw(self, adb_exe: str, device_serial: str) -> Optional[Any]:
        from PIL import Image  # type: ignore

        proc = subprocess.run(
            [adb_exe, "-s", device_serial, "exec-out", "screencap"],
            capture_output=True,
            timeout=6,
            check=False,
        )
        decoded = decode_raw_screencap(proc.stdout) if proc.returncode == 0 else None
        if decoded is None:
            return None
        width, height, mode, pixels = decoded
        target_mode = "RGB" if mode == "RGBX" else "RGBA"
        return Image.frombuffer(target_mode, (width, height), pixels, "raw", mode, 0, 1)

    def _capture_png(self, adb_exe: str, device_serial: str) -> Optional[Any]:
        from PIL import Image  # type: ignore

        proc = subprocess.run(
            [adb_exe, "-s", device_serial, "exec-out", "screencap", "-p"],
            capture_output=True,
            timeout=8,
            check=False,
        )
        if proc.returncode != 0 or not proc.stdout.startswith(b"\x89PNG"):
            return None
        img = Image.open(io.BytesIO(proc.stdout))
        img.load()
        return img

    def device_size(self, device_serial: str) -> Optional[tuple[int, int]]:
        """Screen size in tap coordinates (cached per device)."""
        if device_serial in self._device_sizes:
            return self._device_sizes[device_serial]
        try:
            proc = subprocess.run(
                [self._resolve_adb(), "-s", device_serial, "shell", "wm", "size"],
                capture_output=True,
                timeout=5,
                check=False,
            )
            size = parse_wm_size(proc.stdout.decode("utf-8", errors="replace"))
        except (OSError, subprocess.TimeoutExpired):
            size = None
        if size:
            self._device_sizes[device_serial] = size
        return size

    def _grab_window(self, device_serial: str) -> Optional[Any]:
        if self.capture not in ("auto", "scrcpy") or self.window_capture is None:
            return None
        size = self.device_size(device_serial)
        if size is None:
            return None
        return self.window_capture.grab(size)

    def capture_screen_image(self, device_serial: str) -> Any:
        import importlib.util

        if importlib.util.find_spec("PIL") is None:
            raise OcrNotAvailableError("Pillow belum terpasang. Jalankan install-windows.bat.")
        t0 = time.perf_counter()
        img = self._grab_window(device_serial)
        if img is not None:
            self.last_capture_source = "scrcpy"
        else:
            img = self._capture_adb(device_serial)
            self._device_sizes.setdefault(device_serial, img.size)
            self.last_capture_source = self._capture_format or "adb"
            problem = getattr(self.window_capture, "last_problem", "")
            if self.capture in ("auto", "scrcpy") and problem:
                self.last_capture_source += f" - scrcpy: {problem}"
        self.last_capture_ms = (time.perf_counter() - t0) * 1000
        return img

    def _capture_adb(self, device_serial: str) -> Any:
        adb_exe = self._resolve_adb()
        if self._capture_format is None:
            # First capture: time both formats and keep the faster one.
            timings: dict[str, float] = {}
            images: dict[str, Any] = {}
            for fmt, fn in (("raw", self._capture_raw), ("png", self._capture_png)):
                t0 = time.perf_counter()
                img = fn(adb_exe, device_serial)
                if img is not None:
                    timings[fmt] = time.perf_counter() - t0
                    images[fmt] = img
            if not timings:
                raise RuntimeError("Gagal mengambil tangkapan layar ADB (RAW dan PNG).")
            self._capture_format = min(timings, key=lambda k: timings[k])
            return images[self._capture_format]
        fn = self._capture_raw if self._capture_format == "raw" else self._capture_png
        img = fn(adb_exe, device_serial)
        if img is None:
            self._capture_format = None  # re-time next time
            raise RuntimeError("Gagal mengambil tangkapan layar ADB.")
        return img

    # -- OCR ----------------------------------------------------------------
    def _tesseract(self) -> Any:
        try:
            import pytesseract  # type: ignore
        except ImportError as exc:
            raise OcrNotAvailableError("pytesseract / Pillow belum terpasang. Jalankan install-windows.bat.") from exc
        tess_exe = find_tesseract_executable()
        if not tess_exe:
            raise OcrNotAvailableError(
                "tesseract.exe belum ditemukan. Jalankan install-windows.bat atau pasang UB-Mannheim.TesseractOCR."
            )
        pytesseract.pytesseract.tesseract_cmd = tess_exe
        # Bands are OCR'd by parallel tesseract processes; without this limit
        # each one starts a thread per CPU core and they starve each other.
        os.environ["OMP_THREAD_LIMIT"] = "1"
        if self._tess_lang is None:
            try:
                langs = set(pytesseract.get_languages(config=""))
            except Exception:
                langs = set()
            self._tess_lang = "ind+eng" if "ind" in langs else "eng"
        return pytesseract

    def _ocr_band(self, pytesseract: Any, image: Any, band: tuple[float, float, float]) -> list[OcrTextBox]:
        top, bottom, scale = band
        y0, y1 = int(image.height * top), int(image.height * bottom)
        if y1 <= y0:
            return []
        prepared = ocr_binarize(image.crop((0, y0, image.width, y1)), scale)
        data = pytesseract.image_to_data(
            prepared,
            lang=self._tess_lang,
            config="--psm 11",
            output_type=pytesseract.Output.DICT,
        )
        return [
            OcrTextBox(b.text, b.confidence, b.left, b.top + y0, b.right, b.bottom + y0)
            for b in group_tesseract_words(data, scale=scale)
        ]

    def ocr_regions(self, image: Any, regions: Sequence[tuple[float, float, float]] = FULL_REGIONS) -> list[OcrTextBox]:
        """OCR of the given screen bands, in parallel; coordinates in device pixels."""
        pytesseract = self._tesseract()
        if len(regions) == 1:
            return self._ocr_band(pytesseract, image, regions[0])
        if self._pool is None:
            from concurrent.futures import ThreadPoolExecutor

            self._pool = ThreadPoolExecutor(max_workers=3)
        futures = [self._pool.submit(self._ocr_band, pytesseract, image, band) for band in regions]
        boxes: list[OcrTextBox] = []
        for fut in futures:
            boxes.extend(fut.result())
        return boxes

    def extract_tesseract_boxes(self, image: Any) -> list[OcrTextBox]:
        return self.ocr_regions(image, FULL_REGIONS)

    # -- combined -----------------------------------------------------------
    def _capture_after_change(
        self, device_serial: str, changed_from: Optional[Any], timeout_s: float
    ) -> tuple[Any, int]:
        """Captures the screen. With `changed_from` (the thumbnail from before a
        tap) it first waits, up to `timeout_s`, until the screen differs from
        it and, with a fast capture source, until an animation has settled:
        OCR of the old screen or of a sliding sheet would give wrong taps."""
        image = self.capture_screen_image(device_serial)
        thumb = screen_thumb(image)
        captures = 0
        if changed_from is not None:
            deadline = time.perf_counter() + timeout_s
            while thumb_diff(thumb, changed_from) < SCREEN_CHANGED_DIFF and time.perf_counter() < deadline:
                image = self.capture_screen_image(device_serial)
                thumb = screen_thumb(image)
                captures += 1
            settle_until = time.perf_counter() + 0.6
            while self.last_capture_ms < FAST_CAPTURE_MS and time.perf_counter() < settle_until:
                nxt = self.capture_screen_image(device_serial)
                nthumb = screen_thumb(nxt)
                captures += 1
                image, stable = nxt, thumb_diff(nthumb, thumb) < SCREEN_STABLE_DIFF
                thumb = nthumb
                if stable:
                    break
        self.last_thumb = thumb
        return image, captures

    def warm_up(self, device_serial: str) -> str:
        """First capture + OCR before the sale: picks the capture method and
        starts Tesseract once, so the first read at the start time is fast."""
        if self._capture_format is None:
            # Also time the ADB screenshot formats now, so a fallback from the
            # scrcpy window during the sale does not pay for it.
            self._device_sizes.setdefault(device_serial, self._capture_adb(device_serial).size)
        self.device_size(device_serial)
        self.read_boxes(device_serial)
        return self.last_detail

    def read_boxes(
        self,
        device_serial: str,
        *,
        quick: bool = False,
        changed_from: Optional[Any] = None,
        change_timeout_s: float = 1.5,
    ) -> list[OcrTextBox]:
        """Full read (quick=False) or quick read of the middle + bottom bands.
        `changed_from`: see _capture_after_change."""
        t0 = time.perf_counter()
        boxes: list[OcrTextBox] = []
        source = ""
        detail = ""
        use_ui = (
            not quick
            and self.mode in ("auto", "uiautomator")
            and time.monotonic() >= self._ui_disabled_until
        )
        if use_ui:
            boxes = self.capture_ui_tree_boxes(device_serial)
            ui_ms = (time.perf_counter() - t0) * 1000
            detail = f"ui {ui_ms:.0f}ms"
            if boxes:
                self._ui_failures = 0
                source = "ui"
            else:
                self._ui_failures += 1
            if self._ui_failures >= 2 or (self.mode == "auto" and ui_ms > self.ui_slow_ms):
                self._ui_disabled_until = time.monotonic() + self.ui_retry_after_s
                self._ui_failures = 0
        need_ocr = quick or self.mode == "ocr" or (
            self.mode == "auto" and (not boxes or classify_shopee_screen(boxes) == Stage.UNKNOWN)
        )
        if need_ocr:
            t1 = time.perf_counter()
            image, waited = self._capture_after_change(device_serial, changed_from, change_timeout_s)
            t2 = time.perf_counter()
            boxes = boxes + self.ocr_regions(image, QUICK_REGIONS if quick else FULL_REGIONS)
            t3 = time.perf_counter()
            name = "ocr-cepat" if quick else "ocr"
            source = f"{source}+{name}" if source else name
            cap = f"ambil {self.last_capture_source} {1000 * (t2 - t1):.0f}ms, ocr {1000 * (t3 - t2):.0f}ms"
            if waited:
                cap += f", tunggu layar berubah {waited}x"
            detail = f"{detail}, {cap}" if detail else cap
        self.last_source = source
        self.last_read_ms = round((time.perf_counter() - t0) * 1000, 1)
        self.last_detail = f"{source} {self.last_read_ms:.0f}ms ({detail})"
        return boxes

    def read_boxes_fast(self, device_serial: str) -> list[OcrTextBox]:
        return self.read_boxes(device_serial, quick=True)

    def scan_device_for_text(self, device_serial: str, target_labels: Iterable[str]) -> OcrMatchResult:
        labels = [lbl.strip() for lbl in target_labels if lbl.strip()]
        return match_target_box(self.read_boxes(device_serial), labels)
