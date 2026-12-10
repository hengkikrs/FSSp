@echo off
setlocal
cd /d "%~dp0"
title Shopee Flash Sale Assistant (Auto Beli)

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

rem The GUI starts rust-executor itself (free localhost port + random auth token)
rem and stops it again when the window closes.
echo Membuka Shopee Flash Sale Assistant...
"%~dp0.venv\Scripts\python.exe" -m app.main
endlocal
