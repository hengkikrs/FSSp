from __future__ import annotations

import json
import os
import secrets
import socket
import subprocess
import sys
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Optional


ALLOWLISTED_ACTIONS = frozenset({
    "check_device",
    "get_device_info",
    "validate_session",
    "open_shopee_url",
    "dispatch_user_approved_action",
    "press_back",
})


class RustIpcClient:
    """Line-based JSON client for rust-executor.

    Keeps one TCP connection open (no connect cost per tap) and reads the
    response up to the newline, so large responses are never truncated.
    Reconnects once automatically if the connection was dropped."""

    def __init__(
        self,
        host: str = "127.0.0.1",
        port: int = 47891,
        timeout_s: float = 6.0,
        token: Optional[str] = None,
    ) -> None:
        self.host = host
        self.port = port
        self.timeout_s = timeout_s
        self.token = token
        self._sock: Optional[socket.socket] = None
        self._reader: Any = None
        self._lock = threading.Lock()

    def _connect(self) -> None:
        sock = socket.create_connection((self.host, self.port), timeout=self.timeout_s)
        sock.settimeout(self.timeout_s)
        sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        self._sock = sock
        self._reader = sock.makefile("rb")

    def close(self) -> None:
        with self._lock:
            self._close_locked()

    def _close_locked(self) -> None:
        try:
            if self._reader is not None:
                self._reader.close()
            if self._sock is not None:
                self._sock.close()
        except OSError:
            pass
        self._sock = None
        self._reader = None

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

        payload: dict[str, Any] = {
            "protocol_version": 1,
            "request_id": f"req-{uuid.uuid4().hex[:8]}",
            "session_id": session_id,
            "action": action,
            "device_serial": device_serial,
            "user_triggered": user_triggered,
        }
        if self.token:
            payload["auth_token"] = self.token
        if shopee_url:
            payload["shopee_url"] = shopee_url
        if tap_x is not None and tap_y is not None:
            payload["tap_x"] = int(tap_x)
            payload["tap_y"] = int(tap_y)
        data = (json.dumps(payload) + "\n").encode("utf-8")

        with self._lock:
            t0 = time.monotonic()
            for attempt in (0, 1):
                try:
                    if self._sock is None:
                        self._connect()
                    assert self._sock is not None
                    self._sock.sendall(data)
                    raw = self._reader.readline()
                    if not raw:
                        raise ConnectionError("rust-executor menutup koneksi")
                    break
                except (OSError, ConnectionError):
                    self._close_locked()
                    if attempt == 1:
                        raise
            elapsed_ms = round((time.monotonic() - t0) * 1000, 2)

        response: dict[str, Any] = json.loads(raw.decode("utf-8"))
        response["ipc_roundtrip_ms"] = elapsed_ms
        return response


def find_executor_binary(base_dir: Path) -> Optional[Path]:
    name = "rust-executor.exe" if os.name == "nt" else "rust-executor"
    for profile in ("release", "debug"):
        candidate = base_dir / "rust-executor" / "target" / profile / name
        if candidate.is_file():
            return candidate
    return None


def _free_local_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


class RustExecutorProcess:
    """Starts rust-executor as a child process on a free localhost port with a
    random auth token, so only this GUI can send it taps."""

    def __init__(self, binary: Path, adb_path: str = "adb") -> None:
        self.binary = binary
        self.adb_path = adb_path
        self.port = _free_local_port()
        self.token = secrets.token_hex(16)
        self._proc: Optional[subprocess.Popen[bytes]] = None

    def start(self, wait_s: float = 5.0) -> None:
        env = os.environ.copy()
        env["SFA_IPC_ADDR"] = f"127.0.0.1:{self.port}"
        env["SFA_ADB_PATH"] = self.adb_path
        env["SFA_IPC_TOKEN"] = self.token
        flags = 0
        if sys.platform == "win32":
            flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        self._proc = subprocess.Popen(
            [str(self.binary)],
            env=env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=flags,
        )
        deadline = time.monotonic() + wait_s
        while time.monotonic() < deadline:
            if self._proc.poll() is not None:
                raise RuntimeError(f"rust-executor berhenti (exit {self._proc.returncode}).")
            try:
                with socket.create_connection(("127.0.0.1", self.port), timeout=0.2):
                    return
            except OSError:
                time.sleep(0.05)
        raise RuntimeError("rust-executor tidak merespons.")

    def client(self) -> RustIpcClient:
        return RustIpcClient(port=self.port, token=self.token)

    def stop(self) -> None:
        if self._proc is not None and self._proc.poll() is None:
            self._proc.terminate()
            try:
                self._proc.wait(timeout=3)
            except subprocess.TimeoutExpired:
                self._proc.kill()
        self._proc = None
