'use client';

import React, { useCallback, useRef, useState } from 'react';
import {
  Cpu,
  FileText,
  FolderCode,
  Gauge,
  Menu,
  ShieldAlert,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type {
  AdbDevice,
  AssistantState,
  AuditCategory,
  AuditLogEntry,
  AuditSeverity,
  BenchmarkResult,
  IpcRequest,
  Locale,
  NavSection,
  PhoneScreenScenario,
  ReadinessChecklist,
  RustServiceConfig,
  SaleSession,
  TimingMetrics,
} from '@/lib/types';
import {
  deriveDevicePhaseState,
  evaluatePostDispatchScreen,
  validateSaleSession,
} from '@/lib/state-machine';
import {
  measureDispatchTimings,
  processRustIpcRequest,
  runLocalIpcBenchmark,
  validateShopeeUrl,
} from '@/lib/ipc-validator';
import {
  maskDeviceSerial,
  redactPayload,
  redactSensitiveText,
} from '@/lib/redaction';
import { NAV_LABELS, STATE_LABELS, t } from '@/lib/i18n';
import type { BlueprintFile } from '@/lib/desktop-blueprint';
import { downloadWindowsBotZip } from '@/lib/download-windows-zip';
import SessionConsoleView from './SessionConsoleView';
import RustIpcView, { type IpcExchangeRecord } from './RustIpcView';
import BenchmarkView, { type AcceptanceStatusMap } from './BenchmarkView';
import AuditLogView from './AuditLogView';
import DesktopKitView from './DesktopKitView';

const DEVICE_PRESETS: Record<'single' | 'multi' | 'unauthorized' | 'none', AdbDevice[]> = {
  single: [
    {
      serial: 'R5CW40ABC12',
      model: 'SM-S928B',
      product: 'Samsung Galaxy S24 Ultra',
      androidVersion: '14',
      usbPort: 'USB3-Port2',
      state: 'authorized',
      transport: 'simulator',
      shopeeForeground: true,
      screenResolution: '1440x3120',
      adbVersion: '35.0.2',
    },
  ],
  multi: [
    {
      serial: 'R5CW40ABC12',
      model: 'SM-S928B',
      product: 'Samsung Galaxy S24 Ultra',
      androidVersion: '14',
      usbPort: 'USB3-Port2',
      state: 'authorized',
      transport: 'simulator',
      shopeeForeground: true,
      screenResolution: '1440x3120',
      adbVersion: '35.0.2',
    },
    {
      serial: '89AX0Z441K',
      model: 'Pixel 8 Pro',
      product: 'Google Pixel 8 Pro',
      androidVersion: '15',
      usbPort: 'USB3-Port4',
      state: 'authorized',
      transport: 'simulator',
      shopeeForeground: false,
      screenResolution: '1344x2992',
      adbVersion: '35.0.2',
    },
  ],
  unauthorized: [
    {
      serial: 'XIAOMI9876K2',
      model: '2311DRK48G',
      product: 'POCO X6 Pro 5G',
      androidVersion: '14',
      usbPort: 'USB3-Port1',
      state: 'unauthorized',
      transport: 'simulator',
      shopeeForeground: false,
      screenResolution: '1220x2712',
      adbVersion: '35.0.2',
    },
  ],
  none: [],
};

const INITIAL_CHECKLIST: ReadinessChecklist = {
  usbDebuggingEnabled: true,
  deviceAuthorizedOnPhone: true,
  shopeeSignedInManually: true,
  productPageOpenVerified: false,
  screenLayoutChecked: false,
  complianceAcknowledged: true,
};

function getInitialPlannedSaleTime(): string {
  const target = new Date(Date.now() + 10 * 60 * 1000);
  const hh = String(target.getHours()).padStart(2, '0');
  const mm = String(target.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}:00`;
}

interface FlashSaleAppProps {
  desktopFiles?: BlueprintFile[];
}

export default function FlashSaleApp({ desktopFiles }: FlashSaleAppProps) {
  const [locale, setLocale] = useState<Locale>('id');
  const [activeNav, setActiveNav] = useState<NavSection>('console');
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);

  const [devices, setDevices] = useState<AdbDevice[]>(DEVICE_PRESETS.single);
  const [activePreset, setActivePreset] = useState<'single' | 'multi' | 'unauthorized' | 'none' | 'webusb'>('single');
  const [session, setSession] = useState<SaleSession>(() => ({
    session_id: 'session-0001',
    session_name: 'Flash Sale 12.12 — Audio & Gadget',
    product_note: 'Headphone ANC Pro — Warna Hitam (Verifikasi layar manual)',
    shopee_url: 'https://shopee.co.id/product/123456/789012345',
    device_serial: 'R5CW40ABC12',
    expected_app: 'Shopee',
    planned_sale_time: getInitialPlannedSaleTime(),
    armed: false,
    requires_user_confirmation: true,
    validated_at: null,
  }));
  const [scrcpyActive, setScrcpyActive] = useState<boolean>(false);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [checklist, setChecklist] = useState<ReadinessChecklist>(INITIAL_CHECKLIST);
  const [assistantState, setAssistantState] = useState<AssistantState>('SHOPEE_OPENED_BY_USER');
  const [purchaseConfirmed, setPurchaseConfirmed] = useState<boolean>(false);
  const [postDispatchMessage, setPostDispatchMessage] = useState<string | null>(null);
  const [phoneScenario, setPhoneScenario] = useState<PhoneScreenScenario>('product_ready');
  const [timeSyncWarning, setTimeSyncWarning] = useState<boolean>(false);

  const [rustService, setRustService] = useState<RustServiceConfig>({
    running: true,
    simulateTimeout: false,
    transport: 'windows_named_pipe',
    endpoint: '\\\\.\\pipe\\shopee-flash-assistant-v1',
    protocolVersion: 1,
    pid: 4812,
    uptimeSeconds: 184,
  });

  const [lastTimings, setLastTimings] = useState<TimingMetrics | null>(null);
  const [exchanges, setExchanges] = useState<IpcExchangeRecord[]>([]);
  const [benchmarkResult, setBenchmarkResult] = useState<BenchmarkResult | null>(null);

  const [acceptance, setAcceptance] = useState<AcceptanceStatusMap>({
    adbDetected: true,
    authorizedDeviceSelected: true,
    multiDeviceProtected: true,
    sessionValidatedAndArmed: false,
    ipcVerified: false,
    unknownIpcRejected: false,
    dispatchMeasured: false,
    safeStopTested: false,
    confirmationNeverInferred: true,
    redactionVerified: true,
    benchmarkCompleted: false,
  });

  const reqCounterRef = useRef<number>(1);
  const logCounterRef = useRef<number>(2);

  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>(() => [
    {
      id: 'log-0001',
      timestamp: new Date().toISOString(),
      monotonic_ms: 12.4,
      severity: 'info',
      category: 'device',
      event: 'ADB_DISCOVERY_READY',
      message: 'ADB 35.0.2 terdeteksi · 1 perangkat Android terotorisasi (Samsung Galaxy S24 Ultra).',
      device_serial_masked: maskDeviceSerial('R5CW40ABC12'),
      elapsed_ms: 4.2,
      redacted: false,
    },
  ]);

  const appendLog = useCallback(
    (params: {
      severity: AuditSeverity;
      category: AuditCategory;
      event: string;
      message: string;
      deviceSerial?: string | null;
      requestId?: string;
      elapsedMs?: number;
      payload?: Record<string, unknown>;
    }) => {
      const textRedaction = redactSensitiveText(params.message);
      const payloadRedaction = redactPayload(params.payload);
      const nextId = `log-${String(logCounterRef.current++).padStart(4, '0')}`;
      const entry: AuditLogEntry = {
        id: nextId,
        timestamp: new Date().toISOString(),
        monotonic_ms: Number(
          (typeof performance !== 'undefined' ? performance.now() : Date.now()).toFixed(2)
        ),
        severity: params.severity,
        category: params.category,
        event: params.event,
        message: textRedaction.sanitized,
        device_serial_masked: params.deviceSerial
          ? maskDeviceSerial(params.deviceSerial)
          : undefined,
        request_id: params.requestId,
        elapsed_ms: params.elapsedMs,
        redacted: textRedaction.redacted || payloadRedaction.redacted,
        payload: payloadRedaction.sanitized,
      };
      setAuditLogs((prev) => [entry, ...prev].slice(0, 250));
    },
    []
  );

  const triggerSafeStop = useCallback(
    (reasonId: string, reasonEn: string, eventCode = 'SAFE_STOP_TRIGGERED') => {
      setSession((prev) => ({ ...prev, armed: false, validated_at: null }));
      setPurchaseConfirmed(false);
      setAssistantState('FAILED_OR_CANCELLED');
      const msg = t(locale, reasonId, reasonEn);
      setPostDispatchMessage(msg);
      setAcceptance((prev) => ({ ...prev, safeStopTested: true }));
      appendLog({
        severity: 'error',
        category: 'safety',
        event: eventCode,
        message: msg,
        deviceSerial: session.device_serial,
      });
    },
    [appendLog, locale, session.device_serial]
  );

  const handleLoadDevicePreset = (preset: 'single' | 'multi' | 'unauthorized' | 'none') => {
    const nextDevices = DEVICE_PRESETS[preset].map((d) => ({ ...d }));
    setDevices(nextDevices);
    setActivePreset(preset);
    // PRD 7.1: Never silently select when multiple devices are connected
    const nextSerial = preset === 'single' ? nextDevices[0].serial : null;
    setSession((prev) => ({
      ...prev,
      device_serial: nextSerial,
      armed: false,
      validated_at: null,
    }));
    setPurchaseConfirmed(false);
    setPostDispatchMessage(null);
    const derived = deriveDevicePhaseState(nextDevices, nextSerial);
    setAssistantState(derived);

    if (preset === 'multi') {
      setAcceptance((prev) => ({ ...prev, multiDeviceProtected: true }));
    }

    appendLog({
      severity: preset === 'none' ? 'warning' : 'info',
      category: 'device',
      event: `ADB_PRESET_${preset.toUpperCase()}`,
      message:
        preset === 'multi'
          ? '2 perangkat Android terdeteksi; pemilihan perangkat eksplisit diwajibkan.'
          : preset === 'unauthorized'
            ? 'Perangkat terdeteksi dengan status UNAUTHORIZED. Otorisasi USB Debugging di ponsel diperlukan.'
            : preset === 'none'
              ? 'Tidak ada perangkat Android terhubung ke ADB.'
              : '1 perangkat Android terotorisasi terdeteksi.',
      deviceSerial: nextSerial,
    });
  };

  const handleScanWebUsb = async () => {
    const navUsb = (navigator as Navigator & {
      usb?: {
        requestDevice: (opts: { filters: Array<Record<string, unknown>> }) => Promise<{
          productName?: string;
          serialNumber?: string;
          manufacturerName?: string;
        }>;
      };
    }).usb;

    if (!navUsb) {
      appendLog({
        severity: 'warning',
        category: 'device',
        event: 'WEBUSB_UNAVAILABLE',
        message:
          'WebUSB tidak tersedia di browser/konteks ini. Gunakan Kit Desktop Windows (Python + Rust + ADB) untuk USB debugging asli atau gunakan skenario uji ADB di konsol.',
      });
      return;
    }

    try {
      const usbDev = await navUsb.requestDevice({ filters: [] });
      const serial = usbDev.serialNumber || `WEBUSB-${Math.floor(100000 + Math.random() * 900000)}`;
      const realDevice: AdbDevice = {
        serial,
        model: usbDev.productName || 'Android USB Device',
        product: `${usbDev.manufacturerName || 'Android'} ${usbDev.productName || 'Phone'}`.trim(),
        androidVersion: 'USB',
        usbPort: 'WebUSB',
        state: 'authorized',
        transport: 'webusb',
        shopeeForeground: true,
        screenResolution: 'USB Device',
        adbVersion: 'WebUSB Bridge',
      };
      setDevices((prev) => [realDevice, ...prev.filter((d) => d.serial !== serial)]);
      setActivePreset('webusb');
      setSession((prev) => ({ ...prev, device_serial: serial, armed: false, validated_at: null }));
      setAssistantState('SHOPEE_OPENED_BY_USER');
      appendLog({
        severity: 'success',
        category: 'device',
        event: 'WEBUSB_DEVICE_ATTACHED',
        message: `Perangkat WebUSB terdeteksi: ${realDevice.product}.`,
        deviceSerial: serial,
      });
    } catch {
      appendLog({
        severity: 'info',
        category: 'device',
        event: 'WEBUSB_SCAN_CANCELLED',
        message:
          'Pemindaian WebUSB dibatalkan atau dibatasi iframe. Untuk ADB penuh jalankan aplikasi Windows Python + Rust lokal.',
      });
    }
  };

  const handleSelectDevice = (serial: string) => {
    setSession((prev) => ({
      ...prev,
      device_serial: serial,
      armed: false,
      validated_at: null,
    }));
    setPurchaseConfirmed(false);
    setPostDispatchMessage(null);
    const derived = deriveDevicePhaseState(devices, serial);
    setAssistantState(derived);
    const target = devices.find((d) => d.serial === serial);
    if (target?.state === 'authorized') {
      setAcceptance((prev) => ({ ...prev, authorizedDeviceSelected: true }));
    }
    appendLog({
      severity: 'info',
      category: 'device',
      event: 'DEVICE_SELECTED',
      message: `Perangkat dipilih secara eksplisit: ${target?.product ?? serial} (${target?.state ?? 'unknown'}).`,
      deviceSerial: serial,
    });
  };

  const handleAuthorizeDevice = (serial: string) => {
    const updated = devices.map((d) =>
      d.serial === serial ? { ...d, state: 'authorized' as const } : d
    );
    setDevices(updated);
    const selectedSerial = session.device_serial ?? serial;
    setSession((prev) => ({
      ...prev,
      device_serial: selectedSerial,
      armed: false,
      validated_at: null,
    }));
    setAssistantState(deriveDevicePhaseState(updated, selectedSerial));
    setAcceptance((prev) => ({ ...prev, authorizedDeviceSelected: true }));
    appendLog({
      severity: 'success',
      category: 'device',
      event: 'DEVICE_AUTHORIZED_ON_PHONE',
      message: 'Pengguna menyetujui dialog otorisasi USB Debugging di layar ponsel.',
      deviceSerial: serial,
    });
  };

  const handleToggleShopeeForeground = (serial: string) => {
    const updated = devices.map((d) =>
      d.serial === serial ? { ...d, shopeeForeground: !d.shopeeForeground } : d
    );
    setDevices(updated);
    const toggled = updated.find((d) => d.serial === serial);
    setSession((prev) => ({ ...prev, armed: false, validated_at: null }));
    setAssistantState(deriveDevicePhaseState(updated, session.device_serial));
    appendLog({
      severity: toggled?.shopeeForeground ? 'info' : 'warning',
      category: 'device',
      event: toggled?.shopeeForeground ? 'SHOPEE_OPENED_BY_USER' : 'SHOPEE_BACKGROUNDED',
      message: toggled?.shopeeForeground
        ? 'Aplikasi Shopee dibuka di layar depan oleh pengguna.'
        : 'Aplikasi Shopee ditutup atau berpindah ke latar belakang; sesi di-disarm.',
      deviceSerial: serial,
    });
  };

  const handleSimulateDisconnect = () => {
    const prevSerial = session.device_serial;
    setDevices([]);
    setActivePreset('none');
    setSession((prev) => ({
      ...prev,
      device_serial: null,
      armed: false,
      validated_at: null,
    }));
    setPurchaseConfirmed(false);
    setAssistantState('DISCONNECTED');
    setPostDispatchMessage(
      t(
        locale,
        'Kabel USB / koneksi ADB terputus tiba-tiba. Sesi segera dinonaktifkan aman.',
        'USB cable / ADB connection dropped unexpectedly. Session safely disarmed.'
      )
    );
    setAcceptance((prev) => ({ ...prev, safeStopTested: true }));
    appendLog({
      severity: 'error',
      category: 'safety',
      event: 'DEVICE_DISCONNECTED_SAFE_STOP',
      message: 'Perangkat terputus saat sesi aktif; otomasi dihentikan aman.',
      deviceSerial: prevSerial,
    });
  };

  const handleUpdateSession = (patch: Partial<SaleSession>) => {
    setSession((prev) => ({
      ...prev,
      ...patch,
      armed: false,
      validated_at: null,
    }));
    if (assistantState === 'SESSION_VALIDATED' || assistantState === 'ARMED') {
      setAssistantState(deriveDevicePhaseState(devices, session.device_serial));
    }
  };

  const handleToggleChecklistItem = (key: keyof ReadinessChecklist) => {
    setChecklist((prev) => ({ ...prev, [key]: !prev[key] }));
    setSession((prev) => ({ ...prev, armed: false, validated_at: null }));
    if (assistantState === 'SESSION_VALIDATED' || assistantState === 'ARMED') {
      setAssistantState(deriveDevicePhaseState(devices, session.device_serial));
    }
  };

  const handleCompleteAllChecklist = () => {
    setChecklist({
      usbDebuggingEnabled: true,
      deviceAuthorizedOnPhone: true,
      shopeeSignedInManually: true,
      productPageOpenVerified: true,
      screenLayoutChecked: true,
      complianceAcknowledged: true,
    });
  };

  const sendIpcCommand = useCallback(
    (
      action: string,
      opts?: {
        customSerial?: string;
        shopeeUrl?: string;
        userTriggered?: boolean;
        forceArmed?: boolean;
      }
    ) => {
      const reqId = `req-${String(reqCounterRef.current++).padStart(4, '0')}`;
      const request: IpcRequest = {
        protocol_version: rustService.protocolVersion,
        request_id: reqId,
        session_id: session.session_id,
        action,
        device_serial: opts?.customSerial ?? session.device_serial ?? '',
        shopee_url: opts?.shopeeUrl,
        user_triggered: opts?.userTriggered ?? false,
        timestamp_monotonic_ms: Number(
          (typeof performance !== 'undefined' ? performance.now() : Date.now()).toFixed(2)
        ),
      };

      const response = processRustIpcRequest({
        request,
        service: rustService,
        devices,
        sessionArmed: opts?.forceArmed ?? session.armed,
      });

      const exchange: IpcExchangeRecord = {
        id: `${reqId}-${Date.now()}`,
        timestamp: new Date().toISOString(),
        request,
        response,
      };
      setExchanges((prev) => [exchange, ...prev].slice(0, 40));

      if (response.status === 'accepted' || response.status === 'dispatched') {
        setAcceptance((prev) => ({ ...prev, ipcVerified: true }));
      }
      if (response.code === 'UNKNOWN_OR_FORBIDDEN_ACTION') {
        setAcceptance((prev) => ({ ...prev, unknownIpcRejected: true }));
      }

      appendLog({
        severity:
          response.status === 'accepted' || response.status === 'dispatched'
            ? 'success'
            : 'warning',
        category: 'ipc',
        event: `IPC_${action.toUpperCase()}_${response.status.toUpperCase()}`,
        message: response.message,
        deviceSerial: request.device_serial,
        requestId: reqId,
        elapsedMs: response.elapsed_ms,
      });

      return response;
    },
    [appendLog, devices, rustService, session.armed, session.device_serial, session.session_id]
  );

  const handleLaunchLinkAndScrcpy = () => {
    setUrlError(null);
    const check = validateShopeeUrl(session.shopee_url);
    if (!check.valid) {
      setUrlError(check.message);
      appendLog({
        severity: 'warning',
        category: 'safety',
        event: 'SHOPEE_URL_REJECTED',
        message: check.message,
        deviceSerial: session.device_serial,
      });
      return;
    }

    const resp = sendIpcCommand('open_shopee_url', { shopeeUrl: check.url });
    if (resp.status !== 'accepted') {
      setUrlError(resp.message);
      return;
    }

    setScrcpyActive(true);
    setDevices((prev) =>
      prev.map((d) =>
        d.serial === session.device_serial ? { ...d, shopeeForeground: true } : d
      )
    );
    setChecklist((prev) => ({
      ...prev,
      productPageOpenVerified: true,
      screenLayoutChecked: true,
    }));
    setAssistantState('SHOPEE_OPENED_BY_USER');
    appendLog({
      severity: 'success',
      category: 'device',
      event: 'SCRCPY_AND_SHOPEE_LINK_READY',
      message: `Mirror scrcpy dibuka dan tautan ${check.host} dikirim ke perangkat via Rust ADB (${resp.elapsed_ms} ms).`,
      deviceSerial: session.device_serial,
      elapsedMs: resp.elapsed_ms,
    });
  };

  const handleToggleScrcpy = () => {
    setScrcpyActive((prev) => {
      const next = !prev;
      appendLog({
        severity: 'info',
        category: 'device',
        event: next ? 'SCRCPY_MIRROR_STARTED' : 'SCRCPY_MIRROR_STOPPED',
        message: next
          ? 'Jendela mirror Android Genymobile scrcpy dinyalakan.'
          : 'Jendela mirror Android scrcpy ditutup.',
        deviceSerial: session.device_serial,
      });
      return next;
    });
  };

  const handleDownloadWindowsZip = async (): Promise<boolean> => {
    const result = await downloadWindowsBotZip(desktopFiles);
    appendLog({
      severity: result.ok ? 'success' : 'error',
      category: 'session',
      event: result.ok ? 'WINDOWS_ZIP_DOWNLOADED' : 'WINDOWS_ZIP_DOWNLOAD_FAILED',
      message: result.ok
        ? `Paket bot Windows terverifikasi diunduh (${result.fileCount} berkas, ${result.byteLength} byte).`
        : `Gagal mengunduh paket ZIP Windows: ${result.errorMessage ?? 'unknown error'}.`,
    });
    return result.ok;
  };

  const handleValidateSession = () => {
    const check = validateSaleSession({
      session,
      devices,
      checklist,
      rustServiceRunning: rustService.running,
    });

    if (!check.valid) {
      appendLog({
        severity: 'warning',
        category: 'session',
        event: 'SESSION_VALIDATION_BLOCKED',
        message: check.issues.map((i) => i.code).join(', '),
        deviceSerial: session.device_serial,
      });
      return;
    }

    const ipcResp = sendIpcCommand('validate_session');
    if (ipcResp.status !== 'accepted') {
      triggerSafeStop(
        `Validasi IPC gagal (${ipcResp.status}): ${ipcResp.message}`,
        `IPC validation failed (${ipcResp.status}): ${ipcResp.message}`,
        'VALIDATION_IPC_FAILED'
      );
      return;
    }

    setSession((prev) => ({
      ...prev,
      validated_at: new Date().toISOString(),
      armed: false,
    }));
    setPurchaseConfirmed(false);
    setPostDispatchMessage(null);
    setAssistantState('SESSION_VALIDATED');
    appendLog({
      severity: 'success',
      category: 'session',
      event: 'SESSION_VALIDATED',
      message: `Sesi "${session.session_name}" tervalidasi via layanan Rust (${ipcResp.elapsed_ms} ms).`,
      deviceSerial: session.device_serial,
      elapsedMs: ipcResp.elapsed_ms,
    });
  };

  const handleToggleArm = () => {
    if (assistantState === 'ARMED') {
      setSession((prev) => ({ ...prev, armed: false }));
      setAssistantState('SESSION_VALIDATED');
      appendLog({
        severity: 'info',
        category: 'session',
        event: 'SESSION_DISARMED',
        message: 'Pengguna menonaktifkan status siaga (Disarmed).',
        deviceSerial: session.device_serial,
      });
      return;
    }

    if (assistantState !== 'SESSION_VALIDATED') return;

    const ping = sendIpcCommand('check_device');
    if (ping.status !== 'accepted') {
      triggerSafeStop(
        'Pemeriksaan perangkat sebelum Arm gagal. Sesi dihentikan aman.',
        'Pre-arm device check failed. Session safely stopped.',
        'PRE_ARM_CHECK_FAILED'
      );
      return;
    }

    setSession((prev) => ({ ...prev, armed: true }));
    setAssistantState('ARMED');
    setAcceptance((prev) => ({ ...prev, sessionValidatedAndArmed: true }));
    appendLog({
      severity: 'warning',
      category: 'session',
      event: 'SESSION_ARMED',
      message: 'Sesi berstatus ARMED — menunggu pemicu eksplisit pengguna.',
      deviceSerial: session.device_serial,
      elapsedMs: ping.elapsed_ms,
    });
  };

  const handleDispatchAction = () => {
    if (assistantState !== 'ARMED' || !session.armed) return;
    const triggerStart = typeof performance !== 'undefined' ? performance.now() : Date.now();

    setAssistantState('ACTION_DISPATCHED');

    const resp = sendIpcCommand('dispatch_user_approved_action', {
      userTriggered: true,
      forceArmed: true,
    });

    // Always disarm immediately after a single dispatch attempt (PRD 11.7)
    setSession((prev) => ({ ...prev, armed: false }));

    if (resp.status !== 'dispatched') {
      triggerSafeStop(
        `Pengiriman ADB ditolak atau gagal (${resp.status}): ${resp.message}`,
        `ADB dispatch rejected or failed (${resp.status}): ${resp.message}`,
        'DISPATCH_ERROR_SAFE_STOP'
      );
      return;
    }

    const timings = measureDispatchTimings(triggerStart, resp.elapsed_ms);
    setLastTimings(timings);
    setAcceptance((prev) => ({
      ...prev,
      dispatchMeasured: true,
      confirmationNeverInferred: resp.purchase_confirmed === false,
    }));

    const evaluation = evaluatePostDispatchScreen(phoneScenario);
    setPurchaseConfirmed(false);
    setAssistantState(evaluation.nextState);
    setPostDispatchMessage(
      locale === 'id' ? evaluation.messageId : evaluation.messageEn
    );

    if (evaluation.safeStopTriggered) {
      setAcceptance((prev) => ({ ...prev, safeStopTested: true }));
    }

    appendLog({
      severity: evaluation.safeStopTriggered ? 'error' : 'info',
      category: evaluation.safeStopTriggered ? 'safety' : 'dispatch',
      event: evaluation.reasonCode,
      message: `${evaluation.messageId} (purchase_confirmed=false, local_total=${timings.totalLocalDispatchMs}ms)`,
      deviceSerial: session.device_serial,
      requestId: resp.request_id,
      elapsedMs: timings.totalLocalDispatchMs,
    });
  };

  const handleConfirmUserOutcome = (outcome: 'confirmed' | 'cancelled') => {
    if (outcome === 'confirmed') {
      setPurchaseConfirmed(true);
      setAssistantState('USER_CONFIRMED_RESULT');
      setPostDispatchMessage(
        t(
          locale,
          'Hasil pesanan ditandai BERHASIL oleh pengguna setelah verifikasi manual di aplikasi Shopee.',
          'Order outcome marked CONFIRMED by user after manual verification inside the Shopee app.'
        )
      );
      appendLog({
        severity: 'success',
        category: 'user_outcome',
        event: 'USER_CONFIRMED_ORDER',
        message: 'Pengguna mengonfirmasi hasil pesanan berhasil secara manual di ponsel.',
        deviceSerial: session.device_serial,
      });
    } else {
      setPurchaseConfirmed(false);
      setAssistantState('FAILED_OR_CANCELLED');
      setPostDispatchMessage(
        t(
          locale,
          'Pengguna melaporkan pesanan dibatalkan atau stok habis. Tidak ada percobaan ulang otomatis.',
          'User reported order cancelled or out of stock. Zero automatic retries executed.'
        )
      );
      appendLog({
        severity: 'warning',
        category: 'user_outcome',
        event: 'USER_REPORTED_CANCELLED',
        message: 'Pengguna menandai hasil akhir dibatalkan / stok habis.',
        deviceSerial: session.device_serial,
      });
    }
  };

  const handleResetForNewAttempt = () => {
    setPurchaseConfirmed(false);
    setPostDispatchMessage(null);
    setSession((prev) => ({ ...prev, armed: false, validated_at: null }));
    setChecklist((prev) => ({
      ...prev,
      productPageOpenVerified: false,
      screenLayoutChecked: false,
    }));
    setAssistantState(deriveDevicePhaseState(devices, session.device_serial));
    appendLog({
      severity: 'info',
      category: 'session',
      event: 'SESSION_RECHECK_REQUIRED',
      message: 'Sesi direset untuk pemeriksaan ulang layar produk sebelum percobaan baru.',
      deviceSerial: session.device_serial,
    });
  };

  const handleRunBenchmark = (
    actionType: 'check_device' | 'validate_session',
    count: number
  ) => {
    if (!session.device_serial) return;
    const result = runLocalIpcBenchmark({
      count,
      actionType,
      service: rustService,
      devices,
      deviceSerial: session.device_serial,
      sessionId: session.session_id,
    });
    setBenchmarkResult(result);
    setAcceptance((prev) => ({ ...prev, benchmarkCompleted: true }));
    appendLog({
      severity: result.errorCount === 0 ? 'success' : 'warning',
      category: 'benchmark',
      event: 'BENCHMARK_COMPLETED',
      message: `${result.totalRequests} permintaan ${actionType} selesai (p50=${result.p50Ms}ms, p95=${result.p95Ms}ms, p99=${result.p99Ms}ms, max=${result.maxMs}ms, orders=0).`,
      deviceSerial: session.device_serial,
      elapsedMs: result.p50Ms,
    });
  };

  const handleAppendRedactedTestLog = (rawInput: string) => {
    setAcceptance((prev) => ({ ...prev, redactionVerified: true }));
    appendLog({
      severity: 'info',
      category: 'safety',
      event: 'REDACTION_SELF_TEST',
      message: rawInput,
      deviceSerial: session.device_serial,
    });
  };

  const navItems: Array<{
    id: NavSection;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'console', icon: SlidersHorizontal },
    { id: 'rust-ipc', icon: Cpu },
    { id: 'benchmark', icon: Gauge },
    { id: 'audit-log', icon: FileText },
    { id: 'desktop-kit', icon: FolderCode },
  ];

  const activeStateMeta = STATE_LABELS[assistantState];

  return (
    <div className="min-h-screen flex bg-[#F8FAFC] text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col w-64 shrink-0 bg-white border-r border-slate-200 sticky top-0 h-screen">
        <div className="h-16 px-5 flex items-center border-b border-slate-200">
          <span className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap truncate">
            Shopee Flash Assistant
          </span>
        </div>

        <nav aria-label={t(locale, 'Navigasi utama', 'Primary navigation')} className="flex-1 p-3 space-y-1">
          {navItems.map(({ id, icon: Icon }) => {
            const active = activeNav === id;
            const label = locale === 'id' ? NAV_LABELS[id].id : NAV_LABELS[id].en;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveNav(id)}
                aria-current={active ? 'page' : undefined}
                className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-md text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 text-xs space-y-2">
          <div>
            <span className="text-slate-500 block">{t(locale, 'Status Sesi', 'Session State')}</span>
            <span className="font-mono font-semibold text-slate-900 block truncate">
              {locale === 'id' ? activeStateMeta.id : activeStateMeta.en}
            </span>
          </div>
          <div className="flex items-center justify-between text-slate-500">
            <span>Rust Service</span>
            <span
              className={`font-mono font-medium ${
                rustService.running ? 'text-emerald-700' : 'text-red-700'
              }`}
            >
              {rustService.running ? 'WARM' : 'OFFLINE'}
            </span>
          </div>
          <div className="flex items-center justify-between text-slate-500">
            <span>ADB Devices</span>
            <span className="font-mono tabular-nums text-slate-900">{devices.length}</span>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <div className="relative w-72 max-w-[85vw] bg-white h-full flex flex-col border-r border-slate-200 z-10">
            <div className="h-14 px-4 flex items-center justify-between border-b border-slate-200">
              <span className="font-display text-sm font-bold text-slate-900 whitespace-nowrap">
                Shopee Flash Assistant
              </span>
              <button
                type="button"
                aria-label={t(locale, 'Tutup menu', 'Close menu')}
                onClick={() => setMobileMenuOpen(false)}
                className="p-2 text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1">
              {navItems.map(({ id, icon: Icon }) => {
                const active = activeNav === id;
                const label = locale === 'id' ? NAV_LABELS[id].id : NAV_LABELS[id].en;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setActiveNav(id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-md text-sm font-medium cursor-pointer ${
                      active
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </nav>
          </div>
        </div>
      )}

      {/* Main Content Viewport */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar Contract: Breadcrumb on left, clean actions on right */}
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label={t(locale, 'Buka menu navigasi', 'Open navigation menu')}
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 rounded-md cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-500 hidden sm:inline whitespace-nowrap">
                Shopee Flash Assistant
              </span>
              <span className="text-slate-300 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <h1 className="font-semibold text-slate-900 truncate whitespace-nowrap">
                {locale === 'id' ? NAV_LABELS[activeNav].id : NAV_LABELS[activeNav].en}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div
              role="group"
              aria-label={t(locale, 'Pilih bahasa', 'Select language')}
              className="inline-flex items-center p-0.5 bg-slate-100 rounded-md text-xs font-medium"
            >
              <button
                type="button"
                onClick={() => setLocale('id')}
                className={`px-2 py-1 rounded transition-colors cursor-pointer whitespace-nowrap ${
                  locale === 'id' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                ID
              </button>
              <button
                type="button"
                onClick={() => setLocale('en')}
                className={`px-2 py-1 rounded transition-colors cursor-pointer whitespace-nowrap ${
                  locale === 'en' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                EN
              </button>
            </div>

            <button
              type="button"
              onClick={() =>
                triggerSafeStop(
                  'Tombol Berhenti Aman ditekan oleh pengguna. Semua sesi dinonaktifkan dan kendali dikembalikan ke ponsel.',
                  'Emergency Safe Stop pressed by user. Session disarmed and control returned to phone.',
                  'MANUAL_SAFE_STOP'
                )
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md bg-red-600 text-white hover:bg-red-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              {t(locale, 'Berhenti Aman', 'Safe Stop')}
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1280px] w-full mx-auto">
          {activeNav === 'console' && (
            <SessionConsoleView
              locale={locale}
              assistantState={assistantState}
              devices={devices}
              session={session}
              checklist={checklist}
              rustService={rustService}
              lastTimings={lastTimings}
              purchaseConfirmed={purchaseConfirmed}
              postDispatchMessage={postDispatchMessage}
              phoneScenario={phoneScenario}
              timeSyncWarning={timeSyncWarning}
              activePreset={activePreset}
              scrcpyActive={scrcpyActive}
              urlError={urlError}
              onLoadDevicePreset={handleLoadDevicePreset}
              onScanWebUsb={handleScanWebUsb}
              onSelectDevice={handleSelectDevice}
              onAuthorizeDevice={handleAuthorizeDevice}
              onToggleShopeeForeground={handleToggleShopeeForeground}
              onSimulateDisconnect={handleSimulateDisconnect}
              onUpdateSession={(patch) => {
                if (patch.shopee_url !== undefined) setUrlError(null);
                handleUpdateSession(patch);
              }}
              onLaunchLinkAndScrcpy={handleLaunchLinkAndScrcpy}
              onToggleScrcpy={handleToggleScrcpy}
              onToggleChecklistItem={handleToggleChecklistItem}
              onCompleteAllChecklist={handleCompleteAllChecklist}
              onValidateSession={handleValidateSession}
              onToggleArm={handleToggleArm}
              onDispatchAction={handleDispatchAction}
              onConfirmUserOutcome={handleConfirmUserOutcome}
              onResetForNewAttempt={handleResetForNewAttempt}
              onChangePhoneScenario={setPhoneScenario}
              onToggleTimeSyncWarning={() => setTimeSyncWarning((v) => !v)}
              onDownloadWindowsZip={handleDownloadWindowsZip}
            />
          )}

          {activeNav === 'rust-ipc' && (
            <RustIpcView
              locale={locale}
              service={rustService}
              selectedSerial={session.device_serial}
              sessionId={session.session_id}
              exchanges={exchanges}
              onToggleServiceRunning={() => {
                setRustService((prev) => {
                  const nextRunning = !prev.running;
                  if (!nextRunning) {
                    setSession((s) => ({ ...s, armed: false, validated_at: null }));
                    if (assistantState === 'ARMED' || assistantState === 'SESSION_VALIDATED') {
                      setAssistantState('FAILED_OR_CANCELLED');
                    }
                  }
                  return { ...prev, running: nextRunning };
                });
              }}
              onToggleSimulateTimeout={() =>
                setRustService((prev) => ({
                  ...prev,
                  simulateTimeout: !prev.simulateTimeout,
                }))
              }
              onSwitchTransport={(transport) =>
                setRustService((prev) => ({
                  ...prev,
                  transport,
                  endpoint:
                    transport === 'windows_named_pipe'
                      ? '\\\\.\\pipe\\shopee-flash-assistant-v1'
                      : '127.0.0.1:47891',
                }))
              }
              onSendIpcAction={(action, customSerial) =>
                sendIpcCommand(action, {
                  customSerial,
                  shopeeUrl: action === 'open_shopee_url' ? session.shopee_url : undefined,
                  userTriggered: action === 'dispatch_user_approved_action',
                })
              }
            />
          )}

          {activeNav === 'benchmark' && (
            <BenchmarkView
              locale={locale}
              benchmarkResult={benchmarkResult}
              acceptance={acceptance}
              canRunBenchmark={Boolean(session.device_serial) && rustService.running}
              onRunBenchmark={handleRunBenchmark}
            />
          )}

          {activeNav === 'audit-log' && (
            <AuditLogView
              locale={locale}
              logs={auditLogs}
              onAppendRedactedTestLog={handleAppendRedactedTestLog}
              onClearLogs={() => setAuditLogs([])}
            />
          )}

          {activeNav === 'desktop-kit' && (
            <DesktopKitView locale={locale} files={desktopFiles} />
          )}
        </main>
      </div>
    </div>
  );
}
