'use client';

import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Link2,
  Lock,
  MonitorSmartphone,
  PhoneOff,
  Play,
  RefreshCw,
  ScanText,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Unplug,
  Usb,
  XCircle,
} from 'lucide-react';
import type {
  AdbDevice,
  AssistantState,
  Locale,
  PhoneScreenScenario,
  ReadinessChecklist,
  RustServiceConfig,
  SaleSession,
  TimingMetrics,
} from '@/lib/types';
import { SCENARIO_LABELS, t } from '@/lib/i18n';
import {
  countChecklistCompleted,
  validateSaleSession,
} from '@/lib/state-machine';
import { maskDeviceSerial } from '@/lib/redaction';
import { buildScrcpyCommand, validateShopeeUrl } from '@/lib/ipc-validator';
import StateMachineStrip from './StateMachineStrip';
import FlashSaleDryRunSimulator from './FlashSaleDryRunSimulator';

interface SessionConsoleViewProps {
  locale: Locale;
  assistantState: AssistantState;
  devices: AdbDevice[];
  session: SaleSession;
  checklist: ReadinessChecklist;
  rustService: RustServiceConfig;
  lastTimings: TimingMetrics | null;
  purchaseConfirmed: boolean;
  postDispatchMessage: string | null;
  phoneScenario: PhoneScreenScenario;
  timeSyncWarning: boolean;
  activePreset: 'single' | 'multi' | 'unauthorized' | 'none' | 'webusb';
  scrcpyActive: boolean;
  urlError: string | null;
  onLoadDevicePreset: (preset: 'single' | 'multi' | 'unauthorized' | 'none') => void;
  onScanWebUsb: () => void;
  onSelectDevice: (serial: string) => void;
  onAuthorizeDevice: (serial: string) => void;
  onToggleShopeeForeground: (serial: string) => void;
  onSimulateDisconnect: () => void;
  onUpdateSession: (patch: Partial<SaleSession>) => void;
  onLaunchLinkAndScrcpy: () => void;
  onToggleScrcpy: () => void;
  onToggleChecklistItem: (key: keyof ReadinessChecklist) => void;
  onCompleteAllChecklist: () => void;
  onValidateSession: () => void;
  onToggleArm: () => void;
  onDispatchAction: () => void;
  onConfirmUserOutcome: (outcome: 'confirmed' | 'cancelled') => void;
  onResetForNewAttempt: () => void;
  onChangePhoneScenario: (scenario: PhoneScreenScenario) => void;
  onToggleTimeSyncWarning: () => void;
  onDownloadWindowsZip: () => Promise<boolean>;
}

function formatClockTime(date: Date): string {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  const ms = String(date.getMilliseconds()).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${ms}`;
}

function computeCountdownSeconds(now: Date, plannedTime: string): number {
  const parts = plannedTime.split(':').map((n) => Number(n));
  if (parts.length < 2 || parts.some((n) => Number.isNaN(n))) return 0;
  const target = new Date(now);
  target.setHours(parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0, 0);
  if (target.getTime() < now.getTime() - 60_000) {
    target.setDate(target.getDate() + 1);
  }
  return Math.max(0, Math.floor((target.getTime() - now.getTime()) / 1000));
}

function formatDuration(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default function SessionConsoleView({
  locale,
  assistantState,
  devices,
  session,
  checklist,
  rustService,
  lastTimings,
  purchaseConfirmed,
  postDispatchMessage,
  phoneScenario,
  timeSyncWarning,
  activePreset,
  scrcpyActive,
  urlError,
  onLoadDevicePreset,
  onScanWebUsb,
  onSelectDevice,
  onAuthorizeDevice,
  onToggleShopeeForeground,
  onSimulateDisconnect,
  onUpdateSession,
  onLaunchLinkAndScrcpy,
  onToggleScrcpy,
  onToggleChecklistItem,
  onCompleteAllChecklist,
  onValidateSession,
  onToggleArm,
  onDispatchAction,
  onConfirmUserOutcome,
  onResetForNewAttempt,
  onChangePhoneScenario,
  onToggleTimeSyncWarning,
  onDownloadWindowsZip,
}: SessionConsoleViewProps) {
  const [clockText, setClockText] = useState<string>('00:00:00.000');
  const [countdownText, setCountdownText] = useState<string>('00:00:00');
  const [saleReached, setSaleReached] = useState<boolean>(false);
  const [zipDownloaded, setZipDownloaded] = useState<boolean>(false);
  const [ocrTargetText, setOcrTargetText] = useState<string>(
    'Beli Dengan Voucher, Beli Sekarang, Checkout'
  );
  const [ocrPreviewStatus, setOcrPreviewStatus] = useState<{
    kind: 'idle' | 'match' | 'blocked' | 'challenge';
    message: string;
  }>({ kind: 'idle', message: '' });

  const handlePreviewOcrScan = () => {
    const rawLabels = ocrTargetText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (rawLabels.length === 0) {
      setOcrPreviewStatus({
        kind: 'blocked',
        message: t(
          locale,
          'Isi minimal satu teks tombol target OCR (misal: Beli Dengan Voucher, Beli Sekarang).',
          'Enter at least one OCR target button label (e.g. Beli Dengan Voucher, Beli Sekarang).'
        ),
      });
      return;
    }

    const forbiddenPayment = [
      'buat pesanan',
      'bayar sekarang',
      'konfirmasi pembayaran',
      'place order',
      'pay now',
    ];
    const blocked = rawLabels.find((lbl) =>
      forbiddenPayment.some((kw) => lbl.toLowerCase().includes(kw))
    );
    if (blocked) {
      setOcrPreviewStatus({
        kind: 'blocked',
        message: t(
          locale,
          `Target "${blocked}" diblokir: konfirmasi pesanan & pembayaran akhir selalu dilakukan manual di jendela scrcpy.`,
          `Target "${blocked}" is blocked: final order & payment confirmation always stay manual in scrcpy.`
        ),
      });
      return;
    }

    if (phoneScenario === 'captcha_challenge' || phoneScenario === 'virtual_queue') {
      setOcrPreviewStatus({
        kind: 'challenge',
        message: t(
          locale,
          'OCR mendeteksi layar CAPTCHA / antrean virtual: otomasi berhenti aman (tanpa bypass) — selesaikan manual di jendela scrcpy.',
          'OCR detected a CAPTCHA / virtual queue screen: safe stop engaged (no bypass) — handle manually in scrcpy.'
        ),
      });
      return;
    }

    const matchedLabel = rawLabels[0];
    setOcrPreviewStatus({
      kind: 'match',
      message: t(
        locale,
        `OCR menemukan tulisan "${matchedLabel}" secara dinamis (posisi gulir otomatis terdeteksi di bot Windows via Android UI Text + Tesseract OCR, tanpa koordinat tetap).`,
        `OCR located "${matchedLabel}" dynamically (scroll-independent bounding box via Android UI Text + Tesseract OCR in the Windows bot, no fixed coordinates).`
      ),
    });
  };

  const handleDownloadClick = async () => {
    const ok = await onDownloadWindowsZip();
    if (ok) {
      setZipDownloaded(true);
      window.setTimeout(() => setZipDownloaded(false), 3000);
    }
  };

  useEffect(() => {
    const updateClock = () => {
      const now = new Date();
      setClockText(formatClockTime(now));
      const rem = computeCountdownSeconds(now, session.planned_sale_time);
      setCountdownText(formatDuration(rem));
      setSaleReached(rem === 0);
    };
    updateClock();
    const timer = window.setInterval(updateClock, 100);
    return () => window.clearInterval(timer);
  }, [session.planned_sale_time]);

  const validation = validateSaleSession({
    session,
    devices,
    checklist,
    rustServiceRunning: rustService.running,
  });

  const selectedDevice = devices.find((d) => d.serial === session.device_serial) ?? null;
  const completedChecks = countChecklistCompleted(checklist);
  const canArm =
    assistantState === 'SESSION_VALIDATED' || assistantState === 'ARMED';
  const isArmed = assistantState === 'ARMED';
  const isWaitingReview = assistantState === 'WAITING_FOR_USER_REVIEW';
  const isFinalOrStopped =
    assistantState === 'USER_CONFIRMED_RESULT' ||
    assistantState === 'FAILED_OR_CANCELLED';

  const checklistItems: Array<{
    key: keyof ReadinessChecklist;
    labelId: string;
    labelEn: string;
  }> = [
    {
      key: 'usbDebuggingEnabled',
      labelId: 'Opsi Pengembang & USB Debugging aktif di ponsel Android',
      labelEn: 'Android Developer Options & USB Debugging enabled',
    },
    {
      key: 'deviceAuthorizedOnPhone',
      labelId: 'Dialog otorisasi RSA USB Debugging telah disetujui di ponsel',
      labelEn: 'USB Debugging RSA prompt authorized on the phone',
    },
    {
      key: 'shopeeSignedInManually',
      labelId: 'Sudah masuk (login) ke akun Shopee secara manual di ponsel',
      labelEn: 'Signed in to Shopee account manually on the phone',
    },
    {
      key: 'productPageOpenVerified',
      labelId: 'Halaman produk & varian flash sale target sudah terbuka di layar',
      labelEn: 'Target flash sale product page & variant opened on screen',
    },
    {
      key: 'screenLayoutChecked',
      labelId: 'Tata letak layar diverifikasi ulang (tanpa koordinat usang)',
      labelEn: 'Current screen layout re-verified (no stale coordinates)',
    },
    {
      key: 'complianceAcknowledged',
      labelId: 'Memahami tidak ada bypass CAPTCHA, antrean, atau pembayaran otomatis',
      labelEn: 'Acknowledged: no CAPTCHA/queue bypass or automated payment',
    },
  ];

  return (
    <div className="space-y-6">
      <StateMachineStrip
        currentState={assistantState}
        purchaseConfirmed={purchaseConfirmed}
        locale={locale}
      />

      {/* Quick Shopee Link + Genymobile scrcpy Launcher & Direct Windows Bot Download */}
      <section className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-slate-200">
          <div>
            <div className="flex items-center gap-2">
              <Link2 className="w-4 h-4 text-[#EE4D2D] shrink-0" aria-hidden="true" />
              <h3 className="text-base font-semibold text-slate-900">
                {t(
                  locale,
                  'Kirim Tautan Shopee & Mirror Android via scrcpy (Windows)',
                  'Paste Shopee Product Link & Mirror Android via scrcpy (Windows)'
                )}
              </h3>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              {t(
                locale,
                'Tempel tautan produk resmi Shopee (shopee.co.id / s.shopee.co.id) untuk membuka halaman di ponsel Android via Rust ADB dan menampilkan layar ponsel di Windows menggunakan Genymobile scrcpy.',
                'Paste an official Shopee product URL (shopee.co.id / s.shopee.co.id) to open it on Android via Rust ADB and mirror the screen on Windows with Genymobile scrcpy.'
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={handleDownloadClick}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md bg-slate-900 text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {zipDownloaded ? (
              <>
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                {t(locale, 'ZIP Terunduh', 'ZIP Downloaded')}
              </>
            ) : (
              <>
                <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                {t(locale, 'Unduh Bot Windows (.zip)', 'Download Windows Bot (.zip)')}
              </>
            )}
          </button>
        </div>

        <form
          className="mt-4 flex flex-col sm:flex-row gap-2.5"
          onSubmit={(e) => {
            e.preventDefault();
            onLaunchLinkAndScrcpy();
          }}
        >
          <div className="flex-1 min-w-0">
            <label htmlFor="shopee-product-url" className="sr-only">
              {t(locale, 'Tautan Produk Shopee', 'Shopee Product URL')}
            </label>
            <input
              id="shopee-product-url"
              type="url"
              value={session.shopee_url}
              onChange={(e) => onUpdateSession({ shopee_url: e.target.value })}
              placeholder="https://shopee.co.id/flash_sale atau https://shopee.co.id/product/..."
              className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#EE4D2D]/30 focus:border-[#EE4D2D]"
            />
          </div>
          <button
            type="button"
            onClick={() =>
              onUpdateSession({ shopee_url: 'https://shopee.co.id/flash_sale' })
            }
            className="inline-flex items-center justify-center px-3 py-2 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {t(locale, 'Isi Link Flash Sale', 'Use Flash Sale URL')}
          </button>
          <button
            type="submit"
            disabled={!selectedDevice || selectedDevice.state !== 'authorized'}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md bg-[#EE4D2D] text-white hover:bg-[#D93F20] disabled:bg-slate-200 disabled:text-slate-500 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <MonitorSmartphone className="w-4 h-4 shrink-0" aria-hidden="true" />
            {t(locale, 'Buka Link & Jalankan scrcpy', 'Open Link & Launch scrcpy')}
          </button>
        </form>

        {/* OCR Dynamic Text Target (No Fixed Screen Coordinates) */}
        <div className="mt-3 pt-3 border-t border-slate-100">
          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
            <div className="flex-1 min-w-0">
              <label
                htmlFor="ocr-target-labels"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                {t(
                  locale,
                  'Target Teks OCR (scan tulisan layar via Android UI + Tesseract OCR tanpa koordinat tetap)',
                  'OCR Target Button Text (dynamic Android UI + Tesseract OCR scan, no fixed coordinates)'
                )}
              </label>
              <input
                id="ocr-target-labels"
                type="text"
                value={ocrTargetText}
                onChange={(e) => {
                  setOcrTargetText(e.target.value);
                  setOcrPreviewStatus({ kind: 'idle', message: '' });
                }}
                placeholder="Beli Dengan Voucher, Beli Sekarang, Checkout"
                className="w-full px-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#EE4D2D]/30 focus:border-[#EE4D2D]"
              />
            </div>
            <button
              type="button"
              onClick={handlePreviewOcrScan}
              className="sm:self-end inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ScanText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              {t(locale, 'Uji Scan Teks OCR', 'Test OCR Text Scan')}
            </button>
          </div>
          {ocrPreviewStatus.kind !== 'idle' && (
            <p
              role="status"
              className={`mt-2 text-xs font-medium ${
                ocrPreviewStatus.kind === 'match'
                  ? 'text-emerald-700'
                  : ocrPreviewStatus.kind === 'challenge'
                    ? 'text-amber-700'
                    : 'text-red-700'
              }`}
            >
              {ocrPreviewStatus.message}
            </p>
          )}
        </div>

        {urlError && (
          <p role="alert" className="mt-2 text-xs text-red-700 font-medium">
            {urlError}
          </p>
        )}

        <div className="mt-4 pt-3 border-t border-slate-100 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-slate-600">
              <span className="font-semibold text-slate-800">scrcpy Windows:</span>
              <span className={`font-mono font-semibold ${scrcpyActive ? 'text-emerald-700' : 'text-slate-500'}`}>
                {scrcpyActive
                  ? t(locale, 'MIRROR AKTIF (60 FPS · ALWAYS ON TOP)', 'MIRROR ACTIVE (60 FPS · ALWAYS ON TOP)')
                  : t(locale, 'SIAGA (Klik Buka Link untuk menyalakan)', 'IDLE (Click Open Link to launch)')}
              </span>
              <span aria-hidden="true">·</span>
              <a
                href="https://github.com/genymobile/scrcpy"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900 underline"
              >
                github.com/genymobile/scrcpy
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
              </a>
            </div>
            <div className="mt-1.5 px-2.5 py-1.5 bg-slate-950 text-slate-200 rounded font-mono text-[11px] overflow-x-auto whitespace-nowrap">
              {buildScrcpyCommand(
                selectedDevice?.serial ?? 'R5CW40ABC12',
                selectedDevice?.product ?? 'Android'
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onToggleScrcpy}
            disabled={!selectedDevice || selectedDevice.state !== 'authorized'}
            className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {scrcpyActive
              ? t(locale, 'Tutup Mirror scrcpy', 'Close scrcpy Mirror')
              : t(locale, 'Buka Mirror scrcpy', 'Open scrcpy Mirror')}
          </button>
        </div>

        {scrcpyActive && selectedDevice && (
          <div className="mt-4 p-4 rounded-md border border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="text-[11px] font-mono text-slate-500">
                SCRCPY WINDOW PREVIEW · {selectedDevice.product} ({selectedDevice.screenResolution})
              </div>
              <div className="mt-1 text-sm font-semibold text-slate-900 truncate">
                {session.product_note || t(locale, 'Halaman Produk Shopee Terbuka', 'Shopee Product Page Loaded')}
              </div>
              <div className="mt-0.5 text-xs font-mono text-slate-600 truncate">
                {validateShopeeUrl(session.shopee_url).valid
                  ? session.shopee_url
                  : 'https://shopee.co.id/'}
              </div>
            </div>
            <div className="text-xs text-slate-600 shrink-0">
              {t(
                locale,
                'Kontrol mouse/keyboard Windows aktif · CAPTCHA & pembayaran tetap manual di jendela scrcpy.',
                'Windows mouse/keyboard input active · CAPTCHA & payment stay manual in scrcpy window.'
              )}
            </div>
          </div>
        )}
      </section>

      <FlashSaleDryRunSimulator locale={locale} />

      {/* Main 12-column Operational Workbench */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left 7 columns: Device Manager + Session & Checklist */}
        <div className="xl:col-span-7 space-y-6">
          {/* 1. Device Manager (PRD 7.1) */}
          <section className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {t(locale, '1. Manajer Perangkat ADB', '1. ADB Device Manager')}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {t(
                    locale,
                    'Deteksi perangkat USB, status otorisasi, dan pemilihan eksplisit (adb devices -l).',
                    'USB device discovery, authorization state, and explicit selection (adb devices -l).'
                  )}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={onScanWebUsb}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Usb className="w-3.5 h-3.5" aria-hidden="true" />
                  {t(locale, 'Pindai WebUSB', 'Scan WebUSB')}
                </button>
                {devices.length > 0 && (
                  <button
                    type="button"
                    onClick={onSimulateDisconnect}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-md hover:bg-red-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Unplug className="w-3.5 h-3.5" aria-hidden="true" />
                    {t(locale, 'Simulasi Putus USB', 'Simulate Disconnect')}
                  </button>
                )}
              </div>
            </div>

            {/* Hardware Lab Scenario Selector */}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-600">
                {t(locale, 'Skenario Uji Perangkat ADB:', 'ADB Device Test Scenario:')}
              </span>
              <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md">
                {(
                  [
                    { id: 'single', labelId: '1 Perangkat Siap', labelEn: '1 Ready Device' },
                    { id: 'multi', labelId: 'Multi-Perangkat (2)', labelEn: 'Multi-Device (2)' },
                    { id: 'unauthorized', labelId: 'Belum Otorisasi', labelEn: 'Unauthorized' },
                    { id: 'none', labelId: 'Terputus (0)', labelEn: 'Disconnected (0)' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={activePreset === item.id}
                    onClick={() => onLoadDevicePreset(item.id)}
                    className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                      activePreset === item.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:bg-white/70 hover:text-slate-900'
                    }`}
                  >
                    {locale === 'id' ? item.labelId : item.labelEn}
                  </button>
                ))}
              </div>
            </div>

            {/* Multi-device safety callout */}
            {devices.length > 1 && !session.device_serial && (
              <div
                role="alert"
                className="mt-4 p-3 rounded-md border border-amber-200 bg-amber-50 text-xs text-amber-900 flex items-start gap-2.5"
              >
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <span className="font-semibold">
                    {t(
                      locale,
                      'Pemilihan perangkat eksplisit diwajibkan:',
                      'Explicit device selection required:'
                    )}
                  </span>{' '}
                  {t(
                    locale,
                    'Terdeteksi lebih dari satu ponsel Android. Sistem tidak akan memilih perangkat secara otomatis demi keamanan sesi.',
                    'Multiple Android phones detected. The system never silently selects an arbitrary device.'
                  )}
                </div>
              </div>
            )}

            {/* Device list */}
            {devices.length === 0 ? (
              <div className="mt-4 border border-dashed border-slate-300 rounded-md p-6 text-center">
                <PhoneOff className="w-6 h-6 text-slate-400 mx-auto" aria-hidden="true" />
                <p className="mt-2 text-sm font-medium text-slate-800">
                  {t(
                    locale,
                    'Tidak ada perangkat Android terdeteksi',
                    'No Android devices detected'
                  )}
                </p>
                <p className="mt-1 text-xs text-slate-500 max-w-md mx-auto">
                  {t(
                    locale,
                    'Hubungkan ponsel melalui kabel USB dengan USB Debugging aktif, jalankan "adb devices -l", atau pilih skenario uji perangkat di atas.',
                    'Connect a phone via USB with USB Debugging enabled, run "adb devices -l", or load a device test preset above.'
                  )}
                </p>
              </div>
            ) : (
              <div className="mt-4 divide-y divide-slate-200 border border-slate-200 rounded-md overflow-hidden">
                {devices.map((dev) => {
                  const isSelected = session.device_serial === dev.serial;
                  const stateColor =
                    dev.state === 'authorized'
                      ? 'text-emerald-700'
                      : dev.state === 'unauthorized'
                        ? 'text-amber-700'
                        : 'text-red-700';

                  return (
                    <div
                      key={dev.serial}
                      className={`p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                        isSelected ? 'bg-slate-50' : 'bg-white'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <Smartphone className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
                          <span className="text-sm font-semibold text-slate-900 truncate">
                            {dev.product}
                          </span>
                          <span className="text-xs text-slate-400" aria-hidden="true">·</span>
                          <span className={`text-xs font-mono font-semibold ${stateColor}`}>
                            {dev.state.toUpperCase()}
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 font-mono tabular-nums">
                          <span>SN: {dev.serial}</span>
                          <span aria-hidden="true">·</span>
                          <span>Android {dev.androidVersion}</span>
                          <span aria-hidden="true">·</span>
                          <span>{dev.screenResolution}</span>
                          <span aria-hidden="true">·</span>
                          <span>ADB {dev.adbVersion}</span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {dev.state === 'unauthorized' && (
                          <button
                            type="button"
                            onClick={() => onAuthorizeDevice(dev.serial)}
                            className="px-3 py-1.5 text-xs font-medium text-amber-900 bg-amber-100 hover:bg-amber-200 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                          >
                            {t(locale, 'Setujui di Ponsel', 'Approve on Phone')}
                          </button>
                        )}
                        {dev.state === 'authorized' && (
                          <button
                            type="button"
                            onClick={() => onToggleShopeeForeground(dev.serial)}
                            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                          >
                            {dev.shopeeForeground
                              ? t(locale, 'Shopee: Terbuka', 'Shopee: Foreground')
                              : t(locale, 'Buka Shopee (Manual)', 'Open Shopee (Manual)')}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onSelectDevice(dev.serial)}
                          aria-pressed={isSelected}
                          className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                            isSelected
                              ? 'bg-slate-900 text-white'
                              : 'bg-white border border-slate-300 text-slate-800 hover:bg-slate-100'
                          }`}
                        >
                          {isSelected
                            ? t(locale, 'Terpilih', 'Selected')
                            : t(locale, 'Pilih Perangkat', 'Select Device')}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* 2. Sale Session & Manual Readiness Checklist (PRD 7.2 & 3) */}
          <section className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-200">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {t(locale, '2. Konfigurasi Sesi & Daftar Kesiapan', '2. Session Setup & Readiness Checklist')}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {t(
                    locale,
                    'Hanya menyimpan metadata non-sensitif. Tidak pernah menyimpan kata sandi, OTP, atau data pembayaran.',
                    'Stores non-sensitive metadata only. Never stores passwords, OTPs, or payment credentials.'
                  )}
                </p>
              </div>
              <span className="text-xs font-mono text-slate-500 tabular-nums shrink-0">
                {session.session_id} · {completedChecks}/6 {t(locale, 'siap', 'checked')}
              </span>
            </div>

            <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="session-name"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  {t(locale, 'Nama Sesi Flash Sale', 'Flash Sale Session Name')}
                </label>
                <input
                  id="session-name"
                  type="text"
                  value={session.session_name}
                  onChange={(e) => onUpdateSession({ session_name: e.target.value })}
                  placeholder={t(locale, 'Contoh: Flash Sale 12.12 Audio', 'e.g. Flash Sale 12.12 Audio')}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#EE4D2D]/30 focus:border-[#EE4D2D]"
                />
              </div>

              <div>
                <label
                  htmlFor="planned-sale-time"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  {t(locale, 'Waktu Rencana Flash Sale (Lokal)', 'Planned Sale Time (Local)')}
                </label>
                <input
                  id="planned-sale-time"
                  type="time"
                  step="1"
                  value={session.planned_sale_time}
                  onChange={(e) => onUpdateSession({ planned_sale_time: e.target.value })}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#EE4D2D]/30 focus:border-[#EE4D2D]"
                />
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="product-note"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  {t(locale, 'Catatan Produk & Varian (Verifikasi Layar Manual)', 'Product & Variant Note (Manual Screen Check)')}
                </label>
                <input
                  id="product-note"
                  type="text"
                  value={session.product_note}
                  onChange={(e) => onUpdateSession({ product_note: e.target.value })}
                  placeholder={t(
                    locale,
                    'Misal: Earphone Pro ANC — Warna Hitam — Pastikan halaman produk sudah terbuka',
                    'e.g. Earphone Pro ANC — Matte Black — Confirm product page is visible'
                  )}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#EE4D2D]/30 focus:border-[#EE4D2D]"
                />
              </div>
            </div>

            {/* Readiness checklist */}
            <div className="mt-5 pt-4 border-t border-slate-200">
              <div className="flex items-center justify-between gap-2 mb-3">
                <span className="text-xs font-semibold text-slate-800">
                  {t(locale, 'Daftar Periksa Kesiapan Manual', 'Manual Readiness Checklist')}
                </span>
                <button
                  type="button"
                  onClick={onCompleteAllChecklist}
                  className="text-xs font-medium text-[#EE4D2D] hover:underline cursor-pointer whitespace-nowrap"
                >
                  {t(locale, 'Tandai Semua Terverifikasi', 'Mark All Verified')}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {checklistItems.map((item) => {
                  const checked = checklist[item.key];
                  return (
                    <label
                      key={item.key}
                      className={`flex items-start gap-2.5 p-2.5 rounded-md border text-xs cursor-pointer transition-colors ${
                        checked
                          ? 'border-emerald-200 bg-emerald-50/40 text-slate-900'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => onToggleChecklistItem(item.key)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#EE4D2D] focus:ring-[#EE4D2D]"
                      />
                      <span className="leading-snug">
                        {locale === 'id' ? item.labelId : item.labelEn}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>

            {/* Validation feedback & button */}
            <div className="mt-5 pt-4 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-slate-600 min-w-0">
                {validation.valid ? (
                  <span className="inline-flex items-center gap-1.5 text-emerald-700 font-medium">
                    <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                    {t(
                      locale,
                      'Semua prasyarat sesi terpenuhi. Jalankan validasi ke layanan Rust.',
                      'All session prerequisites met. Run validation against Rust service.'
                    )}
                  </span>
                ) : (
                  <ul className="space-y-1 text-red-700">
                    {validation.issues.slice(0, 2).map((issue) => (
                      <li key={issue.code} className="flex items-start gap-1.5">
                        <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{locale === 'id' ? issue.messageId : issue.messageEn}</span>
                      </li>
                    ))}
                    {validation.issues.length > 2 && (
                      <li className="text-slate-500 pl-5">
                        +{validation.issues.length - 2}{' '}
                        {t(locale, 'syarat lainnya belum terpenuhi', 'more requirements remaining')}
                      </li>
                    )}
                  </ul>
                )}
              </div>

              <button
                type="button"
                onClick={onValidateSession}
                disabled={!validation.valid}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md bg-slate-900 text-white hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-500 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                {t(locale, 'Validasi Sesi (IPC)', 'Validate Session (IPC)')}
              </button>
            </div>
          </section>
        </div>

        {/* Right 5 columns: Clock, Arm/Dispatch Focal Anchor, Phone Handoff, Latency Metrics */}
        <div className="xl:col-span-5 space-y-6">
          {/* 3. Precision Clock & Supervised Trigger (Focal Anchor) */}
          <section className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="flex items-center justify-between gap-2 pb-4 border-b border-slate-200">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {t(locale, '3. Kendali Eksekusi Terawasi', '3. Supervised Execution Control')}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {t(
                    locale,
                    'Pemicu eksplisit tunggal. Tanpa perulangan otomatis atau pembayaran otomatis.',
                    'Single explicit user trigger. No background loops or automated payment.'
                  )}
                </p>
              </div>
              <Clock className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
            </div>

            {/* Clock & Countdown */}
            <div className="mt-4 grid grid-cols-2 gap-4 py-3 border-b border-slate-200">
              <div>
                <div className="text-xs text-slate-500">
                  {t(locale, 'Jam Lokal Sistem', 'Local System Clock')}
                </div>
                <div className="mt-1 text-xl font-mono font-semibold text-slate-900 tabular-nums tracking-tight">
                  {clockText}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">
                  {t(locale, 'Hitung Mundur Notifikasi', 'Notification Countdown')}
                </div>
                <div
                  className={`mt-1 text-xl font-mono font-semibold tabular-nums tracking-tight ${
                    saleReached ? 'text-[#EE4D2D]' : 'text-slate-900'
                  }`}
                >
                  {saleReached ? '00:00:00' : countdownText}
                </div>
              </div>
            </div>

            {/* Time Sync Warning (PRD 7.3) */}
            <div className="mt-3 flex items-center justify-between gap-2 text-xs">
              <span className={timeSyncWarning ? 'text-amber-700 font-medium' : 'text-slate-500'}>
                {timeSyncWarning
                  ? t(
                      locale,
                      'Peringatan: Sinkronisasi waktu Windows (NTP) tidak terverifikasi.',
                      'Warning: Windows time synchronization (NTP) unavailable.'
                    )
                  : t(
                      locale,
                      'Jam monotonik aktif · Notifikasi tidak memicu pembelian otomatis.',
                      'Monotonic clock active · Notifications never auto-trigger purchases.'
                    )}
              </span>
              <button
                type="button"
                onClick={onToggleTimeSyncWarning}
                className="text-xs text-slate-600 hover:text-slate-900 underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                {timeSyncWarning
                  ? t(locale, 'Normal', 'Reset Sync')
                  : t(locale, 'Uji Peringatan NTP', 'Test NTP Warn')}
              </button>
            </div>

            {/* Phone Response Scenario Selector for Supervised Testing */}
            <div className="mt-4 pt-4 border-t border-slate-200">
              <label
                htmlFor="phone-scenario-select"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                {t(
                  locale,
                  'Skenario Layar Ponsel Saat Pengiriman (Uji Recovery)',
                  'Simulated Phone Screen Response (Recovery Testing)'
                )}
              </label>
              <select
                id="phone-scenario-select"
                value={phoneScenario}
                onChange={(e) =>
                  onChangePhoneScenario(e.target.value as PhoneScreenScenario)
                }
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#EE4D2D]/30 focus:border-[#EE4D2D]"
              >
                {(Object.keys(SCENARIO_LABELS) as PhoneScreenScenario[]).map((key) => (
                  <option key={key} value={key}>
                    {locale === 'id' ? SCENARIO_LABELS[key].id : SCENARIO_LABELS[key].en}
                  </option>
                ))}
              </select>
            </div>

            {/* Arm / Disarm + Prominent Explicit Trigger */}
            <div className="mt-5 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="text-xs text-slate-600">
                  <span className="font-medium text-slate-900">
                    {t(locale, 'Status Siaga:', 'Arming State:')}
                  </span>{' '}
                  {isArmed
                    ? t(locale, 'SIAGA (Siap dipicu manual)', 'ARMED (Ready for manual trigger)')
                    : t(locale, 'Nonaktif (Disarmed)', 'Disarmed')}
                </div>
                <button
                  type="button"
                  onClick={onToggleArm}
                  disabled={!canArm}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                    isArmed
                      ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                      : 'border-slate-900 bg-white text-slate-900 hover:bg-slate-100'
                  }`}
                >
                  <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                  {isArmed
                    ? t(locale, 'Nonaktifkan (Disarm)', 'Disarm Session')
                    : t(locale, 'Siagakan Sesi (Arm)', 'Arm Session')}
                </button>
              </div>

              <button
                type="button"
                onClick={onDispatchAction}
                disabled={!isArmed}
                className="w-full py-3.5 px-4 rounded-md text-sm font-semibold text-white bg-[#EE4D2D] hover:bg-[#D93F20] active:bg-[#C63518] disabled:bg-slate-200 disabled:text-slate-500 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-2 cursor-pointer"
              >
                <Play className="w-4 h-4 fill-current shrink-0" aria-hidden="true" />
                {t(
                  locale,
                  'Kirim Aksi Terotorisasi (Pemicu Pengguna)',
                  'Dispatch User-Approved Action'
                )}
              </button>

              <p className="text-[11px] text-slate-500 leading-relaxed">
                {t(
                  locale,
                  'Tombol ini mengirim satu perintah lokal allowlisted ke Rust -> ADB dan langsung kembali ke status disarmed. Pembayaran & konfirmasi pesanan tetap dilakukan pengguna di ponsel.',
                  'Sends a single allowlisted local command to Rust -> ADB and immediately disarms. Payment and final order confirmation remain manual on the phone.'
                )}
              </p>
            </div>
          </section>

          {/* 4. User Review & Phone Handoff Panel */}
          {(isWaitingReview || isFinalOrStopped) && (
            <section
              aria-live="polite"
              className={`bg-white border rounded-lg p-5 ${
                assistantState === 'FAILED_OR_CANCELLED'
                  ? 'border-red-300'
                  : assistantState === 'USER_CONFIRMED_RESULT'
                    ? 'border-emerald-300'
                    : 'border-amber-300'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-xs font-mono text-slate-500">
                    {t(locale, 'SERAH TERIMA KE PENGGUNA', 'USER HANDOFF')} ·{' '}
                    {maskDeviceSerial(selectedDevice?.serial)}
                  </div>
                  <h4 className="mt-1 text-sm font-semibold text-slate-900">
                    {assistantState === 'WAITING_FOR_USER_REVIEW'
                      ? t(
                          locale,
                          'Tinjau Layar Shopee & Konfirmasi Hasil Manual',
                          'Review Shopee Screen & Confirm Outcome Manually'
                        )
                      : assistantState === 'USER_CONFIRMED_RESULT'
                        ? t(locale, 'Pesanan Dikonfirmasi oleh Pengguna', 'Order Confirmed by User')
                        : t(locale, 'Otomasi Dihentikan Aman (Safe Stop)', 'Automation Safely Stopped')}
                  </h4>
                </div>
                {assistantState === 'FAILED_OR_CANCELLED' ? (
                  <ShieldAlert className="w-5 h-5 text-red-600 shrink-0" aria-hidden="true" />
                ) : assistantState === 'USER_CONFIRMED_RESULT' ? (
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" aria-hidden="true" />
                )}
              </div>

              {postDispatchMessage && (
                <p className="mt-2 text-xs text-slate-700 leading-relaxed">
                  {postDispatchMessage}
                </p>
              )}

              {isWaitingReview ? (
                <div className="mt-4 flex flex-col sm:flex-row gap-2.5">
                  <button
                    type="button"
                    onClick={() => onConfirmUserOutcome('confirmed')}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md bg-emerald-700 text-white hover:bg-emerald-800 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                    {t(locale, 'Konfirmasi Pesanan Berhasil', 'Confirm Order Placed')}
                  </button>
                  <button
                    type="button"
                    onClick={() => onConfirmUserOutcome('cancelled')}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md bg-white border border-slate-300 text-slate-800 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <XCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                    {t(locale, 'Batalkan / Stok Habis', 'Cancelled / Out of Stock')}
                  </button>
                </div>
              ) : (
                <div className="mt-4">
                  <button
                    type="button"
                    onClick={onResetForNewAttempt}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                    {t(
                      locale,
                      'Siapkan Pemeriksaan Ulang untuk Sesi Baru',
                      'Re-Verify Screen for Next Session'
                    )}
                  </button>
                </div>
              )}
            </section>
          )}

          {/* 5. Measured Local Timing Metrics (PRD Section 2 & 10) */}
          <section className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900">
                {t(locale, 'Metrik Latensi Lokal Terukur', 'Measured Local Dispatch Latency')}
              </h3>
              <span className="text-xs font-mono text-slate-500">
                {t(locale, 'Jam Monotonik', 'Monotonic Clock')}
              </span>
            </div>

            {!lastTimings ? (
              <p className="mt-3 text-xs text-slate-500">
                {t(
                  locale,
                  'Belum ada pengukuran eksekusi. Validasi, siagakan (Arm), lalu tekan tombol pemicu pengguna untuk merekam latensi lokal nyata.',
                  'No dispatch measured yet. Validate, arm, and press the explicit user trigger to record real local timings.'
                )}
              </p>
            ) : (
              <div className="mt-3 divide-y divide-slate-100 text-xs">
                <div className="py-2 flex items-center justify-between gap-2">
                  <span className="text-slate-600">
                    {t(locale, 'Pemicu Pengguna -> Handler Lokal', 'User Trigger -> Local Handler')}
                  </span>
                  <span className="font-mono tabular-nums font-medium text-slate-900">
                    {lastTimings.triggerToHandlerMs.toFixed(2)} ms{' '}
                    <span className="text-slate-400">(&lt; 50 ms)</span>
                  </span>
                </div>
                <div className="py-2 flex items-center justify-between gap-2">
                  <span className="text-slate-600">
                    {t(locale, 'Persiapan Perintah Rust', 'Rust Command Preparation')}
                  </span>
                  <span className="font-mono tabular-nums font-medium text-slate-900">
                    {lastTimings.rustPrepMs.toFixed(2)} ms{' '}
                    <span className="text-slate-400">(&lt; 20 ms)</span>
                  </span>
                </div>
                <div className="py-2 flex items-center justify-between gap-2">
                  <span className="text-slate-600">
                    {t(locale, 'Putaran IPC Python <-> Rust', 'Python <-> Rust IPC Round Trip')}
                  </span>
                  <span className="font-mono tabular-nums font-medium text-slate-900">
                    {lastTimings.ipcRoundTripMs.toFixed(2)} ms
                  </span>
                </div>
                <div className="py-2 flex items-center justify-between gap-2">
                  <span className="text-slate-600">
                    {t(locale, 'Pengiriman Perintah ADB', 'ADB Command Dispatch')}
                  </span>
                  <span className="font-mono tabular-nums font-medium text-slate-900">
                    {lastTimings.adbDispatchMs.toFixed(2)} ms
                  </span>
                </div>
                <div className="pt-2.5 flex items-center justify-between gap-2 font-semibold">
                  <span className="text-slate-900">
                    {t(locale, 'Total Overhead Pengiriman Lokal', 'Total Local Dispatch Overhead')}
                  </span>
                  <span className="font-mono tabular-nums text-emerald-700">
                    {lastTimings.totalLocalDispatchMs.toFixed(2)} ms
                  </span>
                </div>
              </div>
            )}

            <p className="mt-3 pt-3 border-t border-slate-100 text-[11px] text-slate-500">
              {t(
                locale,
                'Catatan PRD Bagian 2.1: Respons UI Shopee dan konfirmasi pesanan server tidak memiliki jaminan waktu sub-detik karena bergantung pada jaringan, stok, dan server Shopee.',
                'PRD Section 2.1 note: Visible Shopee UI response and server order confirmation carry no sub-second guarantee; they depend on network, stock, and Shopee servers.'
              )}
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
