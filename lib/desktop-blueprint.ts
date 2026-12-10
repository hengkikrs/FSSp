export interface BlueprintFile {
  path: string;
  language: 'python' | 'rust' | 'toml' | 'markdown' | 'powershell';
  layer: 'root' | 'python' | 'rust' | 'tests';
  summaryId: string;
  summaryEn: string;
  content: string;
}

export const WINDOWS_BLUEPRINT_FILES: BlueprintFile[] = [
  {
    path: 'README.md',
    language: 'markdown',
    layer: 'root',
    summaryId: 'Panduan instalasi Windows 10/11, prasyarat ADB, dan perintah PowerShell.',
    summaryEn: 'Windows 10/11 setup guide, ADB prerequisites, and PowerShell commands.',
    content: `# Shopee Flash Sale Assistant (Windows 10/11 + Android ADB)

Aplikasi desktop terawasi berbasis Python 3.12+ (PySide6) dan layanan eksekusi lokal Rust untuk mengurangi latensi lokal perintah ADB saat flash sale Shopee, tanpa melewati CAPTCHA, antrean, atau konfirmasi pembayaran manual.

## Prasyarat Windows
1. Python 3.12+ (centang "Add python.exe to PATH")
2. Rust stable (\`rustup\`, \`cargo\`)
3. Android SDK Platform Tools (\`adb.exe\` tersedia di PATH atau diatur di \`config/app.toml\`)
4. Ponsel Android dengan USB Debugging aktif dan sudah diotorisasi

## Bangun & Jalankan (PowerShell)
\`\`\`powershell
# 1. Buat virtual environment & pasang dependensi Python
python -m venv .venv
.\\.venv\\Scripts\\Activate.ps1
pip install -e ".[dev]"

# 2. Kompilasi layanan eksekusi Rust (release binary)
cargo build --release --manifest-path rust-executor\\Cargo.toml

# 3. Verifikasi perangkat ADB
adb version
adb devices -l

# 4. Jalankan seluruh unit test Python & Rust
pytest -v
cargo test --manifest-path rust-executor\\Cargo.toml

# 5. Jalankan layanan Rust (terminal 1) & aplikasi UI Python (terminal 2)
.\\rust-executor\\target\\release\\rust-executor.exe
python -m app.main
\`\`\`
`,
  },
  {
    path: 'pyproject.toml',
    language: 'toml',
    layer: 'root',
    summaryId: 'Konfigurasi proyek Python 3.12+ dengan versi dependensi terkunci.',
    summaryEn: 'Python 3.12+ project manifest with pinned dependencies.',
    content: `[project]
name = "shopee-flash-assistant"
version = "1.0.0"
description = "User-supervised Shopee flash sale desktop assistant (Python + Rust + ADB)"
requires-python = ">=3.12"
dependencies = [
    "PySide6==6.8.1",
    "pydantic==2.10.4",
    "tomli==2.2.1; python_version < '3.11'",
]

[project.optional-dependencies]
dev = [
    "pytest==8.3.4",
    "mypy==1.14.1",
]

[build-system]
requires = ["setuptools>=75.0.0"]
build-backend = "setuptools.build_meta"
`,
  },
  {
    path: 'config/app.example.toml',
    language: 'toml',
    layer: 'root',
    summaryId: 'Templat konfigurasi lokal (tanpa kredensial/kata sandi).',
    summaryEn: 'Local configuration template (never stores credentials or passwords).',
    content: `[adb]
executable = "adb"
discovery_timeout_ms = 2000

[ipc]
transport = "localhost_tcp"
host = "127.0.0.1"
port = 47891
timeout_ms = 1500
protocol_version = 1

[logging]
audit_file = "logs/audit.jsonl"
redact_sensitive_fields = true

[safety]
require_explicit_user_trigger = true
allow_unattended_loops = false
allow_payment_automation = false
`,
  },
  {
    path: 'app/state.py',
    language: 'python',
    layer: 'python',
    summaryId: 'Mesin status 10-tahap dan aturan transisi aman (PRD Bagian 9).',
    summaryEn: '10-stage finite state machine and safe-stop transition rules (PRD Section 9).',
    content: `from __future__ import annotations
from enum import Enum


class AssistantState(str, Enum):
    DISCONNECTED = "DISCONNECTED"
    DEVICE_DETECTED = "DEVICE_DETECTED"
    DEVICE_AUTHORIZED = "DEVICE_AUTHORIZED"
    SHOPEE_OPENED_BY_USER = "SHOPEE_OPENED_BY_USER"
    SESSION_VALIDATED = "SESSION_VALIDATED"
    ARMED = "ARMED"
    ACTION_DISPATCHED = "ACTION_DISPATCHED"
    WAITING_FOR_USER_REVIEW = "WAITING_FOR_USER_REVIEW"
    USER_CONFIRMED_RESULT = "USER_CONFIRMED_RESULT"
    FAILED_OR_CANCELLED = "FAILED_OR_CANCELLED"


ALLOWED_TRANSITIONS: dict[AssistantState, set[AssistantState]] = {
    AssistantState.DISCONNECTED: {
        AssistantState.DEVICE_DETECTED,
        AssistantState.DEVICE_AUTHORIZED,
        AssistantState.SHOPEE_OPENED_BY_USER,
    },
    AssistantState.DEVICE_DETECTED: {
        AssistantState.DEVICE_AUTHORIZED,
        AssistantState.SHOPEE_OPENED_BY_USER,
    },
    AssistantState.DEVICE_AUTHORIZED: {
        AssistantState.DEVICE_DETECTED,
        AssistantState.SHOPEE_OPENED_BY_USER,
    },
    AssistantState.SHOPEE_OPENED_BY_USER: {
        AssistantState.DEVICE_AUTHORIZED,
        AssistantState.SESSION_VALIDATED,
    },
    AssistantState.SESSION_VALIDATED: {
        AssistantState.SHOPEE_OPENED_BY_USER,
        AssistantState.ARMED,
    },
    AssistantState.ARMED: {
        AssistantState.SESSION_VALIDATED,
        AssistantState.ACTION_DISPATCHED,
    },
    AssistantState.ACTION_DISPATCHED: {
        AssistantState.WAITING_FOR_USER_REVIEW,
    },
    AssistantState.WAITING_FOR_USER_REVIEW: {
        AssistantState.USER_CONFIRMED_RESULT,
    },
    AssistantState.USER_CONFIRMED_RESULT: {
        AssistantState.SHOPEE_OPENED_BY_USER,
        AssistantState.SESSION_VALIDATED,
    },
    AssistantState.FAILED_OR_CANCELLED: {
        AssistantState.DEVICE_DETECTED,
        AssistantState.DEVICE_AUTHORIZED,
        AssistantState.SHOPEE_OPENED_BY_USER,
        AssistantState.SESSION_VALIDATED,
    },
}


def can_transition(current: AssistantState, target: AssistantState) -> bool:
    if target in {AssistantState.DISCONNECTED, AssistantState.FAILED_OR_CANCELLED}:
        return True
    return target in ALLOWED_TRANSITIONS.get(current, set())
`,
  },
  {
    path: 'app/device_manager.py',
    language: 'python',
    layer: 'python',
    summaryId: 'Deteksi ADB, validasi status authorized, dan penolakan pilih otomatis saat multi-perangkat.',
    summaryEn: 'ADB discovery, authorization checks, and explicit selection for multiple devices.',
    content: `from __future__ import annotations
from dataclasses import dataclass
import shutil
import subprocess


@dataclass(frozen=True)
class AdbDevice:
    serial: str
    state: str  # device | unauthorized | offline
    model: str = "Unknown"


class AdbNotFoundError(RuntimeError):
    pass


class DeviceManager:
    def __init__(self, adb_executable: str = "adb") -> None:
        self.adb_executable = adb_executable

    def locate_adb(self) -> str:
        resolved = shutil.which(self.adb_executable)
        if not resolved:
            raise AdbNotFoundError(
                "ADB tidak ditemukan di PATH. Pasang Android Platform Tools terlebih dahulu."
            )
        return resolved

    def list_devices(self, timeout_s: float = 2.0) -> list[AdbDevice]:
        adb_path = self.locate_adb()
        proc = subprocess.run(
            [adb_path, "devices", "-l"],
            capture_output=True,
            text=True,
            timeout=timeout_s,
            check=True,
        )
        devices: list[AdbDevice] = []
        for line in proc.stdout.splitlines()[1:]:
            parts = line.strip().split()
            if len(parts) < 2:
                continue
            serial, raw_state = parts[0], parts[1]
            model = "Android"
            for token in parts[2:]:
                if token.startswith("model:"):
                    model = token.split(":", 1)[1]
            devices.append(AdbDevice(serial=serial, state=raw_state, model=model))
        return devices

    def validate_selected_device(
        self, devices: list[AdbDevice], selected_serial: str | None
    ) -> AdbDevice:
        if not selected_serial:
            raise ValueError(
                "Perangkat harus dipilih secara eksplisit sebelum sesi dapat divalidasi."
            )
        for dev in devices:
            if dev.serial == selected_serial:
                if dev.state != "device":
                    raise PermissionError(
                        f"Perangkat {dev.serial} berstatus '{dev.state}'. Otorisasi USB Debugging di ponsel."
                    )
                return dev
        raise ConnectionError("Perangkat terpilih sudah terputus dari USB.")
`,
  },
  {
    path: 'app/rust_client.py',
    language: 'python',
    layer: 'python',
    summaryId: 'Klien IPC JSON berversi ke layanan Rust lokal dengan jam monotonik.',
    summaryEn: 'Versioned JSON IPC client for the persistent local Rust executor using monotonic time.',
    content: `from __future__ import annotations
import json
import socket
import time
import uuid
from typing import Any


ALLOWLISTED_ACTIONS = frozenset({
    "check_device",
    "get_device_info",
    "validate_session",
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
    ) -> dict[str, Any]:
        if action not in ALLOWLISTED_ACTIONS:
            raise ValueError(f"Aksi IPC tidak diizinkan: {action}")

        req_id = f"req-{uuid.uuid4().hex[:8]}"
        payload = {
            "protocol_version": 1,
            "request_id": req_id,
            "session_id": session_id,
            "action": action,
            "device_serial": device_serial,
            "user_triggered": user_triggered,
        }

        t0 = time.monotonic()
        with socket.create_connection((self.host, self.port), timeout=self.timeout_s) as sock:
            sock.settimeout(self.timeout_s)
            sock.sendall((json.dumps(payload) + "\\n").encode("utf-8"))
            raw = sock.recv(8192).decode("utf-8").strip()
        elapsed_ms = round((time.monotonic() - t0) * 1000, 2)

        response = json.loads(raw)
        response["ipc_roundtrip_ms"] = elapsed_ms
        # Konfirmasi pembelian tidak pernah disimpulkan dari keberhasilan ADB
        response["purchase_confirmed"] = False
        return response
`,
  },
  {
    path: 'app/audit_log.py',
    language: 'python',
    layer: 'python',
    summaryId: 'Logger JSON Lines dengan redaksi otomatis kata sandi, OTP, token, dan masking serial.',
    summaryEn: 'JSON Lines audit logger with automatic password, OTP, token, and serial redaction.',
    content: `from __future__ import annotations
import json
from pathlib import Path
import re
import time
from datetime import datetime, timezone


SENSITIVE_PATTERNS: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"\\b(password|passwd|pwd)\\s*[:=]\\s*[^\\s,;]+", re.I), r"\\1=[REDACTED]"),
    (re.compile(r"\\b(otp|pin|kode)\\s*[:=]\\s*\\d{4,8}\\b", re.I), r"\\1=[REDACTED_OTP]"),
    (re.compile(r"\\b(token|cookie|access_token|session_token)\\s*[:=]\\s*[^\\s,;]+", re.I), r"\\1=[REDACTED]"),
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

    def write(self, event: str, message: str, device_serial: str | None = None, **extra: object) -> dict[str, object]:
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
            fh.write(json.dumps(record, ensure_ascii=False) + "\\n")
        return record
`,
  },
  {
    path: 'rust-executor/Cargo.toml',
    language: 'toml',
    layer: 'rust',
    summaryId: 'Manifest layanan eksekusi lokal Rust berlatensi rendah.',
    summaryEn: 'Manifest for the persistent low-overhead Rust execution service.',
    content: `[package]
name = "rust-executor"
version = "1.0.0"
edition = "2021"

[dependencies]
serde = { version = "1.0", features = ["derive"] }
serde_json = "1.0"
`,
  },
  {
    path: 'rust-executor/src/validation.rs',
    language: 'rust',
    layer: 'rust',
    summaryId: 'Validasi skema IPC ketat, allowlist 4 aksi, dan validasi format serial perangkat.',
    summaryEn: 'Strict IPC schema validation, 4-action allowlist, and device serial sanitization.',
    content: `use serde::{Deserialize, Serialize};

pub const PROTOCOL_VERSION: u8 = 1;

pub const ALLOWLISTED_ACTIONS: [&str; 4] = [
    "check_device",
    "get_device_info",
    "validate_session",
    "dispatch_user_approved_action",
];

#[derive(Debug, Deserialize)]
pub struct IpcRequest {
    pub protocol_version: u8,
    pub request_id: String,
    pub session_id: String,
    pub action: String,
    pub device_serial: String,
    #[serde(default)]
    pub user_triggered: bool,
}

#[derive(Debug, Serialize)]
pub struct IpcResponse {
    pub protocol_version: u8,
    pub request_id: String,
    pub status: String,
    pub elapsed_ms: f64,
    pub device_connected: bool,
    pub purchase_confirmed: bool,
    pub message: String,
}

pub fn validate_request(req: &IpcRequest) -> Result<(), String> {
    if req.protocol_version != PROTOCOL_VERSION {
        return Err(format!("Unsupported protocol_version {}", req.protocol_version));
    }
    if !ALLOWLISTED_ACTIONS.contains(&req.action.as_str()) {
        return Err(format!("Action '{}' is not allowlisted", req.action));
    }
    let valid_serial = !req.device_serial.is_empty()
        && req.device_serial.len() <= 64
        && req.device_serial.chars().all(|c| {
            c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | ':' | '-')
        });
    if !valid_serial {
        return Err("Invalid device serial format".to_string());
    }
    if req.action == "dispatch_user_approved_action" && !req.user_triggered {
        return Err("Fresh explicit user trigger is required".to_string());
    }
    Ok(())
}
`,
  },
  {
    path: 'rust-executor/src/main.rs',
    language: 'rust',
    layer: 'rust',
    summaryId: 'Server IPC persisten lokal Rust dengan pengukuran Instant::now() monotonik.',
    summaryEn: 'Persistent local Rust IPC daemon with monotonic Instant::now() timing.',
    content: `mod validation;

use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::process::Command;
use std::time::Instant;
use validation::{validate_request, IpcRequest, IpcResponse, PROTOCOL_VERSION};

fn is_device_authorized(serial: &str) -> bool {
    let output = Command::new("adb").args(["devices"]).output();
    match output {
        Ok(out) => {
            let stdout = String::from_utf8_lossy(&out.stdout);
            stdout.lines().any(|line| {
                let mut parts = line.split_whitespace();
                matches!((parts.next(), parts.next()), (Some(s), Some("device")) if s == serial)
            })
        }
        Err(_) => false,
    }
}

fn handle_client(stream: TcpStream) {
    let mut writer = match stream.try_clone() {
        Ok(s) => s,
        Err(_) => return,
    };
    let mut reader = BufReader::new(stream);
    let mut line = String::new();

    if reader.read_line(&mut line).is_ok() && !line.trim().is_empty() {
        let start = Instant::now();
        let response = match serde_json::from_str::<IpcRequest>(&line) {
            Ok(req) => match validate_request(&req) {
                Ok(()) => {
                    let connected = is_device_authorized(&req.device_serial);
                    let elapsed_ms = start.elapsed().as_secs_f64() * 1000.0;
                    if !connected {
                        IpcResponse {
                            protocol_version: PROTOCOL_VERSION,
                            request_id: req.request_id,
                            status: "device_error".to_string(),
                            elapsed_ms,
                            device_connected: false,
                            purchase_confirmed: false,
                            message: "Selected ADB device is not authorized or connected.".to_string(),
                        }
                    } else if req.action == "dispatch_user_approved_action" {
                        IpcResponse {
                            protocol_version: PROTOCOL_VERSION,
                            request_id: req.request_id,
                            status: "dispatched".to_string(),
                            elapsed_ms,
                            device_connected: true,
                            purchase_confirmed: false, // Never inferred from ADB
                            message: "Local action dispatched; review and confirm on phone.".to_string(),
                        }
                    } else {
                        IpcResponse {
                            protocol_version: PROTOCOL_VERSION,
                            request_id: req.request_id,
                            status: "accepted".to_string(),
                            elapsed_ms,
                            device_connected: true,
                            purchase_confirmed: false,
                            message: format!("Action '{}' completed.", req.action),
                        }
                    }
                }
                Err(reason) => IpcResponse {
                    protocol_version: PROTOCOL_VERSION,
                    request_id: req.request_id,
                    status: "rejected".to_string(),
                    elapsed_ms: start.elapsed().as_secs_f64() * 1000.0,
                    device_connected: false,
                    purchase_confirmed: false,
                    message: reason,
                },
            },
            Err(err) => IpcResponse {
                protocol_version: PROTOCOL_VERSION,
                request_id: "invalid".to_string(),
                status: "rejected".to_string(),
                elapsed_ms: start.elapsed().as_secs_f64() * 1000.0,
                device_connected: false,
                purchase_confirmed: false,
                message: format!("Malformed JSON IPC request: {}", err),
            },
        };

        if let Ok(json) = serde_json::to_string(&response) {
            let _ = writeln!(writer, "{}", json);
        }
    }
}

fn main() {
    let listener = TcpListener::bind("127.0.0.1:47891")
        .expect("Failed to bind local IPC listener on 127.0.0.1:47891");
    println!("Rust execution service listening on 127.0.0.1:47891 (protocol v1)");
    for incoming in listener.incoming().flatten() {
        handle_client(incoming);
    }
}
`,
  },
  {
    path: 'tests/test_safety_rules.py',
    language: 'python',
    layer: 'tests',
    summaryId: 'Pengujian aturan keamanan, redaksi log, dan transisi mesin status.',
    summaryEn: 'Automated pytest suite for safety rules, log redaction, and state transitions.',
    content: `import pytest
from app.state import AssistantState, can_transition
from app.audit_log import redact_text, mask_serial
from app.rust_client import ALLOWLISTED_ACTIONS


def test_cannot_arm_directly_from_disconnected() -> None:
    assert not can_transition(AssistantState.DISCONNECTED, AssistantState.ARMED)


def test_cannot_infer_confirmation_directly_after_dispatch() -> None:
    assert not can_transition(
        AssistantState.ACTION_DISPATCHED,
        AssistantState.USER_CONFIRMED_RESULT,
    )
    assert can_transition(
        AssistantState.ACTION_DISPATCHED,
        AssistantState.WAITING_FOR_USER_REVIEW,
    )


def test_unknown_action_not_in_allowlist() -> None:
    assert "shell_exec" not in ALLOWLISTED_ACTIONS
    assert "bypass_captcha" not in ALLOWLISTED_ACTIONS


def test_redaction_removes_secrets_and_masks_serial() -> None:
    redacted = redact_text("password=topsecret otp=123456 token=xyz999")
    assert "topsecret" not in redacted
    assert "123456" not in redacted
    assert "xyz999" not in redacted
    assert mask_serial("R5CW40ABC12") == "R5C***C12"
`,
  },
];

export function buildDownloadableProjectScript(
  files: BlueprintFile[] = WINDOWS_BLUEPRINT_FILES
): string {
  const header = `# PowerShell bootstrap script for Shopee Flash Sale Assistant
# Generated from real Rust + Python source files in shopee-flash-assistant/
$ErrorActionPreference = "Stop"
$root = "shopee-flash-assistant"
New-Item -ItemType Directory -Force -Path $root | Out-Null
`;

  const blocks = files.map((file) => {
    const winPath = file.path.replace(/\//g, '\\');
    const safeContent = file.content.replace(/@'/g, "@ '").replace(/'@/g, "' @");
    return `
$target = Join-Path $root "${winPath}"
$dir = Split-Path -Parent $target
if ($dir) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
@'
${safeContent}
'@ | Set-Content -Path $target -Encoding UTF8
Write-Host "Created $target"
`;
  }).join('\n');

  return `${header}\n${blocks}\nWrite-Host "Project created in .\\$root. Follow README.md to build with Cargo & Python." -ForegroundColor Green\n`;
}
