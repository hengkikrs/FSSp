from __future__ import annotations
import json
import socket
import time
import uuid
from typing import Any


ALLOWLISTED_ACTIONS = frozenset({
    "check_device",
    "get_device_info",
    "validate_session",
    "open_shopee_url",
    "dispatch_user_approved_action",
})


class RustIpcClient:
    def __init__(self, host: str = "127.0.0.1", port: int = 47891, timeout_s: float = 1.5) -> None:
        self.host = host
        self.port = port
        self.timeout_s = timeout_s

    def send(
        self,
        *,
        action: str,
        session_id: str,
        device_serial: str,
        user_triggered: bool = False,
        shopee_url: str | None = None,
        tap_x: int | None = None,
        tap_y: int | None = None,
    ) -> dict[str, Any]:
        if action not in ALLOWLISTED_ACTIONS:
            raise ValueError(f"Aksi IPC tidak diizinkan: {action}")

        req_id = f"req-{uuid.uuid4().hex[:8]}"
        payload: dict[str, Any] = {
            "protocol_version": 1,
            "request_id": req_id,
            "session_id": session_id,
            "action": action,
            "device_serial": device_serial,
            "user_triggered": user_triggered,
        }
        if shopee_url:
            payload["shopee_url"] = shopee_url
        if tap_x is not None and tap_y is not None:
            payload["tap_x"] = tap_x
            payload["tap_y"] = tap_y

        t0 = time.monotonic()
        with socket.create_connection((self.host, self.port), timeout=self.timeout_s) as sock:
            sock.settimeout(self.timeout_s)
            sock.sendall((json.dumps(payload) + "\n").encode("utf-8"))
            raw = sock.recv(8192).decode("utf-8").strip()
        elapsed_ms = round((time.monotonic() - t0) * 1000, 2)

        response: dict[str, Any] = json.loads(raw)
        response["ipc_roundtrip_ms"] = elapsed_ms
        response["purchase_confirmed"] = False
        return response
