'use client';

import React, { useState } from 'react';
import {
  CheckCircle2,
  Lock,
  RotateCcw,
  ScanText,
  ShieldAlert,
  StepForward,
} from 'lucide-react';
import type { Locale } from '@/lib/types';
import { t } from '@/lib/i18n';
import {
  advanceDryRunStep,
  computeDynamicOcrPosition,
  type DryRunStage,
} from '@/lib/flash-sale-simulator';

interface FlashSaleDryRunSimulatorProps {
  locale: Locale;
}

const STAGE_ORDER: Array<{ id: DryRunStage; labelId: string; labelEn: string }> = [
  { id: 'FLASH_SALE_LIST', labelId: '1. Daftar Flash Sale', labelEn: '1. Flash Sale List' },
  { id: 'PRODUCT_PAGE', labelId: '2. Halaman Produk', labelEn: '2. Product Page' },
  { id: 'VARIANT_SHEET', labelId: '3. Pilih Varian', labelEn: '3. Variant Sheet' },
  { id: 'CAPTCHA_CHALLENGE', labelId: '4. Geser CAPTCHA (Manual)', labelEn: '4. Slide CAPTCHA (Manual)' },
  { id: 'CHECKOUT_REVIEW', labelId: '5. Tinjauan Checkout (Manual)', labelEn: '5. Checkout Review (Manual)' },
];

export default function FlashSaleDryRunSimulator({
  locale,
}: FlashSaleDryRunSimulatorProps) {
  const [stage, setStage] = useState<DryRunStage>('FLASH_SALE_LIST');
  const [scrollOffset, setScrollOffset] = useState<number>(120);
  const [injectCaptcha, setInjectCaptcha] = useState<boolean>(true);
  const [captchaSlider, setCaptchaSlider] = useState<number>(0);
  const [paymentMethod, setPaymentMethod] = useState<string>('ShopeePay');
  const [logs, setLogs] = useState<string[]>([
    'Dry-run siap (0 transaksi nyata). Geser slider gulir layar untuk melihat koordinat OCR mengikuti posisi tulisan.',
  ]);

  const captchaSolved = captchaSlider >= 95;
  const currentHit = computeDynamicOcrPosition(stage, scrollOffset);

  const pushLog = (msg: string) => {
    setLogs((prev) => [msg, ...prev].slice(0, 6));
  };

  const handleNextOcrStep = () => {
    const outcome = advanceDryRunStep({
      currentStage: stage,
      scrollOffsetPx: scrollOffset,
      injectCaptcha,
      captchaSolvedManually: captchaSolved,
    });
    setStage(outcome.nextStage);
    pushLog(locale === 'id' ? outcome.logMessageId : outcome.logMessageEn);
  };

  const handleManualCaptchaSlide = (val: number) => {
    setCaptchaSlider(val);
    if (val >= 95 && stage === 'CAPTCHA_CHALLENGE') {
      setStage('CHECKOUT_REVIEW');
      pushLog(
        t(
          locale,
          'Pengguna menyelesaikan geser CAPTCHA secara manual -> layar masuk ke Tinjauan Checkout. Asisten berhenti sebelum pembayaran.',
          'User completed CAPTCHA slider manually -> moved to Checkout Review. Assistant pauses before payment.'
        )
      );
    }
  };

  const handleManualConfirmDryRun = () => {
    if (stage !== 'CHECKOUT_REVIEW') return;
    setStage('USER_CONFIRMED_DRY_RUN');
    pushLog(
      t(
        locale,
        `Pengguna menekan "Buat Pesanan (Simulasi Manual)" secara langsung dengan metode ${paymentMethod}. (Dry-run: 0 pesanan nyata dibuat).`,
        `User manually pressed "Place Order (Manual Dry-Run)" with ${paymentMethod}. (Dry-run: 0 real orders placed).`
      )
    );
  };

  const handleReset = () => {
    setStage('FLASH_SALE_LIST');
    setScrollOffset(120);
    setCaptchaSlider(0);
    setLogs([
      t(
        locale,
        'Simulasi dry-run direset ke halaman Daftar Flash Sale (0 transaksi nyata).',
        'Dry-run simulation reset to Flash Sale List (0 real transactions).'
      ),
    ]);
  };

  const canRunOcrStep =
    stage === 'FLASH_SALE_LIST' ||
    stage === 'PRODUCT_PAGE' ||
    stage === 'VARIANT_SHEET';

  return (
    <section className="bg-white border border-slate-200 rounded-lg p-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-slate-200">
        <div>
          <div className="flex items-center gap-2">
            <ScanText className="w-4 h-4 text-[#EE4D2D] shrink-0" aria-hidden="true" />
            <h3 className="text-base font-semibold text-slate-900">
              {t(
                locale,
                'Simulator Alur Flash Sale & OCR (Dry-Run Aman — 0 Transaksi Nyata)',
                'Flash Sale Flow & OCR Simulator (Safe Dry-Run — 0 Real Orders)'
              )}
            </h3>
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            {t(
              locale,
              'Latih alur Flash Sale dari daftar produk hingga tinjauan checkout: OCR membaca posisi tulisan secara dinamis saat layar digulir, berhenti otomatis pada CAPTCHA (geser manual), dan berhenti sebelum Buat Pesanan agar pembayaran tetap manual.',
              'Practice the Flash Sale flow from catalog to checkout review: OCR tracks text dynamically as the screen scrolls, safe-stops on CAPTCHA (manual slide), and stops before Place Order so payment stays manual.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={injectCaptcha}
              onChange={(e) => {
                setInjectCaptcha(e.target.checked);
                setCaptchaSlider(0);
              }}
              className="h-3.5 w-3.5 rounded border-slate-300 text-[#EE4D2D] focus:ring-[#EE4D2D]"
            />
            {t(locale, 'Simulasikan CAPTCHA', 'Simulate CAPTCHA')}
          </label>
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            {t(locale, 'Ulang Simulasi', 'Reset Dry-Run')}
          </button>
        </div>
      </div>

      {/* Stage progress indicator */}
      <div className="mt-4 grid grid-cols-2 sm:grid-cols-5 gap-2">
        {STAGE_ORDER.map((item) => {
          const isActive = stage === item.id;
          const isCompleted =
            stage === 'USER_CONFIRMED_DRY_RUN' ||
            STAGE_ORDER.findIndex((s) => s.id === stage) >
              STAGE_ORDER.findIndex((s) => s.id === item.id);
          return (
            <div
              key={item.id}
              className={`px-2.5 py-2 rounded-md border text-[11px] font-medium truncate ${
                isActive
                  ? 'border-slate-900 bg-slate-900 text-white'
                  : isCompleted
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-slate-200 bg-slate-50 text-slate-500'
              }`}
              title={locale === 'id' ? item.labelId : item.labelEn}
            >
              {locale === 'id' ? item.labelId : item.labelEn}
            </div>
          );
        })}
      </div>

      <div className="mt-4 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Simulated Android Phone Screen (scrcpy mirror preview) */}
        <div className="lg:col-span-5 border border-slate-300 rounded-lg bg-slate-950 p-3 text-slate-100">
          <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 pb-2 border-b border-slate-800">
            <span>SCRCPY DRY-RUN · 1080x2340</span>
            <span className="text-emerald-400">OCR LIVE</span>
          </div>

          <div className="mt-3 rounded-md bg-white text-slate-900 p-3 min-h-[250px] flex flex-col justify-between relative overflow-hidden">
            {stage === 'FLASH_SALE_LIST' && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                  <span className="text-xs font-bold text-[#EE4D2D] tracking-tight">
                    FLASH SALE · 12:00 Sedang Berjalan
                  </span>
                  <span className="text-[11px] font-mono font-semibold bg-slate-900 text-white px-1.5 py-0.5 rounded">
                    00:00:00
                  </span>
                </div>
                <div
                  style={{ transform: `translateY(${Math.max(-24, Math.min(24, Math.round((120 - scrollOffset) / 10)))}px)` }}
                  className="p-2.5 rounded border-2 border-emerald-500 bg-emerald-50/40 transition-transform"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900">
                      BAKPIA JUWARA SATOE [ Isi 15 ]
                    </span>
                    <span className="text-[10px] font-mono font-semibold text-emerald-700">
                      OCR 97%
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between">
                    <span className="text-xs font-bold text-[#EE4D2D]">Rp16.914</span>
                    <span className="text-[11px] px-2 py-0.5 rounded bg-[#EE4D2D] text-white font-semibold">
                      Beli Sekarang
                    </span>
                  </div>
                </div>
                <div className="text-[11px] text-slate-500 font-mono">
                  Guliran layar: {scrollOffset}px · Posisi OCR dinamis: ({currentHit.centerX}, {currentHit.centerY})
                </div>
              </div>
            )}

            {stage === 'PRODUCT_PAGE' && (
              <div className="space-y-3">
                <div>
                  <div className="text-xs font-semibold text-slate-900">
                    BAKPIA JUWARA SATOE [ Isi 15 ] Bakpia Basah Coklat
                  </div>
                  <div className="mt-1 text-base font-bold text-[#EE4D2D]">Rp16.914</div>
                  <div className="mt-1 text-[11px] text-slate-500">
                    Voucher toko aktif · Stok Flash Sale tersedia · Gulir: {scrollOffset}px
                  </div>
                </div>
                <div className="pt-3 border-t border-slate-200 flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-500">Chat · Keranjang</span>
                  <div className="px-3 py-2 rounded bg-[#EE4D2D] text-white text-xs font-semibold border-2 border-emerald-400">
                    Beli Dengan Voucher
                    <span className="block text-[10px] font-mono text-emerald-100">
                      OCR @ ({currentHit.centerX}, {currentHit.centerY})
                    </span>
                  </div>
                </div>
              </div>
            )}

            {stage === 'VARIANT_SHEET' && (
              <div className="space-y-3">
                <div className="text-xs font-semibold text-slate-900 border-b border-slate-200 pb-2">
                  Pilih Variasi Produk
                </div>
                <div className="flex flex-wrap gap-2 text-xs">
                  <span className="px-2.5 py-1 rounded border border-[#EE4D2D] bg-orange-50 text-[#EE4D2D] font-semibold">
                    Coklat (Isi 15)
                  </span>
                  <span className="px-2.5 py-1 rounded border border-slate-200 text-slate-600">
                    Kacang Hijau
                  </span>
                  <span className="px-2.5 py-1 rounded border border-slate-200 text-slate-600">
                    Jumlah: 1
                  </span>
                </div>
                <div className="pt-3 border-t border-slate-200">
                  <div className="w-full text-center px-3 py-2 rounded bg-[#EE4D2D] text-white text-xs font-semibold border-2 border-emerald-400">
                    Beli Sekarang · OCR @ ({currentHit.centerX}, {currentHit.centerY})
                  </div>
                </div>
              </div>
            )}

            {stage === 'CAPTCHA_CHALLENGE' && (
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-amber-800 bg-amber-50 border border-amber-200 rounded p-2 text-xs font-semibold">
                  <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
                  {t(
                    locale,
                    'SAFE STOP: Geser CAPTCHA secara manual di bawah',
                    'SAFE STOP: Slide CAPTCHA manually below'
                  )}
                </div>
                <p className="text-[11px] text-slate-600">
                  {t(
                    locale,
                    'OCR mendeteksi teks "Geser untuk verifikasi". Bot otomatis berhenti (tidak membypass CAPTCHA). Geser ke 100% untuk lanjut:',
                    'OCR detected "Slide to verify". Automation paused safely (no CAPTCHA bypass). Slide to 100% manually:'
                  )}
                </p>
                <div className="space-y-1.5">
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={captchaSlider}
                    aria-label={t(locale, 'Geser CAPTCHA manual', 'Manual CAPTCHA slider')}
                    onChange={(e) => handleManualCaptchaSlide(Number(e.target.value))}
                    className="w-full accent-[#EE4D2D] cursor-pointer"
                  />
                  <div className="flex justify-between text-[11px] font-mono text-slate-500">
                    <span>0%</span>
                    <span>{captchaSlider}%</span>
                    <span>100%</span>
                  </div>
                </div>
              </div>
            )}

            {stage === 'CHECKOUT_REVIEW' && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
                  <span className="text-xs font-semibold text-slate-900">
                    Tinjauan Checkout (Batas Manual)
                  </span>
                  <span className="text-[10px] font-mono text-amber-700 font-semibold">
                    AUTO-CLICK DIBLOKIR
                  </span>
                </div>
                <div className="text-[11px] text-slate-600 space-y-1">
                  <div>Produk: BAKPIA JUWARA SATOE [ Isi 15 ] × 1</div>
                  <div>Pengiriman: Reguler (Voucher Gratis Ongkir)</div>
                  <div className="flex items-center justify-between pt-1">
                    <label htmlFor="sim-payment" className="font-medium text-slate-800">
                      Metode Bayar:
                    </label>
                    <select
                      id="sim-payment"
                      value={paymentMethod}
                      onChange={(e) => setPaymentMethod(e.target.value)}
                      className="text-[11px] border border-slate-300 rounded px-1.5 py-0.5 bg-white text-slate-900"
                    >
                      <option value="ShopeePay">ShopeePay</option>
                      <option value="Transfer Bank (VA)">Transfer Bank (VA)</option>
                      <option value="COD (Bayar di Tempat)">COD (Bayar di Tempat)</option>
                    </select>
                  </div>
                </div>
                <div className="pt-2 border-t border-slate-200 flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[10px] text-slate-500">Total Pembayaran</div>
                    <div className="text-sm font-bold text-[#EE4D2D]">Rp16.914</div>
                  </div>
                  <button
                    type="button"
                    onClick={handleManualConfirmDryRun}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <Lock className="w-3 h-3 shrink-0" aria-hidden="true" />
                    {t(locale, 'Buat Pesanan (Klik Manual)', 'Place Order (Manual Click)')}
                  </button>
                </div>
              </div>
            )}

            {stage === 'USER_CONFIRMED_DRY_RUN' && (
              <div className="my-auto text-center space-y-2 py-4">
                <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto" aria-hidden="true" />
                <div className="text-sm font-semibold text-slate-900">
                  {t(locale, 'Simulasi Alur Selesai (Dry-Run)', 'Dry-Run Flow Completed')}
                </div>
                <p className="text-xs text-slate-600">
                  {t(
                    locale,
                    `Metode ${paymentMethod} dikonfirmasi manual oleh Anda. 0 transaksi nyata dibuat.`,
                    `${paymentMethod} confirmed manually by you. 0 real transactions created.`
                  )}
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Right: OCR Live Controls, Scroll Test Slider, and Step Audit Log */}
        <div className="lg:col-span-7 space-y-4">
          <div className="p-3.5 rounded-md border border-slate-200 bg-slate-50 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="text-xs">
                <span className="font-semibold text-slate-900">
                  {t(locale, 'Deteksi OCR Saat Ini:', 'Current OCR Reading:')}
                </span>{' '}
                <span className="font-mono text-slate-700">
                  &ldquo;{currentHit.detectedText}&rdquo; @ ({currentHit.centerX}, {currentHit.centerY})
                </span>
              </div>
              <span
                className={`text-[11px] font-mono font-semibold ${
                  currentHit.actionBlocked ? 'text-amber-700' : 'text-emerald-700'
                }`}
              >
                {currentHit.actionBlocked
                  ? t(locale, 'WAJIB MANUAL', 'MANUAL REQUIRED')
                  : t(locale, 'SIAP KLIK OCR', 'OCR READY')}
              </span>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">{currentHit.reason}</p>

            {/* Scroll offset test slider */}
            <div className="pt-2 border-t border-slate-200">
              <div className="flex items-center justify-between text-xs text-slate-700 mb-1">
                <label htmlFor="sim-scroll-slider" className="font-medium">
                  {t(
                    locale,
                    'Uji Gulir Layar (buktikan OCR mengikuti tulisan tanpa koordinat tetap)',
                    'Test Screen Scroll (verify OCR tracks text without fixed coordinates)'
                  )}
                </label>
                <span className="font-mono text-slate-500">{scrollOffset} px</span>
              </div>
              <input
                id="sim-scroll-slider"
                type="range"
                min={0}
                max={480}
                value={scrollOffset}
                onChange={(e) => setScrollOffset(Number(e.target.value))}
                className="w-full accent-slate-900 cursor-pointer"
              />
            </div>

            <div className="pt-2 flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={handleNextOcrStep}
                disabled={!canRunOcrStep}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md bg-[#EE4D2D] text-white hover:bg-[#D93F20] disabled:bg-slate-200 disabled:text-slate-500 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
              >
                <StepForward className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                {t(locale, 'Jalankan 1 Langkah OCR Berikutnya', 'Run Next Supervised OCR Step')}
              </button>
              {stage === 'CAPTCHA_CHALLENGE' && (
                <span className="text-xs font-medium text-amber-800">
                  {t(
                    locale,
                    'Geser slider CAPTCHA di layar kiri secara manual untuk lanjut.',
                    'Slide the CAPTCHA manually on the left screen to continue.'
                  )}
                </span>
              )}
              {stage === 'CHECKOUT_REVIEW' && (
                <span className="text-xs font-medium text-emerald-800">
                  {t(
                    locale,
                    'Bot berhenti di Tinjauan Checkout. Klik "Buat Pesanan (Klik Manual)" di layar kiri.',
                    'Bot paused at Checkout Review. Click "Place Order (Manual Click)" on the left.'
                  )}
                </span>
              )}
            </div>
          </div>

          {/* Step Log */}
          <div className="border border-slate-200 rounded-md overflow-hidden">
            <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-700">
              {t(locale, 'Jejak Simulasi Langkah OCR (Dry-Run)', 'Dry-Run OCR Step Trace')}
            </div>
            <ul className="divide-y divide-slate-100 text-xs font-mono bg-white">
              {logs.map((entry, idx) => (
                <li key={`${idx}-${entry.slice(0, 16)}`} className="px-3.5 py-2 text-slate-700 leading-relaxed">
                  {entry}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}
