from __future__ import annotations
from dataclasses import dataclass
from datetime import datetime
from typing import Optional
from urllib.parse import urlparse


ALLOWED_SHOPEE_HOSTS = frozenset({
    "shopee.co.id",
    "www.shopee.co.id",
    "s.shopee.co.id",
    "shp.ee",
    "shopee.com",
    "www.shopee.com",
    "shopee.sg",
    "shopee.com.my",
    "shopee.ph",
    "shopee.vn",
})

DISALLOWED_URL_CHARS = set(" \t\r\n'\"`;|$<>\\")


def validate_shopee_url(url: str) -> str:
    cleaned = url.strip()
    if not cleaned or len(cleaned) > 512:
        raise ValueError("URL produk Shopee harus diisi (maks 512 karakter).")
    if any(ch in DISALLOWED_URL_CHARS for ch in cleaned):
        raise ValueError("URL mengandung karakter tidak diizinkan.")
    parsed = urlparse(cleaned)
    if parsed.scheme != "https":
        raise ValueError("Hanya tautan https:// Shopee yang diizinkan.")
    host = (parsed.hostname or "").lower()
    if host not in ALLOWED_SHOPEE_HOSTS:
        raise ValueError(f"Domain '{host}' bukan domain resmi Shopee yang diizinkan.")
    return cleaned


@dataclass
class SaleSession:
    session_id: str
    shopee_url: str = ""
    device_serial: Optional[str] = None

    def validate_for_auto_buy(self) -> list[str]:
        issues: list[str] = []
        if not self.shopee_url.strip():
            issues.append("Tautan produk Shopee wajib diisi untuk auto beli.")
        else:
            try:
                validate_shopee_url(self.shopee_url)
            except ValueError as exc:
                issues.append(str(exc))
        if not self.device_serial:
            issues.append("Perangkat Android harus dipilih.")
        return issues


def parse_start_time(raw: str, now: Optional[datetime] = None) -> Optional[float]:
    """Parses 'HH:MM' or 'HH:MM:SS' (local time, today) into an epoch value.
    Empty -> None (start immediately). A time already past today -> None."""
    text = raw.strip()
    if not text:
        return None
    parts = text.split(":")
    if len(parts) not in (2, 3) or not all(p.isdigit() for p in parts):
        raise ValueError("Format jam mulai harus HH:MM atau HH:MM:SS, misal 12:00:00.")
    hour, minute = int(parts[0]), int(parts[1])
    second = int(parts[2]) if len(parts) == 3 else 0
    if not (0 <= hour < 24 and 0 <= minute < 60 and 0 <= second < 60):
        raise ValueError("Jam mulai tidak valid.")
    now = now or datetime.now()
    target = now.replace(hour=hour, minute=minute, second=second, microsecond=0)
    if target <= now:
        return None
    return target.timestamp()


def parse_rupiah_input(raw: str) -> Optional[int]:
    digits = "".join(ch for ch in raw if ch.isdigit())
    value = int(digits) if digits else 0
    return value or None
