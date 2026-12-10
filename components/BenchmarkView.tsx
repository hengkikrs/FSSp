'use client';

import React, { useState } from 'react';
import {
  CheckCircle2,
  Circle,
  Gauge,
  Play,
  ShieldCheck,
} from 'lucide-react';
import type { BenchmarkResult, Locale } from '@/lib/types';
import { t } from '@/lib/i18n';

export interface AcceptanceStatusMap {
  adbDetected: boolean;
  authorizedDeviceSelected: boolean;
  multiDeviceProtected: boolean;
  sessionValidatedAndArmed: boolean;
  ipcVerified: boolean;
  unknownIpcRejected: boolean;
  dispatchMeasured: boolean;
  safeStopTested: boolean;
  confirmationNeverInferred: boolean;
  redactionVerified: boolean;
  benchmarkCompleted: boolean;
}

interface BenchmarkViewProps {
  locale: Locale;
  benchmarkResult: BenchmarkResult | null;
  acceptance: AcceptanceStatusMap;
  canRunBenchmark: boolean;
  onRunBenchmark: (actionType: 'check_device' | 'validate_session', count: number) => void;
}

const COMPLIANCE_RULES = [
  {
    id: 'Pengguna masuk (login) ke Shopee secara manual di ponsel Android.',
    en: 'User signs in to Shopee manually on the Android phone.',
  },
  {
    id: 'Tidak pernah mengumpulkan atau menyimpan kata sandi, OTP, cookie, atau kredensial pembayaran.',
    en: 'Never collects or stores passwords, OTPs, cookies, or payment credentials.',
  },
  {
    id: 'Tidak melewati CAPTCHA, antrean virtual, batas pembelian, atau sistem anti-bot.',
    en: 'Never bypasses CAPTCHA, virtual queues, purchase limits, or anti-bot systems.',
  },
  {
    id: 'Tidak memanggil API pembelian Shopee privat atau memodifikasi lalu lintas aplikasi.',
    en: 'Never calls private/undocumented Shopee purchase APIs or alters app traffic.',
  },
  {
    id: 'Tidak mengotomatisasi pembayaran atau konfirmasi pesanan akhir.',
    en: 'Never automates payment or final order confirmation.',
  },
  {
    id: 'Berhenti aman saat tantangan keamanan, antrean, atau layar tak terduga muncul.',
    en: 'Stops safely when security challenges, queues, or unexpected screens appear.',
  },
  {
    id: 'Memerlukan tindakan pemicu eksplisit baru dari pengguna untuk setiap percobaan.',
    en: 'Requires a fresh explicit user action for every purchase attempt.',
  },
  {
    id: 'Tidak menjalankan loop pembelian otomatis tanpa pengawasan di latar belakang.',
    en: 'Never runs unattended background purchasing or retry loops.',
  },
  {
    id: 'Menyimpan log secara lokal dengan redaksi otomatis informasi sensitif perangkat/akun.',
    en: 'Keeps audit logs local with automatic redaction of sensitive account/device data.',
  },
  {
    id: 'Pengguna meninjau ketentuan layanan Shopee yang berlaku sebelum digunakan.',
    en: 'User reviews Shopee current terms and applicable rules before use.',
  },
];

export default function BenchmarkView({
  locale,
  benchmarkResult,
  acceptance,
  canRunBenchmark,
  onRunBenchmark,
}: BenchmarkViewProps) {
  const [actionType, setActionType] = useState<'check_device' | 'validate_session'>(
    'check_device'
  );

  const acceptanceList: Array<{ key: keyof AcceptanceStatusMap; id: string; en: string }> = [
    { key: 'adbDetected', id: 'ADB & perangkat terdeteksi atau pesan instalasi ditampilkan jelas', en: 'ADB & devices detected or clear installation error shown' },
    { key: 'authorizedDeviceSelected', id: 'Perangkat Android terotorisasi terdeteksi dan dipilih eksplisit', en: 'Authorized Android device detected and explicitly selectable' },
    { key: 'multiDeviceProtected', id: 'Multi-perangkat ditangani aman tanpa pemilihan otomatis diam-diam', en: 'Multiple devices handled safely without silent selection' },
    { key: 'sessionValidatedAndArmed', id: 'Pengguna dapat membuat, memvalidasi, arm, dan disarm sesi', en: 'User can create, validate, arm, and disarm a session' },
    { key: 'ipcVerified', id: 'Python berkomunikasi dengan layanan persisten Rust via IPC v1', en: 'Python communicates with persistent Rust service via IPC v1' },
    { key: 'unknownIpcRejected', id: 'Permintaan IPC tidak dikenal / terlarang ditolak oleh Rust', en: 'Unknown / forbidden IPC requests are rejected by Rust' },
    { key: 'dispatchMeasured', id: 'Aksi pemicu pengguna melaporkan status kirim dan latensi terukur', en: 'User-triggered action reports dispatch status and measured latency' },
    { key: 'safeStopTested', id: 'Status tak terduga, CAPTCHA, dan putus USB memicu berhenti aman', en: 'Unexpected screens, CAPTCHA, and disconnects trigger safe stop' },
    { key: 'confirmationNeverInferred', id: 'Konfirmasi pesanan tidak pernah disimpulkan dari keberhasilan ADB', en: 'Order confirmation is never falsely inferred from ADB dispatch' },
    { key: 'redactionVerified', id: 'Log audit meredaksi kata sandi, OTP, token, dan menyamarkan serial', en: 'Audit logs redact passwords, OTPs, tokens, and mask serials' },
    { key: 'benchmarkCompleted', id: 'Uji performa >= 500 permintaan lokal selesai (p50/p95/p99/max)', en: 'Performance test >= 500 local requests completed (p50/p95/p99/max)' },
  ];

  const passedCount = Object.values(acceptance).filter(Boolean).length;
  const maxBucket = benchmarkResult
    ? Math.max(1, ...benchmarkResult.buckets.map((b) => b.count))
    : 1;

  return (
    <div className="space-y-6">
      {/* 500-Request Non-Purchase Benchmark Runner (PRD Section 12) */}
      <section className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-200">
          <div>
            <div className="flex items-center gap-2">
              <Gauge className="w-4 h-4 text-slate-600 shrink-0" aria-hidden="true" />
              <h2 className="text-base font-semibold text-slate-900">
                {t(locale, 'Benchmark Latensi IPC Lokal (500 Permintaan Non-Pembelian)', 'Local IPC Latency Benchmark (500 Non-Purchase Requests)')}
              </h2>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              {t(
                locale,
                'Sesuai PRD Bagian 12: Mengukur p50, p95, p99, maksimum, dan tingkat error tanpa pernah melakukan pesanan nyata.',
                'Per PRD Section 12: Measures p50, p95, p99, max, and error rate without ever placing a real order.'
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-md">
              <button
                type="button"
                onClick={() => setActionType('check_device')}
                className={`px-2.5 py-1 text-xs font-mono rounded transition-colors cursor-pointer whitespace-nowrap ${
                  actionType === 'check_device'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                check_device
              </button>
              <button
                type="button"
                onClick={() => setActionType('validate_session')}
                className={`px-2.5 py-1 text-xs font-mono rounded transition-colors cursor-pointer whitespace-nowrap ${
                  actionType === 'validate_session'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                validate_session
              </button>
            </div>

            <button
              type="button"
              onClick={() => onRunBenchmark(actionType, 500)}
              disabled={!canRunBenchmark}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md bg-[#EE4D2D] text-white hover:bg-[#D93F20] disabled:bg-slate-200 disabled:text-slate-500 disabled:cursor-not-allowed transition-colors whitespace-nowrap cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
              {t(locale, 'Jalankan 500 Permintaan', 'Run 500 Requests')}
            </button>
          </div>
        </div>

        {!benchmarkResult ? (
          <div className="mt-5 p-6 text-center border border-dashed border-slate-300 rounded-md">
            <p className="text-sm font-medium text-slate-800">
              {t(locale, 'Belum ada hasil benchmark lokal', 'No local benchmark results yet')}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {canRunBenchmark
                ? t(
                    locale,
                    'Klik "Jalankan 500 Permintaan" untuk mengukur distribusi p50, p95, p99, dan maksimum IPC Python <-> Rust.',
                    'Click "Run 500 Requests" to measure p50, p95, p99, and max Python <-> Rust IPC distribution.'
                  )
                : t(
                    locale,
                    'Pilih perangkat Android yang terotorisasi dan pastikan layanan Rust aktif terlebih dahulu.',
                    'Select an authorized Android device and ensure the Rust service is running first.'
                  )}
            </p>
          </div>
        ) : (
          <div className="mt-5 space-y-5">
            {/* Percentile KPI Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 pb-5 border-b border-slate-200">
              <div>
                <span className="text-xs text-slate-500 block">Median (p50)</span>
                <span className="mt-1 block text-lg font-mono font-semibold text-slate-900 tabular-nums">
                  {benchmarkResult.p50Ms.toFixed(2)} ms
                </span>
              </div>
              <div>
                <span className="text-xs text-slate-500 block">p95</span>
                <span className="mt-1 block text-lg font-mono font-semibold text-slate-900 tabular-nums">
                  {benchmarkResult.p95Ms.toFixed(2)} ms
                </span>
              </div>
              <div>
                <span className="text-xs text-slate-500 block">p99</span>
                <span className="mt-1 block text-lg font-mono font-semibold text-slate-900 tabular-nums">
                  {benchmarkResult.p99Ms.toFixed(2)} ms
                </span>
              </div>
              <div>
                <span className="text-xs text-slate-500 block">{t(locale, 'Maksimum', 'Max')}</span>
                <span className="mt-1 block text-lg font-mono font-semibold text-slate-900 tabular-nums">
                  {benchmarkResult.maxMs.toFixed(2)} ms
                </span>
              </div>
              <div>
                <span className="text-xs text-slate-500 block">{t(locale, 'Tingkat Error', 'Error Rate')}</span>
                <span
                  className={`mt-1 block text-lg font-mono font-semibold tabular-nums ${
                    benchmarkResult.errorCount === 0 ? 'text-emerald-700' : 'text-red-700'
                  }`}
                >
                  {benchmarkResult.errorRatePercent.toFixed(2)}%
                </span>
              </div>
              <div>
                <span className="text-xs text-slate-500 block">{t(locale, 'Pesanan Nyata', 'Real Orders')}</span>
                <span className="mt-1 block text-lg font-mono font-semibold text-emerald-700 tabular-nums">
                  {benchmarkResult.ordersPlaced}
                </span>
              </div>
            </div>

            {/* Latency Distribution Bars */}
            <div>
              <div className="flex items-center justify-between text-xs text-slate-500 mb-3">
                <span>
                  {t(locale, 'Distribusi Latensi', 'Latency Distribution')} ·{' '}
                  <span className="font-mono text-slate-700">{benchmarkResult.actionType}</span> ·{' '}
                  {benchmarkResult.totalRequests} {t(locale, 'sampel', 'samples')}
                </span>
                <span className="font-mono tabular-nums">
                  mean {benchmarkResult.meanMs.toFixed(2)} ms · min {benchmarkResult.minMs.toFixed(2)} ms
                </span>
              </div>
              <div className="space-y-2.5">
                {benchmarkResult.buckets.map((bucket) => {
                  const pct = Math.round((bucket.count / benchmarkResult.totalRequests) * 100);
                  const barWidth = Math.max(
                    bucket.count > 0 ? 2 : 0,
                    Math.round((bucket.count / maxBucket) * 100)
                  );
                  return (
                    <div key={bucket.label} className="grid grid-cols-12 items-center gap-3 text-xs">
                      <span className="col-span-3 sm:col-span-2 font-mono text-slate-700 tabular-nums">
                        {bucket.label}
                      </span>
                      <div className="col-span-6 sm:col-span-8 h-4 bg-slate-100 rounded-xs overflow-hidden">
                        <div
                          className="h-full bg-slate-900 transition-all duration-300"
                          style={{ width: `${barWidth}%` }}
                        />
                      </div>
                      <span className="col-span-3 sm:col-span-2 text-right font-mono text-slate-600 tabular-nums">
                        {bucket.count} ({pct}%)
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* PRD Acceptance Criteria & Mandatory Compliance Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <section className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">
              {t(locale, 'Kriteria Penerimaan PRD (Bagian 15)', 'PRD Acceptance Criteria (Section 15)')}
            </h3>
            <span className="text-xs font-mono text-slate-600 tabular-nums">
              {passedCount}/{acceptanceList.length} {t(locale, 'terverifikasi', 'verified')}
            </span>
          </div>
          <ul className="mt-3 divide-y divide-slate-100 text-xs">
            {acceptanceList.map((item) => {
              const ok = acceptance[item.key];
              return (
                <li key={item.key} className="py-2.5 flex items-start gap-2.5">
                  {ok ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
                  ) : (
                    <Circle className="w-4 h-4 text-slate-300 shrink-0 mt-0.5" aria-hidden="true" />
                  )}
                  <span className={ok ? 'text-slate-900' : 'text-slate-500'}>
                    {locale === 'id' ? item.id : item.en}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center gap-2 pb-3 border-b border-slate-200">
            <ShieldCheck className="w-4 h-4 text-slate-600 shrink-0" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-slate-900">
              {t(locale, 'Kontrol Keamanan & Kepatuhan Wajib (Bagian 11)', 'Mandatory Security & Compliance Controls (Section 11)')}
            </h3>
          </div>
          <ol className="mt-3 divide-y divide-slate-100 text-xs text-slate-700">
            {COMPLIANCE_RULES.map((rule, idx) => (
              <li key={idx} className="py-2.5 flex items-start gap-2.5">
                <span className="font-mono text-slate-400 tabular-nums shrink-0">
                  {String(idx + 1).padStart(2, '0')}.
                </span>
                <span className="leading-relaxed">
                  {locale === 'id' ? rule.id : rule.en}
                </span>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </div>
  );
}
