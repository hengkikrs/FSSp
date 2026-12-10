'use client';

import React, { useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileCode2,
  FolderCode,
  Terminal,
} from 'lucide-react';
import type { Locale } from '@/lib/types';
import {
  WINDOWS_BLUEPRINT_FILES,
  buildDownloadableProjectScript,
  type BlueprintFile,
} from '@/lib/desktop-blueprint';
import { t } from '@/lib/i18n';
import { downloadWindowsBotZip } from '@/lib/download-windows-zip';

interface DesktopKitViewProps {
  locale: Locale;
  files?: BlueprintFile[];
}

export default function DesktopKitView({ locale, files }: DesktopKitViewProps) {
  const fileList = files && files.length > 0 ? files : WINDOWS_BLUEPRINT_FILES;
  const [selectedPath, setSelectedPath] = useState<string>(fileList[0].path);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [zipStatus, setZipStatus] = useState<'idle' | 'downloading' | 'done' | 'error'>('idle');

  const activeFile =
    fileList.find((f) => f.path === selectedPath) ?? fileList[0];

  const handleCopyFile = async () => {
    try {
      await navigator.clipboard.writeText(activeFile.content);
      setCopiedPath(activeFile.path);
      window.setTimeout(() => setCopiedPath(null), 1800);
    } catch {
      setCopiedPath(null);
    }
  };

  const handleDownloadZip = async () => {
    setZipStatus('downloading');
    const result = await downloadWindowsBotZip(fileList);
    setZipStatus(result.ok ? 'done' : 'error');
    window.setTimeout(() => setZipStatus('idle'), 3000);
  };

  const handleDownloadBundle = () => {
    const script = buildDownloadableProjectScript(fileList);
    const blob = new Blob([script], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'setup-shopee-flash-assistant.ps1';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <section className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <FolderCode className="w-4 h-4 text-slate-600 shrink-0" aria-hidden="true" />
              <h2 className="text-base font-semibold text-slate-900">
                {t(
                  locale,
                  'Kit Kode Sumber Desktop Windows (Python 3.11-3.14 + Tesseract OCR + Rust + ADB + scrcpy)',
                  'Windows Desktop Source Kit (Python 3.11-3.14 + Tesseract OCR + Rust + ADB + scrcpy)'
                )}
              </h2>
            </div>
            <p className="mt-1 text-xs text-slate-600 max-w-2xl leading-relaxed">
              {t(
                locale,
                'Sesuai PRD Bagian 6 & 14: Eksekusi USB ADB, mirror scrcpy, dan pemindaian tulisan OCR hibrida (Android UI Text + Tesseract OCR) berjalan lokal di Windows 10/11 tanpa koordinat tetap. Jelajahi seluruh berkas di bawah atau unduh paket .zip lengkap siap pasang dengan klik ganda install-windows.bat.',
                'Per PRD Sections 6 & 14: Real USB ADB, scrcpy mirroring, and hybrid OCR text scanning (Android UI Text + Tesseract OCR) run locally on Windows 10/11 without fixed coordinates. Browse every file below or download the complete Windows-ready .zip package.'
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleDownloadZip}
              disabled={zipStatus === 'downloading'}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-md bg-[#EE4D2D] text-white hover:bg-[#D93F20] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {zipStatus === 'done' ? (
                <>
                  <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
                  {t(locale, `Terunduh (${fileList.length} berkas)`, `Downloaded (${fileList.length} files)`)}
                </>
              ) : (
                <>
                  <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
                  {t(locale, 'Unduh Paket Bot Windows (.zip)', 'Download Windows Bot (.zip)')}
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleDownloadBundle}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              {t(locale, 'Skrip .ps1', '.ps1 Script')}
            </button>
          </div>
        </div>
      </section>

      {/* Repository Explorer */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-semibold text-slate-800 pb-3 border-b border-slate-200 flex items-center justify-between">
            <span>shopee-flash-assistant/</span>
            <span className="font-mono text-slate-500">
              {fileList.length} {t(locale, 'berkas', 'files')}
            </span>
          </div>

          <nav aria-label={t(locale, 'Daftar berkas proyek Windows', 'Windows project files')} className="mt-2 space-y-1">
            {fileList.map((file) => {
              const selected = file.path === activeFile.path;
              return (
                <button
                  key={file.path}
                  type="button"
                  onClick={() => setSelectedPath(file.path)}
                  className={`w-full text-left px-3 py-2 rounded-md text-xs font-mono flex items-center gap-2 transition-colors cursor-pointer ${
                    selected
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <FileCode2 className="w-3.5 h-3.5 shrink-0 opacity-75" aria-hidden="true" />
                  <span className="truncate">{file.path}</span>
                </button>
              );
            })}
          </nav>

          <div className="mt-4 pt-4 border-t border-slate-200 text-xs text-slate-600 space-y-2">
            <div className="flex items-center gap-1.5 font-semibold text-slate-800">
              <Terminal className="w-3.5 h-3.5" aria-hidden="true" />
              {t(locale, 'Perintah Cepat PowerShell', 'Quick PowerShell Commands')}
            </div>
            <pre className="p-2.5 rounded-md bg-slate-950 text-slate-200 font-mono text-[11px] overflow-x-auto leading-relaxed">
{`# 1. Ekstrak shopee-flash-assistant-windows.zip
# 2. Klik ganda install-windows.bat
#    (otomatis pasang scrcpy, ADB, Rustup GNU, PySide6 & build rust-executor.exe)
.\\install-windows.bat
# 3. Klik ganda run-assistant.bat (Rust + Python + scrcpy)
.\\run-assistant.bat`}
            </pre>
          </div>
        </aside>

        <section className="lg:col-span-8 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-sm font-mono font-semibold text-slate-900 truncate">
                {activeFile.path}
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                {locale === 'id' ? activeFile.summaryId : activeFile.summaryEn}
              </p>
            </div>
            <button
              type="button"
              onClick={handleCopyFile}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copiedPath === activeFile.path ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                  {t(locale, 'Tersalin', 'Copied')}
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  {t(locale, 'Salin Berkas', 'Copy File')}
                </>
              )}
            </button>
          </div>
          <pre className="p-5 bg-slate-950 text-slate-100 text-xs font-mono overflow-x-auto leading-relaxed max-h-[560px]">
            <code>{activeFile.content}</code>
          </pre>
        </section>
      </div>
    </div>
  );
}
