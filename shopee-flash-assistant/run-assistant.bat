@echo off
setlocal
cd /d "%~dp0"
title Shopee Flash Sale Assistant (Rust + Python + scrcpy)

if not exist "rust-executor\target\release\rust-executor.exe" (
    echo [!] rust-executor.exe belum dikompilasi.
    echo     Menjalankan install-windows.bat otomatis terlebih dahulu...
    echo.
    call "%~dp0install-windows.bat"
    if not exist "rust-executor\target\release\rust-executor.exe" (
        echo [ERROR] rust-executor.exe masih belum tersedia. Periksa log installer di atas.
        pause
        exit /b 1
    )
)

if not exist ".venv\Scripts\python.exe" (
    echo [!] Virtual environment Python belum tersedia. Jalankan install-windows.bat terlebih dahulu.
    pause
    exit /b 1
)

echo Menyalakan layanan eksekusi lokal Rust (127.0.0.1:47891)...
start "Rust Executor (Shopee Assistant)" /MIN "%~dp0rust-executor\target\release\rust-executor.exe"

timeout /t 1 /nobreak >nul

echo Membuka Shopee Flash Sale Assistant (PySide6 + scrcpy)...
"%~dp0.venv\Scripts\python.exe" -m app.main

echo Menutup layanan lokal Rust...
taskkill /FI "WINDOWTITLE eq Rust Executor (Shopee Assistant)" /T /F >nul 2>&1
endlocal
