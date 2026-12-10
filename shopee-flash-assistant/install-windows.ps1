# Windows 10/11 Setup Script - Shopee Flash Sale Assistant (Python + Tesseract OCR + Rust + ADB + scrcpy)
# Pure ASCII encoding for 100% compatibility with Windows PowerShell 5.1 (no UTF-8/ANSI quote mismatch).
$ErrorActionPreference = "Continue"

Set-Location -Path $PSScriptRoot

function Refresh-SessionPath {
    $machinePath = [System.Environment]::GetEnvironmentVariable("Path", "Machine")
    $userPath = [System.Environment]::GetEnvironmentVariable("Path", "User")
    $cargoBin = Join-Path $env:USERPROFILE ".cargo\bin"
    $tessBin = "C:\Program Files\Tesseract-OCR"
    $parts = @($cargoBin, $tessBin, $userPath, $machinePath) | Where-Object { $_ -and $_.Trim() -ne "" }
    $env:Path = ($parts -join ";")
}

function Find-PythonCmd {
    if (Get-Command py -ErrorAction SilentlyContinue) {
        & py -3 --version *> $null
        if ($LASTEXITCODE -eq 0) { return @("py", "-3") }
    }
    if (Get-Command python -ErrorAction SilentlyContinue) {
        $ver = & python --version 2>&1
        if ($LASTEXITCODE -eq 0 -and $ver -match "Python 3\.") { return @("python") }
    }
    return $null
}

Refresh-SessionPath

Write-Host "=== Shopee Flash Sale Assistant - Windows Installer (Rust + scrcpy + OCR) ===" -ForegroundColor Cyan
Write-Host "Folder proyek: $PSScriptRoot" -ForegroundColor DarkGray
Write-Host ""

# 1. Install Genymobile scrcpy, Android Platform Tools (ADB), and Tesseract OCR if missing
$hasWinget = [bool](Get-Command winget -ErrorAction SilentlyContinue)

if (-not (Get-Command scrcpy -ErrorAction SilentlyContinue)) {
    Write-Host "[1/4] scrcpy belum ditemukan. Memasang Genymobile.scrcpy..." -ForegroundColor Yellow
    if ($hasWinget) {
        & winget install --id Genymobile.scrcpy -e --accept-package-agreements --accept-source-agreements
        Refresh-SessionPath
    } else {
        Write-Host "      Unduh scrcpy manual: https://github.com/genymobile/scrcpy/releases" -ForegroundColor Yellow
    }
} else {
    Write-Host "[1/4] scrcpy sudah terpasang." -ForegroundColor Green
}

if (-not (Get-Command adb -ErrorAction SilentlyContinue)) {
    Write-Host "[1/4] adb belum ditemukan. Memasang Google.PlatformTools..." -ForegroundColor Yellow
    if ($hasWinget) {
        & winget install --id Google.PlatformTools -e --accept-package-agreements --accept-source-agreements
        Refresh-SessionPath
    } else {
        Write-Host "      Unduh ADB manual: https://developer.android.com/tools/releases/platform-tools" -ForegroundColor Yellow
    }
} else {
    Write-Host "[1/4] adb sudah terpasang." -ForegroundColor Green
}

$hasTesseract = [bool](Get-Command tesseract -ErrorAction SilentlyContinue) -or (Test-Path "C:\Program Files\Tesseract-OCR\tesseract.exe")
if (-not $hasTesseract) {
    Write-Host "[1/4] Tesseract OCR belum ditemukan. Memasang UB-Mannheim.TesseractOCR..." -ForegroundColor Yellow
    if ($hasWinget) {
        & winget install --id UB-Mannheim.TesseractOCR -e --accept-package-agreements --accept-source-agreements
        Refresh-SessionPath
    } else {
        Write-Host "      Unduh Tesseract OCR manual: https://github.com/UB-Mannheim/tesseract/wiki" -ForegroundColor Yellow
    }
} else {
    Write-Host "[1/4] Tesseract OCR sudah terpasang." -ForegroundColor Green
}

# Indonesian language data improves OCR of Shopee button text (optional; needs admin for Program Files)
$tessData = "C:\Program Files\Tesseract-OCR\tessdata"
$indData = Join-Path $tessData "ind.traineddata"
if ((Test-Path $tessData) -and -not (Test-Path $indData)) {
    Write-Host "[1/4] Mengunduh data bahasa Indonesia untuk Tesseract (ind.traineddata)..." -ForegroundColor Yellow
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        Invoke-WebRequest -Uri "https://github.com/tesseract-ocr/tessdata_fast/raw/main/ind.traineddata" -OutFile $indData -UseBasicParsing
        Write-Host "      ind.traineddata terpasang." -ForegroundColor Green
    } catch {
        Write-Host "      Lewati (butuh hak Administrator). OCR tetap jalan dengan bahasa Inggris." -ForegroundColor DarkYellow
    }
}

# 2. Check / install Rust toolchain (rustup + cargo) and compile rust-executor.exe
Write-Host ""
Write-Host "[2/4] Memeriksa Rust (cargo dan rustup) untuk mengompilasi rust-executor.exe..." -ForegroundColor Cyan
Refresh-SessionPath

if (-not (Get-Command cargo -ErrorAction SilentlyContinue)) {
    Write-Host "      Rust (cargo) belum terpasang. Memasang Rustup (toolchain Windows GNU tanpa Visual Studio)..." -ForegroundColor Yellow
    $rustupInstaller = Join-Path $env:TEMP "rustup-init.exe"
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        Invoke-WebRequest -Uri "https://win.rustup.rs/x86_64" -OutFile $rustupInstaller -UseBasicParsing
        & $rustupInstaller -y --default-toolchain stable-x86_64-pc-windows-gnu --profile minimal
    } catch {
        if ($hasWinget) {
            Write-Host "      Fallback: memasang Rustlang.Rustup via winget..." -ForegroundColor Yellow
            & winget install --id Rustlang.Rustup -e --accept-package-agreements --accept-source-agreements
        }
    }
    Refresh-SessionPath
}

if (-not (Get-Command cargo -ErrorAction SilentlyContinue)) {
    Write-Host ""
    Write-Host "[ERROR] cargo masih belum ditemukan setelah instalasi Rustup." -ForegroundColor Red
    Write-Host "        Silakan unduh dan jalankan https://win.rustup.rs/x86_64 lalu jalankan ulang install-windows.bat." -ForegroundColor Yellow
    exit 1
}

$manifestPath = Join-Path $PSScriptRoot "rust-executor\Cargo.toml"
$exePath = Join-Path $PSScriptRoot "rust-executor\target\release\rust-executor.exe"

Write-Host "      Mengompilasi rust-executor.exe (cargo build --release)..." -ForegroundColor Cyan
& cargo test --manifest-path $manifestPath
$testExit = $LASTEXITCODE
& cargo build --release --manifest-path $manifestPath
$buildExit = $LASTEXITCODE

# Fallback for Windows PCs without Visual Studio C++ Build Tools (missing link.exe):
# stable-x86_64-pc-windows-gnu bundles its own self-contained MinGW linker via rustup.
if ($testExit -ne 0 -or $buildExit -ne 0 -or -not (Test-Path $exePath)) {
    Write-Host ""
    Write-Host "      Toolchain default gagal (biasanya karena Visual Studio link.exe belum terpasang)." -ForegroundColor Yellow
    Write-Host "      Mengaktifkan toolchain mandiri stable-x86_64-pc-windows-gnu (tidak butuh Visual Studio)..." -ForegroundColor Cyan

    if (Get-Command rustup -ErrorAction SilentlyContinue) {
        & rustup toolchain install stable-x86_64-pc-windows-gnu --profile minimal
        if ($LASTEXITCODE -eq 0) {
            & cargo +stable-x86_64-pc-windows-gnu test --manifest-path $manifestPath
            $testExit = $LASTEXITCODE
            & cargo +stable-x86_64-pc-windows-gnu build --release --manifest-path $manifestPath
            $buildExit = $LASTEXITCODE
        }
    }
}

if ($buildExit -ne 0 -or -not (Test-Path $exePath)) {
    Write-Host ""
    Write-Host "[ERROR] Gagal mengompilasi rust-executor.exe." -ForegroundColor Red
    Write-Host "        Pastikan koneksi internet aktif untuk mengunduh crate serde dan serde_json dari crates.io," -ForegroundColor Yellow
    Write-Host "        lalu jalankan ulang install-windows.bat." -ForegroundColor Yellow
    exit 1
}

Write-Host "      Berhasil! Binary Rust tersedia di: $exePath" -ForegroundColor Green

# 3. Setup Python virtual environment, PySide6, and OCR packages (Python 3.11-3.14 compatible)
Write-Host ""
Write-Host "[3/4] Menyiapkan Python virtual environment, PySide6, Pillow, dan pytesseract..." -ForegroundColor Cyan
$pyCmd = Find-PythonCmd
if (-not $pyCmd) {
    Write-Host "      Python 3 belum ditemukan. Memasang Python 3.12 via winget..." -ForegroundColor Yellow
    if ($hasWinget) {
        & winget install --id Python.Python.3.12 -e --accept-package-agreements --accept-source-agreements
        Refresh-SessionPath
        $pyCmd = Find-PythonCmd
    }
}

if (-not $pyCmd) {
    Write-Host "[ERROR] Python 3.11+ belum terpasang. Unduh dari https://www.python.org/downloads/ (centang Add Python to PATH)." -ForegroundColor Red
    exit 1
}

$venvPython = Join-Path $PSScriptRoot ".venv\Scripts\python.exe"
if (-not (Test-Path $venvPython)) {
    if ($pyCmd.Count -eq 2) {
        & $pyCmd[0] $pyCmd[1] -m venv .venv
    } else {
        & $pyCmd[0] -m venv .venv
    }
}

if (-not (Test-Path $venvPython)) {
    Write-Host "[ERROR] Gagal membuat virtual environment .venv." -ForegroundColor Red
    exit 1
}

& $venvPython -m pip install --upgrade pip
& $venvPython -m pip install -e ".[dev]"
if ($LASTEXITCODE -ne 0) {
    Write-Host "      Fallback: memasang PySide6, Pillow, pytesseract, dan pytest secara langsung..." -ForegroundColor Yellow
    & $venvPython -m pip install "PySide6>=6.8.0" "Pillow>=10.0.0" "pytesseract>=0.3.10" "pytest>=8.3.0"
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[ERROR] Gagal memasang dependensi Python (PySide6 / Pillow / pytesseract)." -ForegroundColor Red
        exit 1
    }
}

Write-Host "      Memverifikasi modul OCR (pytesseract + Pillow + Android UI text tree)..." -ForegroundColor Cyan
& $venvPython -c "import pytesseract, PIL; from app.ocr_scanner import find_tesseract_executable; print('      OCR siap! Tesseract:', find_tesseract_executable() or 'fallback Android uiautomator aktif')"

# 4. Run Python safety and OCR unit tests
Write-Host ""
Write-Host "[4/4] Menjalankan pengujian keamanan dan OCR Python..." -ForegroundColor Cyan
& $venvPython -m unittest discover -s tests -v
if ($LASTEXITCODE -ne 0) {
    Write-Host "[ERROR] Sebagian pengujian Python gagal." -ForegroundColor Red
    exit 1
}

Write-Host ""
Write-Host "=== INSTALASI SELESAI ===" -ForegroundColor Green
Write-Host "1. Hubungkan HP Android via kabel USB (USB Debugging aktif)."
Write-Host "2. Klik ganda run-assistant.bat (GUI otomatis menyalakan rust-executor)."
