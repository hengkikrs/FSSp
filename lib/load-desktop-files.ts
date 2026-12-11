import fs from 'node:fs';
import path from 'node:path';
import {
  WINDOWS_BLUEPRINT_FILES,
  type BlueprintFile,
} from './desktop-blueprint';

const REAL_FILE_MANIFEST: Array<Omit<BlueprintFile, 'content'>> = [
  {
    path: 'README.md',
    language: 'markdown',
    layer: 'root',
    summaryId: 'Panduan instalasi Windows 10/11, kompilasi Rust (cargo), dan perintah PowerShell.',
    summaryEn: 'Windows 10/11 setup guide, Rust compilation (cargo), and PowerShell commands.',
  },
  {
    path: 'pyproject.toml',
    language: 'toml',
    layer: 'root',
    summaryId: 'Konfigurasi proyek Python (PySide6 & pytest) dengan versi terkunci.',
    summaryEn: 'Python project manifest (PySide6 & pytest) with pinned versions.',
  },
  {
    path: 'config/app.example.toml',
    language: 'toml',
    layer: 'root',
    summaryId: 'Templat konfigurasi lokal (tanpa kata sandi/OTP/kredensial).',
    summaryEn: 'Local configuration template (never stores passwords/OTPs/credentials).',
  },
  {
    path: 'rust-executor/Cargo.toml',
    language: 'toml',
    layer: 'rust',
    summaryId: 'Manifest crate Rust asli untuk layanan eksekusi lokal persisten.',
    summaryEn: 'Real Rust crate manifest for the persistent local execution service.',
  },
  {
    path: 'rust-executor/src/main.rs',
    language: 'rust',
    layer: 'rust',
    summaryId: 'Entrypoint Rust asli yang memulai server IPC lokal persisten.',
    summaryEn: 'Real Rust entrypoint launching the persistent local IPC server.',
  },
  {
    path: 'rust-executor/src/ipc.rs',
    language: 'rust',
    layer: 'rust',
    summaryId: 'Server TCP localhost IPC v1 asli dalam Rust dengan pengukuran monotonik.',
    summaryEn: 'Real Rust localhost TCP IPC v1 server with monotonic timing.',
  },
  {
    path: 'rust-executor/src/validation.rs',
    language: 'rust',
    layer: 'rust',
    summaryId: 'Validasi protokol v1, token autentikasi, allowlist 6 aksi (termasuk URL Shopee & BACK), dan unit test cargo.',
    summaryEn: 'Protocol v1 validation, auth token, 6-action allowlist (including Shopee URL & BACK), and cargo unit tests.',
  },
  {
    path: 'rust-executor/src/adb.rs',
    language: 'rust',
    layer: 'rust',
    summaryId: 'Bridge ADB Rust dengan shell persisten (cek device, buka URL Shopee, tap & BACK cepat).',
    summaryEn: 'Rust ADB bridge with a persistent shell (device check, open Shopee URL, fast tap & BACK).',
  },
  {
    path: 'rust-executor/src/metrics.rs',
    language: 'rust',
    layer: 'rust',
    summaryId: 'Timer monotonik berbasis std::time::Instant dalam Rust.',
    summaryEn: 'Monotonic timer built on std::time::Instant in Rust.',
  },
  {
    path: 'app/__init__.py',
    language: 'python',
    layer: 'python',
    summaryId: 'Inisialisasi paket Python app untuk menjalankan modul python -m app.main.',
    summaryEn: 'Python package initializer enabling python -m app.main execution.',
  },
  {
    path: 'app/main.py',
    language: 'python',
    layer: 'python',
    summaryId: 'Aplikasi GUI desktop PySide6 Windows yang terhubung ke rust-executor dan scrcpy.',
    summaryEn: 'Windows PySide6 desktop GUI application connecting to rust-executor and scrcpy.',
  },
  {
    path: 'app/state.py',
    language: 'python',
    layer: 'python',
    summaryId: 'Mesin status 10-tahap dan aturan transisi aman dalam Python.',
    summaryEn: '10-stage finite state machine and safe-stop transitions in Python.',
  },
  {
    path: 'app/device_manager.py',
    language: 'python',
    layer: 'python',
    summaryId: 'Deteksi ADB, validasi otorisasi, dan pencegahan pilih otomatis multi-perangkat.',
    summaryEn: 'ADB discovery, authorization validation, and explicit multi-device selection.',
  },
  {
    path: 'app/session_manager.py',
    language: 'python',
    layer: 'python',
    summaryId: 'Model sesi non-sensitif dan validator metadata sesi.',
    summaryEn: 'Non-sensitive sale session model and metadata validator.',
  },
  {
    path: 'app/rust_client.py',
    language: 'python',
    layer: 'python',
    summaryId: 'Klien socket TCP IPC Python -> Rust dengan pengukuran time.monotonic().',
    summaryEn: 'Python -> Rust TCP IPC client with time.monotonic() timing.',
  },
  {
    path: 'app/audit_log.py',
    language: 'python',
    layer: 'python',
    summaryId: 'Logger JSON Lines Python dengan redaksi otomatis data sensitif.',
    summaryEn: 'Python JSON Lines audit logger with automatic sensitive-data redaction.',
  },
  {
    path: 'install-windows.bat',
    language: 'powershell',
    layer: 'root',
    summaryId: 'Installer 1-klik Windows (klik ganda) yang menjalankan install-windows.ps1 tanpa blokir ExecutionPolicy.',
    summaryEn: '1-click double-clickable Windows installer invoking install-windows.ps1 with ExecutionPolicy Bypass.',
  },
  {
    path: 'install-windows.ps1',
    language: 'powershell',
    layer: 'root',
    summaryId: 'Skrip setup Windows: pasang scrcpy, ADB, Rustup (GNU fallback tanpa Visual Studio), PySide6, & kompilasi rust-executor.exe.',
    summaryEn: 'Windows setup script: installs scrcpy, ADB, Rustup (self-contained GNU fallback), PySide6, and builds rust-executor.exe.',
  },
  {
    path: 'run-assistant.bat',
    language: 'powershell',
    layer: 'root',
    summaryId: 'Peluncur 1-klik Windows (double-click) untuk menjalankan Rust + Python + scrcpy.',
    summaryEn: '1-click Windows launcher (double-click) starting Rust executor + Python + scrcpy.',
  },
  {
    path: 'app/scrcpy_manager.py',
    language: 'python',
    layer: 'python',
    summaryId: 'Pengelola Genymobile scrcpy untuk mirror & kontrol layar Android di Windows.',
    summaryEn: 'Genymobile scrcpy manager for live Android screen mirroring on Windows.',
  },
  {
    path: 'app/ocr_scanner.py',
    language: 'python',
    layer: 'python',
    summaryId: 'Pemindai tulisan layar hibrida (Android UI Text + Tesseract OCR) kompatibel Python 3.11-3.14 tanpa koordinat tetap.',
    summaryEn: 'Hybrid Android UI Text + Tesseract OCR dynamic screen text scanner compatible with Python 3.11-3.14 (no fixed coordinates).',
  },
  {
    path: 'app/auto_runner.py',
    language: 'python',
    layer: 'python',
    summaryId: 'Mesin auto beli: produk -> variasi -> checkout -> Buat Pesanan; hanya CAPTCHA yang manual.',
    summaryEn: 'Auto-buy engine: product -> variant -> checkout -> place order; only CAPTCHA is manual.',
  },
  {
    path: 'app/device_io.py',
    language: 'python',
    layer: 'python',
    summaryId: 'Penghubung mesin auto beli ke HP asli (baca layar ADB + tap via rust-executor).',
    summaryEn: 'Connects the auto-buy engine to a real phone (ADB screen reading + taps via rust-executor).',
  },
  {
    path: 'app/window_capture.py',
    language: 'python',
    layer: 'python',
    summaryId: 'Mengambil gambar layar HP dari jendela scrcpy (~30 ms) sebagai pengganti adb screencap.',
    summaryEn: 'Grabs the phone screen from the scrcpy window (~30 ms) instead of adb screencap.',
  },
  {
    path: 'tests/test_auto_runner.py',
    language: 'python',
    layer: 'tests',
    summaryId: 'Tes end-to-end auto beli terhadap simulasi aplikasi Shopee.',
    summaryEn: 'End-to-end auto-buy tests against a simulated Shopee app.',
  },
  {
    path: 'tests/test_safety_rules.py',
    language: 'python',
    layer: 'tests',
    summaryId: 'Unit test Python untuk mesin status, redaksi log, URL Shopee, scrcpy, OCR teks dinamis, dan allowlist.',
    summaryEn: 'Python unit tests for state machine, log redaction, Shopee URL, scrcpy, dynamic OCR matching, and allowlist.',
  },
];

export function loadRealDesktopFiles(): BlueprintFile[] {
  const rootDir = path.join(process.cwd(), 'shopee-flash-assistant');

  try {
    const loaded: BlueprintFile[] = [];
    for (const meta of REAL_FILE_MANIFEST) {
      const fullPath = path.join(rootDir, meta.path);
      if (fs.existsSync(fullPath)) {
        const content = fs.readFileSync(fullPath, 'utf-8');
        loaded.push({ ...meta, content });
      }
    }
    if (loaded.length > 0) {
      return loaded;
    }
  } catch {
    // Fallback to static blueprint if standalone bundle omits directory
  }

  return WINDOWS_BLUEPRINT_FILES;
}
