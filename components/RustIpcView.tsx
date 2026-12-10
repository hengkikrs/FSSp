'use client';

import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Power,
  Send,
  ShieldAlert,
  TimerOff,
} from 'lucide-react';
import type {
  IpcRequest,
  IpcResponse,
  Locale,
  RustServiceConfig,
} from '@/lib/types';
import { ALLOWLISTED_IPC_ACTIONS } from '@/lib/ipc-validator';
import { t } from '@/lib/i18n';

export interface IpcExchangeRecord {
  id: string;
  timestamp: string;
  request: IpcRequest;
  response: IpcResponse;
}

interface RustIpcViewProps {
  locale: Locale;
  service: RustServiceConfig;
  selectedSerial: string | null;
  sessionId: string;
  exchanges: IpcExchangeRecord[];
  onToggleServiceRunning: () => void;
  onToggleSimulateTimeout: () => void;
  onSwitchTransport: (transport: 'windows_named_pipe' | 'localhost_tcp') => void;
  onSendIpcAction: (action: string, customSerial?: string) => void;
}

export default function RustIpcView({
  locale,
  service,
  selectedSerial,
  sessionId,
  exchanges,
  onToggleServiceRunning,
  onToggleSimulateTimeout,
  onSwitchTransport,
  onSendIpcAction,
}: RustIpcViewProps) {
  const [customAction, setCustomAction] = useState<string>('check_device');
  const [customSerial, setCustomSerial] = useState<string>('');
  const latest = exchanges[0] ?? null;

  const forbiddenSamples = [
    { action: 'shell_exec', descId: 'Perintah shell bebas (ditolak)', descEn: 'Arbitrary shell exec (rejected)' },
    { action: 'bypass_captcha', descId: 'Lewati CAPTCHA (ditolak)', descEn: 'CAPTCHA bypass (rejected)' },
    { action: 'auto_pay', descId: 'Otomasi pembayaran (ditolak)', descEn: 'Automated payment (rejected)' },
  ];

  return (
    <div className="space-y-6">
      {/* Persistent Rust Daemon Status & Controls */}
      <section className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-200">
          <div>
            <div className="flex items-center gap-2">
              <Cpu className="w-4 h-4 text-slate-600 shrink-0" aria-hidden="true" />
              <h2 className="text-base font-semibold text-slate-900">
                {t(locale, 'Layanan Eksekusi Lokal Rust (Persisten)', 'Persistent Local Rust Execution Service')}
              </h2>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              {t(
                locale,
                'Pratinjau web ini mensimulasikan protokol IPC v1 di TypeScript karena sandbox browser tidak memiliki compiler Rust/USB ADB. Kode Rust asli tersedia di direktori shopee-flash-assistant/rust-executor/ (lihat tab Kode Desktop Windows).',
                'This web preview simulates IPC protocol v1 in TypeScript because the browser sandbox has no Rust compiler or USB ADB. Real Rust source files live in shopee-flash-assistant/rust-executor/ (see Windows Desktop Kit tab).'
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onToggleServiceRunning}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                service.running
                  ? 'border-red-200 bg-white text-red-700 hover:bg-red-50'
                  : 'border-emerald-700 bg-emerald-700 text-white hover:bg-emerald-800'
              }`}
            >
              <Power className="w-3.5 h-3.5" aria-hidden="true" />
              {service.running
                ? t(locale, 'Hentikan Layanan (Uji Fault)', 'Stop Service (Fault Test)')
                : t(locale, 'Nyalakan Layanan Rust', 'Start Rust Service')}
            </button>

            <button
              type="button"
              onClick={onToggleSimulateTimeout}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                service.simulateTimeout
                  ? 'border-amber-300 bg-amber-50 text-amber-900'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <TimerOff className="w-3.5 h-3.5" aria-hidden="true" />
              {service.simulateTimeout
                ? t(locale, 'Timeout 1500ms: AKTIF', '1500ms Timeout: ON')
                : t(locale, 'Simulasi Timeout IPC', 'Simulate IPC Timeout')}
            </button>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          <div>
            <span className="text-slate-500 block">{t(locale, 'Status Proses', 'Process State')}</span>
            <span
              className={`mt-0.5 block font-mono font-semibold ${
                service.running ? 'text-emerald-700' : 'text-red-700'
              }`}
            >
              {service.running
                ? t(locale, `AKTIF (WARM · PID ${service.pid})`, `RUNNING (WARM · PID ${service.pid})`)
                : t(locale, 'TERHENTI (OFFLINE)', 'STOPPED (OFFLINE)')}
            </span>
          </div>
          <div>
            <span className="text-slate-500 block">{t(locale, 'Versi Protokol IPC', 'IPC Protocol Version')}</span>
            <span className="mt-0.5 block font-mono font-medium text-slate-900 tabular-nums">
              protocol_version: {service.protocolVersion}
            </span>
          </div>
          <div>
            <span className="text-slate-500 block">{t(locale, 'Endpoint Lokal', 'Local Endpoint')}</span>
            <span className="mt-0.5 block font-mono text-slate-900 truncate" title={service.endpoint}>
              {service.endpoint}
            </span>
          </div>
          <div>
            <span className="text-slate-500 block mb-1">{t(locale, 'Saluran Transportasi', 'Transport Channel')}</span>
            <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
              <button
                type="button"
                onClick={() => onSwitchTransport('windows_named_pipe')}
                className={`px-2 py-1 rounded text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  service.transport === 'windows_named_pipe'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Named Pipe
              </button>
              <button
                type="button"
                onClick={() => onSwitchTransport('localhost_tcp')}
                className={`px-2 py-1 rounded text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  service.transport === 'localhost_tcp'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Localhost TCP
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Allowlist & Security Tester + JSON Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-5">
          <h3 className="text-sm font-semibold text-slate-900">
            {t(locale, 'Penguji Allowlist & Validasi Keamanan IPC', 'IPC Allowlist & Security Validation Tester')}
          </h3>
          <p className="mt-1 text-xs text-slate-500">
            {t(
              locale,
              'Rust hanya menerima 5 aksi allowlist resmi (termasuk open_shopee_url untuk domain Shopee tervalidasi). Aksi tak dikenal atau serial berbahaya langsung ditolak.',
              'Rust only permits the 5 allowlisted actions (including open_shopee_url for validated Shopee domains). Unknown actions or malformed serials are rejected immediately.'
            )}
          </p>

          <div className="mt-4">
            <div className="text-xs font-medium text-slate-700 mb-2">
              {t(locale, 'Aksi Diizinkan (Allowlist)', 'Allowlisted Actions')}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {ALLOWLISTED_IPC_ACTIONS.map((action) => (
                <button
                  key={action}
                  type="button"
                  onClick={() => onSendIpcAction(action)}
                  className="flex items-center justify-between gap-2 px-3 py-2 text-xs font-mono bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md text-slate-900 transition-colors cursor-pointer"
                >
                  <span className="truncate">{action}</span>
                  <Send className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden="true" />
                </button>
              ))}
            </div>
          </div>

          <div className="mt-4 pt-4 border-t border-slate-200">
            <div className="text-xs font-medium text-red-700 mb-2 flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
              {t(locale, 'Uji Penolakan Aksi Terlarang (Harus Ditolak)', 'Forbidden Action Rejection Tests (Must Reject)')}
            </div>
            <div className="space-y-2">
              {forbiddenSamples.map((item) => (
                <div
                  key={item.action}
                  className="flex items-center justify-between gap-2 px-3 py-2 border border-red-200/80 bg-red-50/40 rounded-md"
                >
                  <div className="min-w-0">
                    <span className="text-xs font-mono font-semibold text-red-900">
                      {item.action}
                    </span>
                    <span className="text-xs text-slate-500 ml-2">
                      {locale === 'id' ? item.descId : item.descEn}
                    </span>
                  </div>
                  <button
                    type="button"
                    aria-label={t(locale, `Uji kirim ${item.action}`, `Test send ${item.action}`)}
                    onClick={() => onSendIpcAction(item.action)}
                    className="px-2.5 py-1 text-xs font-medium text-red-800 bg-white border border-red-200 rounded hover:bg-red-50 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {t(locale, 'Uji Kirim', 'Test Send')}
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Custom Request Form */}
          <form
            className="mt-4 pt-4 border-t border-slate-200 space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              onSendIpcAction(customAction.trim(), customSerial.trim() || undefined);
            }}
          >
            <div className="text-xs font-medium text-slate-700">
              {t(locale, 'Kirim Permintaan IPC Kustom', 'Send Custom IPC Request')}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label htmlFor="custom-ipc-action" className="block text-[11px] text-slate-500 mb-1">
                  action
                </label>
                <input
                  id="custom-ipc-action"
                  type="text"
                  value={customAction}
                  onChange={(e) => setCustomAction(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md text-slate-900"
                />
              </div>
              <div>
                <label htmlFor="custom-ipc-serial" className="block text-[11px] text-slate-500 mb-1">
                  device_serial ({t(locale, 'opsional override', 'optional override')})
                </label>
                <input
                  id="custom-ipc-serial"
                  type="text"
                  value={customSerial}
                  onChange={(e) => setCustomSerial(e.target.value)}
                  placeholder={selectedSerial ?? 'R5CW40ABC12'}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md text-slate-900"
                />
              </div>
            </div>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md bg-slate-900 text-white hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Send className="w-3.5 h-3.5" aria-hidden="true" />
              {t(locale, 'Kirim ke Validator Rust', 'Send to Rust Validator')}
            </button>
          </form>
        </section>

        {/* Live JSON Payload Inspector */}
        <section className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">
              {t(locale, 'Inspektor JSON Protokol v1', 'Protocol v1 JSON Inspector')}
            </h3>
            <span className="text-xs font-mono text-slate-500">
              {sessionId}
            </span>
          </div>

          {!latest ? (
            <p className="mt-4 text-xs text-slate-500">
              {t(
                locale,
                'Kirim salah satu aksi IPC di sisi kiri untuk memeriksa payload permintaan dan respons terstruktur dari layanan Rust.',
                'Send any IPC action on the left to inspect the structured request and Rust service response.'
              )}
            </p>
          ) : (
            <div className="mt-4 space-y-4">
              <div>
                <div className="text-xs font-medium text-slate-600 mb-1.5">
                  Python -&gt; Rust Request
                </div>
                <pre className="p-3 rounded-md bg-slate-950 text-slate-100 text-xs font-mono overflow-x-auto leading-relaxed">
                  {JSON.stringify(latest.request, null, 2)}
                </pre>
              </div>
              <div>
                <div className="flex items-center justify-between text-xs font-medium mb-1.5">
                  <span className="text-slate-600">Rust -&gt; Python Response</span>
                  <span
                    className={`font-mono font-semibold ${
                      latest.response.status === 'accepted' ||
                      latest.response.status === 'dispatched'
                        ? 'text-emerald-700'
                        : 'text-red-700'
                    }`}
                  >
                    {latest.response.status.toUpperCase()} · {latest.response.elapsed_ms.toFixed(2)} ms
                  </span>
                </div>
                <pre className="p-3 rounded-md bg-slate-950 text-slate-100 text-xs font-mono overflow-x-auto leading-relaxed">
                  {JSON.stringify(latest.response, null, 2)}
                </pre>
              </div>
            </div>
          )}

          {/* Recent IPC exchanges table */}
          {exchanges.length > 0 && (
            <div className="mt-5 pt-4 border-t border-slate-200">
              <h4 className="text-xs font-semibold text-slate-800 mb-2">
                {t(locale, 'Riwayat Pertukaran IPC Terbaru', 'Recent IPC Exchanges')}
              </h4>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-3 font-medium">Request ID</th>
                      <th className="py-2 pr-3 font-medium">Action</th>
                      <th className="py-2 pr-3 font-medium">Status</th>
                      <th className="py-2 text-right font-medium">Elapsed</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono">
                    {exchanges.slice(0, 8).map((item) => {
                      const ok =
                        item.response.status === 'accepted' ||
                        item.response.status === 'dispatched';
                      return (
                        <tr key={item.id} className="hover:bg-slate-50">
                          <td className="py-2 pr-3 text-slate-600">{item.request.request_id}</td>
                          <td className="py-2 pr-3 text-slate-900">{item.request.action}</td>
                          <td className="py-2 pr-3">
                            <span
                              className={`inline-flex items-center gap-1 font-semibold ${
                                ok ? 'text-emerald-700' : 'text-red-700'
                              }`}
                            >
                              {ok ? (
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              ) : (
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              )}
                              {item.response.status}
                            </span>
                          </td>
                          <td className="py-2 text-right tabular-nums text-slate-700">
                            {item.response.elapsed_ms.toFixed(2)} ms
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
