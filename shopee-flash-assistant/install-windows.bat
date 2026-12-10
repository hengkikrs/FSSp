@echo off
setlocal
cd /d "%~dp0"
title Installer Shopee Flash Sale Assistant (Windows)

echo Menjalankan installer Windows (scrcpy, ADB, Rust rust-executor.exe, Python PySide6)...
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-windows.ps1"
set "EXIT_CODE=%ERRORLEVEL%"

echo.
if not "%EXIT_CODE%"=="0" (
    echo [!] Instalasi berhenti dengan kode error %EXIT_CODE%. Periksa pesan di atas.
) else (
    echo [OK] Instalasi berhasil! Sekarang Anda bisa menjalankan run-assistant.bat.
)
pause
exit /b %EXIT_CODE%
