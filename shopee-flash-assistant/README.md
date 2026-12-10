# Shopee Flash Sale Assistant (Windows 10/11 — Python 3.11-3.14 + Tesseract OCR + Rust + ADB + scrcpy)

Aplikasi desktop Windows asli berbasis **Python 3.11–3.14 (PySide6)**, **Hybrid OCR (Android UI Text Tree + Tesseract OCR)** untuk pemindaian tulisan layar dinamis tanpa koordinat tetap, **Rust** (`rust-executor/`), **Android ADB**, dan **Genymobile `scrcpy`** (https://github.com/genymobile/scrcpy).

## Alur Kerja Cepat di Windows (1-Klik)
1. Ekstrak file ZIP ini ke folder lokal (contoh: `C:\shopee-flash-assistant`).
2. **Klik ganda `install-windows.bat`** — installer otomatis:
   - Memasang `scrcpy`, `adb`, dan **Tesseract OCR (`UB-Mannheim.TesseractOCR`)** jika belum tersedia,
   - Memasang Rust (`rustup` + `cargo`) dan mengompilasi `rust-executor\target\release\rust-executor.exe` (otomatis memakai toolchain `stable-x86_64-pc-windows-gnu` sehingga **tidak butuh Visual Studio Build Tools**),
   - Menyiapkan virtual environment Python + `PySide6` + `Pillow` + `pytesseract` (kompatibel penuh hingga **Python 3.14**) dan menjalankan pengujian keamanan & OCR.
3. Hubungkan ponsel Android dengan **USB Debugging** aktif & setujui dialog otorisasi di HP.
4. **Klik ganda `run-assistant.bat`**.
5. Klik **Buka Flash Sale Shopee** (`https://shopee.co.id/flash_sale`) atau tempel tautan produk Shopee -> klik **2. Buka Link + Mirror scrcpy** untuk membuka halaman di HP sekaligus menampilkan layar Android di Windows via `scrcpy`.
6. Isi **Teks Target OCR** (contoh bawaan: `Beli Dengan Voucher, Beli Sekarang, Checkout`, atau nama produk di halaman Flash Sale). Klik **3. Pindai Teks OCR** untuk melihat posisi tulisan yang ditemukan secara dinamis di posisi gulir mana pun.
7. Klik **4. Siagakan Sesi (Arm)** di halaman pembelian, lalu saat siap tekan **5. Klik Target via OCR (Rust -> ADB)** untuk mengetuk tombol sesuai tulisan yang terdeteksi. Konfirmasi pesanan akhir, pembayaran, atau CAPTCHA/antrean selalu berhenti aman dan diselesaikan manual oleh Anda di jendela `scrcpy`.

## Batasan Keamanan & Kepatuhan
- Tidak pernah menyimpan kata sandi, OTP, cookie, atau kredensial pembayaran.
- Tidak melewati/membypass CAPTCHA, slider verifikasi, atau antrean virtual (jika OCR mendeteksi tantangan tersebut, otomasi otomatis berhenti aman).
- Tombol konfirmasi pembayaran akhir (`Buat Pesanan` / `Bayar Sekarang`) diblokir dari klik otomatis agar keputusan pembayaran selalu dilakukan langsung oleh pengguna.
- Hanya menerima tautan resmi `https://` milik domain Shopee dan 5 aksi allowlist di layanan Rust.
