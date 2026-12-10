'use client';

import React, { useMemo, useState } from 'react';
import {
  Download,
  FileText,
  Search,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { AuditCategory, AuditLogEntry, Locale } from '@/lib/types';
import {
  formatAuditLogsAsJsonl,
  redactSensitiveText,
} from '@/lib/redaction';
import { t } from '@/lib/i18n';

interface AuditLogViewProps {
  locale: Locale;
  logs: AuditLogEntry[];
  onAppendRedactedTestLog: (rawInput: string) => void;
  onClearLogs: () => void;
}

const CATEGORIES: Array<{ id: AuditCategory | 'all'; labelId: string; labelEn: string }> = [
  { id: 'all', labelId: 'Semua', labelEn: 'All' },
  { id: 'device', labelId: 'Perangkat', labelEn: 'Device' },
  { id: 'session', labelId: 'Sesi', labelEn: 'Session' },
  { id: 'ipc', labelId: 'IPC Rust', labelEn: 'Rust IPC' },
  { id: 'dispatch', labelId: 'Pengiriman', labelEn: 'Dispatch' },
  { id: 'safety', labelId: 'Safe Stop', labelEn: 'Safe Stop' },
  { id: 'benchmark', labelId: 'Benchmark', labelEn: 'Benchmark' },
  { id: 'user_outcome', labelId: 'Konfirmasi', labelEn: 'Outcome' },
];

export default function AuditLogView({
  locale,
  logs,
  onAppendRedactedTestLog,
  onClearLogs,
}: AuditLogViewProps) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<AuditCategory | 'all'>('all');
  const [testInput, setTestInput] = useState(
    'Uji keamanan: password=Rahasia123 otp=849201 token=SPC_EC_987654 email=user@contoh.id'
  );

  const redactionPreview = useMemo(() => redactSensitiveText(testInput), [testInput]);

  const filteredLogs = useMemo(() => {
    const q = query.trim().toLowerCase();
    return logs.filter((entry) => {
      if (category !== 'all' && entry.category !== category) return false;
      if (!q) return true;
      return (
        entry.event.toLowerCase().includes(q) ||
        entry.message.toLowerCase().includes(q) ||
        (entry.device_serial_masked ?? '').toLowerCase().includes(q) ||
        (entry.request_id ?? '').toLowerCase().includes(q)
      );
    });
  }, [logs, query, category]);

  const handleExportJsonl = () => {
    const content = formatAuditLogsAsJsonl(filteredLogs);
    const blob = new Blob([content], { type: 'application/x-ndjson;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `shopee-assistant-audit-${new Date().toISOString().slice(0, 10)}.jsonl`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Live Sensitive Data Redaction Tester (PRD 7.5 & 11) */}
      <section className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex items-center gap-2 pb-3 border-b border-slate-200">
          <ShieldCheck className="w-4 h-4 text-slate-600 shrink-0" aria-hidden="true" />
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              {t(locale, 'Penguji Redaksi Data Sensitif (PRD Bagian 7.5 & 11)', 'Sensitive Data Redaction Tester (PRD Section 7.5 & 11)')}
            </h2>
            <p className="text-xs text-slate-500">
              {t(
                locale,
                'Kata sandi, OTP, token sesi, cookie, nomor kartu, email, dan nomor telepon otomatis disensor sebelum ditulis ke JSON Lines.',
                'Passwords, OTPs, session tokens, cookies, card numbers, emails, and phone numbers are stripped before writing to JSON Lines.'
              )}
            </p>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div>
            <label htmlFor="redaction-test-input" className="block text-xs font-medium text-slate-700 mb-1.5">
              {t(locale, 'Teks Mentah (Contoh Uji)', 'Raw Input (Test Sample)')}
            </label>
            <textarea
              id="redaction-test-input"
              rows={2}
              value={testInput}
              onChange={(e) => setTestInput(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#EE4D2D]/30 focus:border-[#EE4D2D]"
            />
          </div>
          <div>
            <div className="flex items-center justify-between text-xs font-medium text-slate-700 mb-1.5">
              <span>{t(locale, 'Hasil Redaksi Aman (Disimpan ke Log)', 'Safe Redacted Output (Written to Log)')}</span>
              <span className="font-mono text-emerald-700">
                {redactionPreview.redacted
                  ? `${redactionPreview.matchedRules.length} ${t(locale, 'pola disensor', 'rules matched')}`
                  : t(locale, 'bersih', 'clean')}
              </span>
            </div>
            <div className="px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md text-slate-800 min-h-[58px] break-all">
              {redactionPreview.sanitized}
            </div>
          </div>
        </div>

        <div className="mt-3 flex justify-end">
          <button
            type="button"
            onClick={() => onAppendRedactedTestLog(testInput)}
            disabled={!testInput.trim()}
            className="px-3.5 py-2 text-xs font-semibold rounded-md bg-slate-900 text-white hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-500 transition-colors cursor-pointer whitespace-nowrap"
          >
            {t(locale, 'Catat Sampel Teredaksi ke Log Audit', 'Write Redacted Sample to Audit Log')}
          </button>
        </div>
      </section>

      {/* Auditable JSON Lines Log Table */}
      <section className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-slate-200">
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-slate-600 shrink-0" aria-hidden="true" />
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                {t(locale, 'Log Audit Lokal (JSON Lines)', 'Local Audit Trail (JSON Lines)')}
              </h3>
              <p className="text-xs text-slate-500">
                {filteredLogs.length} {t(locale, 'entri ditampilkan', 'entries shown')} ·{' '}
                {t(locale, 'Serial perangkat disamarkan otomatis', 'Device serials automatically masked')}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
              <input
                type="search"
                aria-label={t(locale, 'Cari log audit', 'Search audit logs')}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t(locale, 'Cari event atau pesan...', 'Search event or message...')}
                className="pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-900 w-52 focus:outline-none focus:ring-2 focus:ring-[#EE4D2D]/30 focus:border-[#EE4D2D]"
              />
            </div>

            <button
              type="button"
              onClick={handleExportJsonl}
              disabled={filteredLogs.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-45 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              {t(locale, 'Ekspor .jsonl', 'Export .jsonl')}
            </button>

            <button
              type="button"
              onClick={onClearLogs}
              disabled={logs.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-md hover:bg-red-50 disabled:opacity-45 cursor-pointer whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              {t(locale, 'Bersihkan', 'Clear')}
            </button>
          </div>
        </div>

        {/* Category Filter Tabs */}
        <div className="mt-3 flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md w-fit">
          {CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setCategory(cat.id)}
              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                category === cat.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {locale === 'id' ? cat.labelId : cat.labelEn}
            </button>
          ))}
        </div>

        {/* Log Rows */}
        {filteredLogs.length === 0 ? (
          <div className="mt-4 p-6 text-center border border-dashed border-slate-300 rounded-md text-xs text-slate-500">
            {t(
              locale,
              'Tidak ada entri log yang sesuai dengan filter saat ini.',
              'No audit log entries match the current filter.'
            )}
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3 font-medium whitespace-nowrap">Timestamp (UTC)</th>
                  <th className="py-2 pr-3 font-medium whitespace-nowrap">Event</th>
                  <th className="py-2 pr-3 font-medium">{t(locale, 'Pesan Teredaksi', 'Redacted Message')}</th>
                  <th className="py-2 pr-3 font-medium whitespace-nowrap">Device</th>
                  <th className="py-2 text-right font-medium whitespace-nowrap">Elapsed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredLogs.map((entry) => {
                  const sevClass =
                    entry.severity === 'error'
                      ? 'text-red-700'
                      : entry.severity === 'warning'
                        ? 'text-amber-700'
                        : entry.severity === 'success'
                          ? 'text-emerald-700'
                          : 'text-slate-700';
                  return (
                    <tr key={entry.id} className="hover:bg-slate-50 align-top">
                      <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-500 tabular-nums whitespace-nowrap">
                        {entry.timestamp.slice(11, 23)}
                      </td>
                      <td className={`py-2.5 pr-3 font-mono font-semibold whitespace-nowrap ${sevClass}`}>
                        {entry.event}
                      </td>
                      <td className="py-2.5 pr-3 text-slate-800 max-w-md break-words">
                        {entry.message}
                        {entry.redacted && (
                          <span className="ml-2 font-mono text-[11px] text-emerald-700">
                            [REDACTED]
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                        {entry.device_serial_masked ?? '—'}
                      </td>
                      <td className="py-2.5 text-right font-mono text-[11px] text-slate-600 tabular-nums whitespace-nowrap">
                        {entry.elapsed_ms !== undefined ? `${entry.elapsed_ms.toFixed(2)} ms` : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
