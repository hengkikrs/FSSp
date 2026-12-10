from __future__ import annotations
from dataclasses import dataclass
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
    session_name: str
    product_note: str
    shopee_url: str = ""
    device_serial: Optional[str] = None
    expected_app: str = "Shopee"
    armed: bool = False
    requires_user_confirmation: bool = True

    def validate_metadata(self) -> list[str]:
        issues: list[str] = []
        if not self.session_name.strip():
            issues.append("Nama sesi wajib diisi.")
        if not self.product_note.strip():
            issues.append("Catatan produk wajib diisi.")
        if self.shopee_url.strip():
            try:
                validate_shopee_url(self.shopee_url)
            except ValueError as exc:
                issues.append(str(exc))
        if not self.device_serial:
            issues.append("Perangkat Android harus dipilih secara eksplisit.")
        if self.expected_app != "Shopee":
            issues.append("Aplikasi target harus Shopee.")
        if not self.requires_user_confirmation:
            issues.append("Konfirmasi pengguna manual tidak boleh dinonaktifkan.")
        return issues
