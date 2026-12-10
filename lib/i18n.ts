import type { AssistantState, Locale, NavSection, PhoneScreenScenario } from './types';

export const NAV_LABELS: Record<NavSection, { id: string; en: string }> = {
  console: { id: 'Konsol Sesi', en: 'Session Console' },
  'rust-ipc': { id: 'Layanan Rust & IPC', en: 'Rust Service & IPC' },
  benchmark: { id: 'Benchmark & Uji', en: 'Benchmarks & Tests' },
  'audit-log': { id: 'Log Audit', en: 'Audit Log' },
  'desktop-kit': { id: 'Kode Desktop Windows', en: 'Windows Desktop Kit' },
};

export const STATE_LABELS: Record<
  AssistantState,
  {
    id: string;
    en: string;
    shortId: string;
    shortEn: string;
    descId: string;
    descEn: string;
    tone: 'neutral' | 'info' | 'warning' | 'success' | 'danger';
  }
> = {
  DISCONNECTED: {
    id: 'Terputus',
    en: 'Disconnected',
    shortId: 'Terputus',
    shortEn: 'Offline',
    descId: 'Belum ada perangkat Android terotorisasi yang aktif.',
    descEn: 'No authorized Android device is currently active.',
    tone: 'danger',
  },
  DEVICE_DETECTED: {
    id: 'Perangkat Terdeteksi',
    en: 'Device Detected',
    shortId: 'Terdeteksi',
    shortEn: 'Detected',
    descId: 'Perangkat USB terdeteksi; pilih eksplisit & pastikan USB Debugging diotorisasi.',
    descEn: 'USB device detected; explicitly select it & authorize USB Debugging.',
    tone: 'warning',
  },
  DEVICE_AUTHORIZED: {
    id: 'Perangkat Terotorisasi',
    en: 'Device Authorized',
    shortId: 'Otorisasi',
    shortEn: 'Authorized',
    descId: 'ADB terotorisasi. Buka aplikasi Shopee secara manual di halaman produk target.',
    descEn: 'ADB authorized. Open Shopee manually to the target product page.',
    tone: 'info',
  },
  SHOPEE_OPENED_BY_USER: {
    id: 'Shopee Terbuka',
    en: 'Shopee Opened',
    shortId: 'Shopee',
    shortEn: 'Shopee',
    descId: 'Shopee terbuka oleh pengguna. Lengkapi catatan sesi & daftar kesiapan untuk validasi.',
    descEn: 'Shopee opened by user. Complete session notes & checklist to validate.',
    tone: 'info',
  },
  SESSION_VALIDATED: {
    id: 'Sesi Tervalidasi',
    en: 'Session Validated',
    shortId: 'Validasi',
    shortEn: 'Validated',
    descId: 'Perangkat, layanan Rust, dan daftar kesiapan lolos pemeriksaan. Siap di-Arm.',
    descEn: 'Device, Rust service, and readiness checklist passed. Ready to arm.',
    tone: 'success',
  },
  ARMED: {
    id: 'Siaga (ARMED)',
    en: 'Armed',
    shortId: 'Siaga',
    shortEn: 'Armed',
    descId: 'Menunggu pemicu eksplisit pengguna. Tidak ada pengiriman otomatis di latar belakang.',
    descEn: 'Waiting for explicit user trigger. Zero background auto-purchasing.',
    tone: 'warning',
  },
  ACTION_DISPATCHED: {
    id: 'Aksi Dikirim',
    en: 'Action Dispatched',
    shortId: 'Terkirim',
    shortEn: 'Dispatched',
    descId: 'Perintah lokal ADB terkirim oleh Rust. Belum berarti pesanan berhasil.',
    descEn: 'Local ADB command dispatched by Rust. Does not confirm order placement.',
    tone: 'info',
  },
  WAITING_FOR_USER_REVIEW: {
    id: 'Menunggu Tinjauan Pengguna',
    en: 'Waiting for User Review',
    shortId: 'Tinjauan',
    shortEn: 'Review',
    descId: 'Periksa layar ponsel Shopee dan konfirmasi checkout/pembayaran secara manual.',
    descEn: 'Check the Shopee phone screen and confirm checkout/payment manually.',
    tone: 'warning',
  },
  USER_CONFIRMED_RESULT: {
    id: 'Dikonfirmasi Pengguna',
    en: 'User Confirmed Result',
    shortId: 'Selesai',
    shortEn: 'Confirmed',
    descId: 'Hasil akhir telah dikonfirmasi secara manual oleh pengguna dan dicatat di log audit.',
    descEn: 'Final outcome manually confirmed by user and recorded in the audit log.',
    tone: 'success',
  },
  FAILED_OR_CANCELLED: {
    id: 'Berhenti Aman / Dibatalkan',
    en: 'Safe Stopped / Cancelled',
    shortId: 'Berhenti',
    shortEn: 'Stopped',
    descId: 'Otomasi dihentikan aman. Kendali penuh dikembalikan ke pengguna di ponsel.',
    descEn: 'Automation safely stopped. Full control handed back to user on phone.',
    tone: 'danger',
  },
};

export const SCENARIO_LABELS: Record<
  PhoneScreenScenario,
  { id: string; en: string; descId: string; descEn: string }
> = {
  product_ready: {
    id: 'Halaman Produk Siap -> Checkout',
    en: 'Product Page Ready -> Checkout',
    descId: 'Shopee merespons dengan halaman ulasan checkout untuk dikonfirmasi pengguna.',
    descEn: 'Shopee responds with checkout review screen for user confirmation.',
  },
  checkout_review: {
    id: 'Layar Konfirmasi Checkout',
    en: 'Checkout Confirmation Screen',
    descId: 'Pengguna meninjau alamat, ongkir, dan metode pembayaran secara manual.',
    descEn: 'User reviews address, shipping, and payment method manually.',
  },
  captcha_challenge: {
    id: 'Tantangan CAPTCHA (Safe Stop)',
    en: 'CAPTCHA Challenge (Safe Stop)',
    descId: 'Shopee menampilkan verifikasi puzzle/CAPTCHA — sistem wajib berhenti aman.',
    descEn: 'Shopee shows puzzle/CAPTCHA challenge — system must safe-stop.',
  },
  virtual_queue: {
    id: 'Antrean Virtual (Safe Stop)',
    en: 'Virtual Queue (Safe Stop)',
    descId: 'Flash sale sedang padat dalam antrean virtual — hentikan otomasi.',
    descEn: 'Flash sale entered virtual queue — stop automation immediately.',
  },
  unexpected_screen: {
    id: 'Layar Tidak Dikenal / Koordinat Usang',
    en: 'Unexpected Screen / Stale Layout',
    descId: 'Tata letak berubah atau pop-up muncul — hentikan agar tidak salah klik.',
    descEn: 'Layout shifted or popup appeared — stop to avoid stale taps.',
  },
  shopee_closed: {
    id: 'Shopee Tertutup / Crash',
    en: 'Shopee Closed / Crashed',
    descId: 'Aplikasi Shopee tidak berada di layar depan ponsel.',
    descEn: 'Shopee app is no longer in foreground on device.',
  },
};

export function t(locale: Locale, id: string, en: string): string {
  return locale === 'id' ? id : en;
}
