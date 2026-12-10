from __future__ import annotations
import json
from pathlib import Path
import re
import time
from datetime import datetime, timezone


SENSITIVE_PATTERNS: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"\b(password|passwd|pwd|sandi)\s*[:=]\s*[^\s,;]+", re.I), r"\1=[REDACTED]"),
    (re.compile(r"\b(otp|pin|kode)\s*[:=]\s*\d{4,8}\b", re.I), r"\1=[REDACTED_OTP]"),
    (re.compile(r"\b(token|cookie|access_token|session_token)\s*[:=]\s*[^\s,;]+", re.I), r"\1=[REDACTED]"),
]


def redact_text(message: str) -> str:
    sanitized = message
    for pattern, repl in SENSITIVE_PATTERNS:
        sanitized = pattern.sub(repl, sanitized)
    return sanitized


def mask_serial(serial: str) -> str:
    if len(serial) <= 4:
        return "****"
    return f"{serial[:3]}***{serial[-3:]}"


class AuditLogger:
    def __init__(self, path: str = "logs/audit.jsonl") -> None:
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)

    def write(
        self,
        event: str,
        message: str,
        device_serial: str | None = None,
        **extra: object,
    ) -> dict[str, object]:
        record: dict[str, object] = {
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "monotonic_ms": round(time.monotonic() * 1000, 2),
            "event": event,
            "message": redact_text(message),
        }
        if device_serial:
            record["device_serial_masked"] = mask_serial(device_serial)
        record.update(extra)
        with self.path.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(record, ensure_ascii=False) + "\n")
        return record
