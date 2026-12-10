# Shopee Flash Sale Assistant — Auto Beli (Windows 10/11 — Python + Tesseract OCR + Rust + ADB + scrcpy)

Aplikasi desktop Windows (**PySide6**) yang membeli produk flash sale Shopee secara otomatis di HP Android lewat **ADB**. Bot membaca layar memakai **Android UI Text Tree + Tesseract OCR**, dan mengirim ketukan lewat layanan **Rust** (`rust-executor/`). Layar HP ditampilkan di PC dengan **scrcpy**.

**Otomatis penuh sampai pesanan dibuat:** halaman produk → *Beli Sekarang / Beli Dengan Voucher* → pilih variasi → *Beli Sekarang* → checkout → cek batas harga → **Buat Pesanan**.

**Manual hanya untuk CAPTCHA/slider.** Saat CAPTCHA muncul:
- jendela scrcpy langsung dibawa ke depan dan aktif (Windows), sehingga Anda bisa langsung menggeser dengan mouse;
- alarm berbunyi terus sampai CAPTCHA selesai;
- bot memeriksa layar tanpa jeda dan langsung menekan langkah berikutnya begitu CAPTCHA hilang.

Setelah selesai, log `SPEED` menampilkan waktu sampai *Buat Pesanan*, lama CAPTCHA, dan jeda bot setelah CAPTCHA.

**Tidak ada pesanan ganda:** setelah *Buat Pesanan* ditekan, bot tidak akan menekan *Beli* atau memuat ulang produk lagi. Jika hasilnya tidak terbaca dalam 20 detik, bot berhenti dan meminta Anda mengecek *Pesanan Saya*.

## Cara Pakai
1. Klik ganda **`install-windows.bat`**. Installer memasang scrcpy, adb, Tesseract (dan data bahasa Indonesia), Rust, dan Python. Setelah itu installer mengompilasi `rust-executor.exe` dan menjalankan tes.
2. Hubungkan HP dengan **USB Debugging** aktif, lalu setujui dialog otorisasi di HP.
3. Klik ganda **`run-assistant.bat`**. GUI akan menyalakan `rust-executor` sendiri di port acak dengan token acak.
4. Tempel **tautan produk** Shopee, lalu klik **2. Buka Link + Mirror scrcpy**.
5. Isi pengaturan:
   - **Variasi** (opsional): tulis persis seperti di Shopee, misal `Hitam, XL`.
   - **Jam mulai flash sale**: `HH:MM:SS`. Kosongkan untuk langsung mulai.
   - **Batas total harga (Rp)**: sangat disarankan. Jika *Total Pembayaran* lebih mahal (misalnya harga flash sale belum aktif), bot menekan BACK dan mencoba lagi. Bot tidak pernah membuat pesanan di atas batas ini.
   - **Mode uji**: bot menjalankan semua langkah tapi berhenti tepat sebelum *Buat Pesanan*. Coba ini dulu.
6. Klik **3. Tes Baca Layar** untuk memastikan tombol terbaca, lalu **4. MULAI AUTO BELI**.

Sebelum jam mulai, bot membaca layar beberapa kali untuk mengingat posisi tombol *Beli*. Tepat pada jam mulai, bot langsung mengetuk posisi itu tanpa perlu membaca layar lagi.

## PIN & Pembayaran
Bot **tidak pernah menyimpan atau mengetik PIN ShopeePay**, kata sandi, atau OTP. Jika setelah *Buat Pesanan* muncul layar PIN, bot berhenti dan berbunyi, lalu Anda memasukkan PIN sendiri. Dengan **Virtual Account / Transfer Bank / COD**, pesanan sudah terkunci setelah *Buat Pesanan* dan pembayaran bisa dilakukan setelahnya.

## Kecepatan
- **Tap**: lewat satu `adb shell` yang tetap terbuka. Tidak ada lagi proses `adb.exe` baru dan cek `adb devices` di setiap tap.
- **Baca layar**: mode `auto` memakai UI tree. Jika UI tree gagal 2x atau lebih lambat dari 0,8 detik (biasanya karena countdown flash sale), bot beralih ke screenshot RAW + Tesseract.
- **Tesseract**:
  - membaca gambar setengah resolusi;
  - memakai `--psm 11` dan bahasa `ind+eng`;
  - memakai grayscale kanal-minimum, sehingga tulisan putih di tombol oranye Shopee terbaca.
- Pengaturan lanjutan ada di `config/app.toml` (salin dari `config/app.example.toml`).

## Catatan
- Kata kunci layar (CAPTCHA, checkout, stok habis, dll.) ada di bagian atas `app/ocr_scanner.py`. Sesuaikan di sana jika Shopee mengubah tulisannya.
- Memakai bot dapat melanggar ketentuan Shopee dan berisiko akun dibatasi. Gunakan dengan tanggung jawab sendiri.
