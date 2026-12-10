from __future__ import annotations

import io
import os
import re
import shutil
import subprocess
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from typing import Any, Iterable, Optional, Sequence


# Challenge / verification keywords that MUST trigger an immediate safe stop.
# This assistant never bypasses or solves CAPTCHAs, sliders, or virtual queues.
CHALLENGE_KEYWORDS: tuple[str, ...] = (
    "captcha",
    "verifikasi keamanan",
    "geser untuk verifikasi",
    "geser kepingan",
    "puzzle",
    "bukan robot",
    "security verification",
    "slide to verify",
    "antrean",
    "antrian",
    "virtual queue",
    "traffic sedang padat",
)

# Final payment / order placement labels are blocked from automated OCR clicking.
# Payment and final order confirmation always remain manual in scrcpy.
FORBIDDEN_PAYMENT_KEYWORDS: tuple[str, ...] = (
    "buat pesanan",
    "bayar sekarang",
    "konfirmasi pembayaran",
    "lanjut bayar",
    "pin shopeepay",
    "place order",
    "pay now",
    "confirm payment",
)

CHECKOUT_REVIEW_MARKERS: tuple[str, ...] = (
    "buat pesanan",
    "bayar sekarang",
    "rincian pembayaran",
    "metode pembayaran",
    "total pembayaran",
    "konfirmasi pembayaran",
)

PRODUCT_PAGE_MARKERS: tuple[str, ...] = (
    "beli dengan voucher",
    "beli sekarang",
    "masukkan keranjang",
    "pilih variasi",
)

FLASH_SALE_LIST_MARKERS: tuple[str, ...] = (
    "flash sale",
    "sedang berjalan",
    "akan datang",
    "ingatkan saya",
)

DEFAULT_TARGET_LABELS: tuple[str, ...] = (
    "Beli Dengan Voucher",
    "Beli Sekarang",
    "Beli",
    "Checkout",
)

BOUNDS_RE = re.compile(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]")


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
    labels = [part.strip() for part in raw.split(",") if part.strip()]
    if not labels:
        raise ValueError("Minimal satu teks tombol target OCR harus diisi.")
    for label in labels:
        norm = normalize_ocr_text(label)
        for forbidden in FORBIDDEN_PAYMENT_KEYWORDS:
            if forbidden in norm:
                raise ValueError(
                    f"Target OCR '{label}' diblokir: konfirmasi pesanan & pembayaran akhir harus manual di jendela scrcpy."
                )
    return labels


def detect_challenge_text(boxes: Sequence[OcrTextBox]) -> Optional[str]:
    for box in boxes:
        norm = normalize_ocr_text(box.text)
        for keyword in CHALLENGE_KEYWORDS:
            if keyword in norm:
                return box.text
    return None


def classify_shopee_screen(boxes: Sequence[OcrTextBox]) -> str:
    """
    Classifies the current Shopee screen stage strictly from visible screen text.
    Priority order enforces safety boundaries first:
      1) CAPTCHA_OR_QUEUE (immediate Safe Stop)
      2) CHECKOUT_REVIEW  (manual user confirmation & payment boundary)
      3) PRODUCT_PAGE     (ready for OCR-located Buy/Variant step)
      4) FLASH_SALE_LIST  (Flash Sale catalog list)
      5) UNKNOWN
    """
    if detect_challenge_text(boxes) is not None:
        return "CAPTCHA_OR_QUEUE"

    joined = " | ".join(normalize_ocr_text(b.text) for b in boxes)

    if any(marker in joined for marker in CHECKOUT_REVIEW_MARKERS):
        return "CHECKOUT_REVIEW"
    if any(marker in joined for marker in PRODUCT_PAGE_MARKERS):
        return "PRODUCT_PAGE"
    if any(marker in joined for marker in FLASH_SALE_LIST_MARKERS):
        return "FLASH_SALE_LIST"
    return "UNKNOWN"


def parse_uiautomator_xml(xml_text: str) -> list[OcrTextBox]:
    """
    Parses Android `uiautomator dump` XML into OcrTextBox records.
    Works across every Python version (3.11-3.14+) with zero native ML dependencies
    and adapts automatically to scroll position.
    """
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
        bounds_raw = node.attrib.get("bounds") or ""
        m = BOUNDS_RE.search(bounds_raw)
        if not m:
            continue
        left, top, right, bottom = (int(m.group(1)), int(m.group(2)), int(m.group(3)), int(m.group(4)))
        if right <= left or bottom <= top:
            continue
        boxes.append(
            OcrTextBox(
                text=label,
                confidence=1.0,
                left=left,
                top=top,
                right=right,
                bottom=bottom,
            )
        )
    return boxes


def group_tesseract_words(data: dict[str, list[Any]]) -> list[OcrTextBox]:
    """
    Groups pytesseract.image_to_data word boxes by (block_num, par_num, line_num)
    so multi-word buttons like 'Beli Dengan Voucher' form a single accurate bounding box.
    """
    texts = data.get("text") or []
    confs = data.get("conf") or []
    lefts = data.get("left") or []
    tops = data.get("top") or []
    widths = data.get("width") or []
    heights = data.get("height") or []
    blocks = data.get("block_num") or []
    pars = data.get("par_num") or []
    lines = data.get("line_num") or []

    grouped: dict[tuple[int, int, int], list[tuple[str, float, int, int, int, int]]] = {}
    count = len(texts)
    for i in range(count):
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
        left = int(lefts[i])
        top = int(tops[i])
        right = left + max(1, int(widths[i]))
        bottom = top + max(1, int(heights[i]))
        key = (
            int(blocks[i]) if i < len(blocks) else 0,
            int(pars[i]) if i < len(pars) else 0,
            int(lines[i]) if i < len(lines) else i,
        )
        grouped.setdefault(key, []).append((word, conf, left, top, right, bottom))

    boxes: list[OcrTextBox] = []
    for items in grouped.values():
        phrase = " ".join(w[0] for w in items)
        avg_conf = sum(w[1] for w in items) / len(items)
        boxes.append(
            OcrTextBox(
                text=phrase,
                confidence=round(avg_conf, 3),
                left=min(w[2] for w in items),
                top=min(w[3] for w in items),
                right=max(w[4] for w in items),
                bottom=max(w[5] for w in items),
            )
        )
    return boxes


def match_target_box(
    boxes: Sequence[OcrTextBox],
    target_labels: Sequence[str],
    min_confidence: float = 0.45,
) -> OcrMatchResult:
    screen_stage = classify_shopee_screen(boxes)
    challenge = detect_challenge_text(boxes)
    if challenge is not None:
        return OcrMatchResult(
            found=False,
            matched_box=None,
            challenge_detected=True,
            challenge_text=challenge,
            screen_stage="CAPTCHA_OR_QUEUE",
            checkout_boundary_reached=False,
            all_boxes_count=len(boxes),
            message=(
                f"Terdeteksi tantangan/verifikasi ('{challenge}'). "
                "Otomasi dihentikan aman (tanpa bypass CAPTCHA) - geser/selesaikan manual di jendela scrcpy."
            ),
        )

    if screen_stage == "CHECKOUT_REVIEW":
        return OcrMatchResult(
            found=False,
            matched_box=None,
            challenge_detected=False,
            challenge_text=None,
            screen_stage="CHECKOUT_REVIEW",
            checkout_boundary_reached=True,
            all_boxes_count=len(boxes),
            message=(
                "Layar Tinjauan Checkout / Pembayaran terdeteksi. "
                "Asisten berhenti di batas konfirmasi manual - silakan periksa opsi pembayaran dan klik Buat Pesanan langsung di scrcpy."
            ),
        )

    normalized_targets = [normalize_ocr_text(lbl) for lbl in target_labels if lbl.strip()]
    if not normalized_targets:
        return OcrMatchResult(
            found=False,
            matched_box=None,
            challenge_detected=False,
            challenge_text=None,
            screen_stage=screen_stage,
            checkout_boundary_reached=False,
            all_boxes_count=len(boxes),
            message="Tidak ada teks target OCR yang diberikan.",
        )

    best_box: Optional[OcrTextBox] = None
    best_score: tuple[int, int, float, int] = (-1, -1, -1.0, -1)

    for box in boxes:
        if box.confidence < min_confidence:
            continue
        norm_text = normalize_ocr_text(box.text)
        if not norm_text:
            continue

        # Never allow matching a forbidden payment confirmation button
        if any(forb in norm_text for forb in FORBIDDEN_PAYMENT_KEYWORDS):
            continue

        for priority_idx, target in enumerate(normalized_targets):
            if target == norm_text:
                match_tier = 3  # Exact match
            elif target in norm_text:
                match_tier = 2  # Target phrase inside OCR box
            elif len(norm_text) >= 4 and norm_text in target:
                match_tier = 1  # OCR box is part of multi-line button label
            else:
                continue

            # Prefer: higher match tier, earlier target in user list, higher confidence, lower Y (action bar)
            score = (match_tier, -priority_idx, box.confidence, box.center_y)
            if score > best_score:
                best_score = score
                best_box = box

    if best_box is None:
        return OcrMatchResult(
            found=False,
            matched_box=None,
            challenge_detected=False,
            challenge_text=None,
            screen_stage=screen_stage,
            checkout_boundary_reached=False,
            all_boxes_count=len(boxes),
            message=(
                f"Layar [{screen_stage}]: teks target ({', '.join(target_labels)}) belum terlihat "
                f"({len(boxes)} teks terbaca)."
            ),
        )

    return OcrMatchResult(
        found=True,
        matched_box=best_box,
        challenge_detected=False,
        challenge_text=None,
        screen_stage=screen_stage,
        checkout_boundary_reached=False,
        all_boxes_count=len(boxes),
        message=(
            f"Layar [{screen_stage}]: teks '{best_box.text}' ditemukan (skor={best_box.confidence:.2f}) "
            f"pada posisi dinamis ({best_box.center_x}, {best_box.center_y})."
        ),
    )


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
    """
    Hybrid Python 3.11-3.14+ text scanner for Android screens:
      1) Fast Android UI text-tree dump via `adb exec-out uiautomator dump /dev/tty`
      2) Visual OCR via Tesseract (`pytesseract` + `Pillow`) on `adb exec-out screencap -p`
    Combines both so button text is located dynamically regardless of scroll position
    without fragile fixed coordinates or Python-version-locked ONNX wheels.
    """

    def __init__(self, adb_path: str = "adb") -> None:
        self.adb_path = adb_path

    def _resolve_adb(self) -> str:
        resolved = shutil.which(self.adb_path)
        if not resolved:
            raise FileNotFoundError(
                "adb.exe tidak ditemukan di PATH. Jalankan install-windows.bat terlebih dahulu."
            )
        return resolved

    def capture_ui_tree_boxes(self, device_serial: str) -> list[OcrTextBox]:
        adb_exe = self._resolve_adb()
        proc = subprocess.run(
            [adb_exe, "-s", device_serial, "exec-out", "uiautomator", "dump", "/dev/tty"],
            capture_output=True,
            timeout=5,
            check=False,
        )
        if proc.returncode != 0 or not proc.stdout:
            return []
        xml_text = proc.stdout.decode("utf-8", errors="replace")
        return parse_uiautomator_xml(xml_text)

    def capture_screen_png(self, device_serial: str) -> bytes:
        adb_exe = self._resolve_adb()
        proc = subprocess.run(
            [adb_exe, "-s", device_serial, "exec-out", "screencap", "-p"],
            capture_output=True,
            timeout=6,
            check=False,
        )
        if proc.returncode != 0 or not proc.stdout.startswith(b"\x89PNG"):
            err = proc.stderr.decode("utf-8", errors="replace").strip()
            raise RuntimeError(f"Gagal mengambil tangkapan layar ADB: {err or 'output bukan PNG'}")
        return proc.stdout

    def extract_tesseract_boxes(self, png_bytes: bytes) -> list[OcrTextBox]:
        try:
            import pytesseract  # type: ignore
            from PIL import Image  # type: ignore
        except ImportError as exc:
            raise OcrNotAvailableError(
                "pytesseract / Pillow belum terpasang. Jalankan install-windows.bat."
            ) from exc

        tess_exe = find_tesseract_executable()
        if not tess_exe:
            raise OcrNotAvailableError(
                "tesseract.exe belum ditemukan. Jalankan install-windows.bat atau pasang UB-Mannheim.TesseractOCR."
            )
        pytesseract.pytesseract.tesseract_cmd = tess_exe

        image = Image.open(io.BytesIO(png_bytes)).convert("RGB")
        data = pytesseract.image_to_data(image, output_type=pytesseract.Output.DICT)
        return group_tesseract_words(data)

    def scan_device_for_text(
        self,
        device_serial: str,
        target_labels: Iterable[str],
    ) -> OcrMatchResult:
        labels = [lbl.strip() for lbl in target_labels if lbl.strip()]
        combined_boxes: list[OcrTextBox] = []

        # 1) Fast exact Android UI text hierarchy (works immediately on all Python versions)
        ui_boxes = self.capture_ui_tree_boxes(device_serial)
        combined_boxes.extend(ui_boxes)

        # If UI tree already found a challenge, checkout boundary, or exact target, return fast
        if combined_boxes:
            quick_result = match_target_box(combined_boxes, labels)
            if (
                quick_result.challenge_detected
                or quick_result.checkout_boundary_reached
                or quick_result.found
            ):
                return quick_result

        # 2) Visual OCR fallback via Tesseract OCR (handles images, WebViews, custom canvases)
        ocr_error: Optional[Exception] = None
        try:
            png_bytes = self.capture_screen_png(device_serial)
            ocr_boxes = self.extract_tesseract_boxes(png_bytes)
            combined_boxes.extend(ocr_boxes)
        except Exception as exc:
            ocr_error = exc

        if not combined_boxes and ocr_error is not None:
            raise ocr_error

        return match_target_box(combined_boxes, labels)
