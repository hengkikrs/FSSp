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
4. Tempel **tautan produk** Shopee (lebih baik tautan lengkap `https://shopee.co.id/...-i.123.456`, bukan tautan pendek `s.shopee.co.id`, karena tautan pendek harus diarahkan dulu sehingga tiap muat ulang lebih lambat), lalu klik **2. Buka Link + Mirror scrcpy**.
5. Isi pengaturan:
   - **Variasi** (opsional): tulis persis seperti di Shopee, misal `Hitam, XL`.
   - **Jam mulai flash sale**: `HH:MM:SS`. Kosongkan untuk langsung mulai.
   - **Batas total harga (Rp)**: wajib untuk auto beli sungguhan (boleh kosong di Mode uji). Bot memeriksa harga dua kali: harga barang di lembar *Beli Sekarang* dan *Total* di halaman checkout. Jika lebih mahal (harga flash sale belum aktif), bot memuat ulang produk dan mencoba lagi (maks. 8 kali). Bot tidak pernah membuat pesanan di atas batas ini. Total = harga barang + ongkir + biaya layanan + *Proteksi Gadget* (jika dicentang), jadi beri ruang untuk biaya tersebut.
   - **Mode uji**: bot menjalankan semua langkah tapi berhenti tepat sebelum *Buat Pesanan*. Coba ini dulu.
6. Klik **3. Tes Baca Layar** untuk memastikan tombol terbaca, lalu **4. MULAI AUTO BELI**.

### Contoh flash sale Rp12 jam 12:00
- Jam mulai `12:00:00`, **Mulai lebih awal** 0 ms.
- **Batas total harga** misalnya `150000`: cukup untuk Rp12 + ongkir + biaya + Proteksi Gadget (Rp80.500), tetapi jauh di bawah harga normal (Rp15 juta), jadi pesanan harga normal tidak mungkin terjadi. Hapus centang Proteksi Gadget di checkout jika tidak perlu.
- Centang **Muat ulang produk tepat saat mulai**: halaman yang dibuka sebelum 12:00 bisa masih menampilkan harga lama.
- Pilih **metode pembayaran** (mis. Transfer Bank) di aplikasi Shopee sebelum sale. Jika Shopee tetap meminta memilih metode, bot berbunyi dan menunggu Anda memilihnya, lalu lanjut sendiri.
- Coba dulu dengan **Mode uji** sebelum jam 12:00.
- Biarkan **jendela scrcpy terlihat** (tidak diminimalkan, tidak tertutup jendela lain, lebar minimal ±250 px). Bot membaca layar dari jendela itu (~30 ms). Jika tidak bisa, bot memakai `adb screencap` (0,5-3 detik per baca); log `STAGE` menampilkan sumber yang dipakai (`ambil scrcpy` atau `ambil png/raw`).

### Standby di halaman checkout
Anda boleh membuka halaman checkout (*Buat Pesanan*) sebelum 12:00 lalu menekan **MULAI AUTO BELI**. Bot mengenali posisi ini (log `CHECKOUT_STANDBY`) dan tidak memuat ulang produk saat mulai. Tepat jam 12:00 bot membaca *Total*:
- jika total sudah ≤ batas harga, bot langsung menekan *Buat Pesanan*;
- jika masih harga normal, bot memuat ulang produk dan menjalankan alur biasa.

Halaman checkout yang dibuka sebelum sale biasanya menampilkan harga yang dihitung saat halaman dibuka, jadi belum tentu berubah sendiri menjadi harga flash sale. Batas harga menjamin bot tidak pernah memesan di harga normal. Uji dulu pada flash sale biasa (Mode uji) untuk melihat apakah total di checkout Anda berubah sendiri.

Sebelum jam mulai, bot membaca layar beberapa kali untuk mengingat posisi tombol *Beli*. Tepat pada jam mulai, bot langsung mengetuk posisi itu tanpa perlu membaca layar lagi.

## PIN & Pembayaran
Bot **tidak pernah menyimpan atau mengetik PIN ShopeePay**, kata sandi, atau OTP. Jika setelah *Buat Pesanan* muncul layar PIN, bot berhenti dan berbunyi, lalu Anda memasukkan PIN sendiri. Dengan **Virtual Account / Transfer Bank / COD**, pesanan sudah terkunci setelah *Buat Pesanan* dan pembayaran bisa dilakukan setelahnya.

## Kecepatan
- **Tap**: lewat satu `adb shell` yang tetap terbuka. Tidak ada lagi proses `adb.exe` baru dan cek `adb devices` di setiap tap.
- **Ambil gambar layar**: disalin dari jendela scrcpy (~30-70 ms). Cadangan: `adb screencap` RAW/PNG (0,5-3 detik), diukur saat pemanasan sebelum sale, bukan saat sale dimulai.
- **Setelah tap**: bot menunggu sampai layar benar-benar berganti (dan animasi lembar *Beli Sekarang* selesai) sebelum membaca, sehingga tidak membaca layar lama atau mengetuk dua kali.
- **Baca layar**: mode `ocr` (bawaan) membaca 3 bagian layar (atas, tengah, bar bawah) secara paralel dengan Tesseract: sekitar 0,3 detik per baca. Mode `auto`/`uiautomator` tersedia di config, tetapi UI tree aplikasi Shopee sering lambat atau kosong.
- **Tesseract**:
  - membaca gambar setengah resolusi, `--psm 11`, bahasa `ind+eng`;
  - tombol merah/oranye (*Beli Dengan Voucher*, *Beli Sekarang*, *Buat Pesanan*) dibalik warnanya dulu sehingga tulisan putihnya terbaca;
  - salah baca kecil (`Bell Sekarang`, `Bel Veagan Voucher`) tetap dikenali, tetapi tombol seperti *Batal*/*Hapus* tidak pernah diketuk.
- Jika layar tidak dikenali, log `UNKNOWN_TEXT` menampilkan teks yang terbaca. Setelah 3 kali muat ulang tanpa hasil, bot berbunyi dan memperlambat muat ulang.
- Pengaturan lanjutan ada di `config/app.toml` (salin dari `config/app.example.toml`).

## Catatan
- Kata kunci layar (CAPTCHA, checkout, stok habis, dll.) ada di bagian atas `app/ocr_scanner.py`. Sesuaikan di sana jika Shopee mengubah tulisannya.
- Memakai bot dapat melanggar ketentuan Shopee dan berisiko akun dibatasi. Gunakan dengan tanggung jawab sendiri.
