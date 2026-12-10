'use client';

import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Circle,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type { AssistantState, Locale } from '@/lib/types';
import { STATE_LABELS, t } from '@/lib/i18n';

interface StateMachineStripProps {
  currentState: AssistantState;
  purchaseConfirmed: boolean;
  locale: Locale;
}

const PRIMARY_PIPELINE: AssistantState[] = [
  'DISCONNECTED',
  'DEVICE_DETECTED',
  'DEVICE_AUTHORIZED',
  'SHOPEE_OPENED_BY_USER',
  'SESSION_VALIDATED',
  'ARMED',
  'ACTION_DISPATCHED',
  'WAITING_FOR_USER_REVIEW',
  'USER_CONFIRMED_RESULT',
];

export default function StateMachineStrip({
  currentState,
  purchaseConfirmed,
  locale,
}: StateMachineStripProps) {
  const activeMeta = STATE_LABELS[currentState];
  const isSafeStop = currentState === 'FAILED_OR_CANCELLED';
  const activeIdx = PRIMARY_PIPELINE.indexOf(currentState);

  const toneClasses: Record<typeof activeMeta.tone, string> = {
    neutral: 'text-slate-700',
    info: 'text-sky-700',
    warning: 'text-amber-700',
    success: 'text-emerald-700',
    danger: 'text-red-700',
  };

  return (
    <section
      aria-label={t(locale, 'Status Mesin Sesi', 'Session State Machine')}
      className="bg-white border border-slate-200 rounded-lg p-5"
    >
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between pb-4 border-b border-slate-200">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span>{t(locale, 'Mesin Status Sesi', 'Session State Machine')}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono text-slate-700">{currentState}</span>
          </div>
          <div className="mt-1 flex items-center gap-2">
            {isSafeStop ? (
              <ShieldAlert className="w-4 h-4 text-red-600 shrink-0" aria-hidden="true" />
            ) : currentState === 'USER_CONFIRMED_RESULT' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
            ) : currentState === 'ARMED' || currentState === 'WAITING_FOR_USER_REVIEW' ? (
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" aria-hidden="true" />
            ) : (
              <ShieldCheck className="w-4 h-4 text-slate-600 shrink-0" aria-hidden="true" />
            )}
            <h2 className={`text-base font-semibold ${toneClasses[activeMeta.tone]}`}>
              {locale === 'id' ? activeMeta.id : activeMeta.en}
            </h2>
          </div>
          <p className="mt-1 text-sm text-slate-600">
            {locale === 'id' ? activeMeta.descId : activeMeta.descEn}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs border-t lg:border-t-0 pt-3 lg:pt-0 border-slate-100 shrink-0">
          <div>
            <span className="text-slate-500 block">
              {t(locale, 'Status Perintah ADB', 'ADB Command Status')}
            </span>
            <span className="font-mono font-medium text-slate-900">
              {currentState === 'ACTION_DISPATCHED' ||
              currentState === 'WAITING_FOR_USER_REVIEW' ||
              currentState === 'USER_CONFIRMED_RESULT'
                ? t(locale, 'Terkirim ke Perangkat', 'Dispatched to Device')
                : t(locale, 'Belum Dikirim', 'Not Dispatched')}
            </span>
          </div>
          <div className="h-7 w-px bg-slate-200 hidden sm:block" aria-hidden="true" />
          <div>
            <span className="text-slate-500 block">
              {t(locale, 'Konfirmasi Pesanan', 'Order Confirmation')}
            </span>
            <span
              className={`font-mono font-semibold ${
                purchaseConfirmed ? 'text-emerald-700' : 'text-amber-700'
              }`}
            >
              {purchaseConfirmed
                ? t(locale, 'DIKONFIRMASI PENGGUNA', 'USER CONFIRMED')
                : t(locale, 'BELUM DIKONFIRMASI', 'UNCONFIRMED')}
            </span>
          </div>
        </div>
      </div>

      <ol className="mt-4 grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-9 gap-2">
        {PRIMARY_PIPELINE.map((stage, idx) => {
          const isCurrent = currentState === stage;
          const isCompleted = !isSafeStop && activeIdx > idx;
          const meta = STATE_LABELS[stage];

          return (
            <li
              key={stage}
              className={`px-2.5 py-2 rounded-md border text-xs transition-colors ${
                isCurrent
                  ? stage === 'ARMED'
                    ? 'border-[#EE4D2D] bg-[#EE4D2D]/5 text-[#EE4D2D]'
                    : 'border-slate-900 bg-slate-900 text-white'
                  : isCompleted
                    ? 'border-emerald-200 bg-emerald-50/60 text-emerald-900'
                    : 'border-slate-200 bg-slate-50/60 text-slate-500'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="font-mono text-[11px] tabular-nums opacity-75">
                  0{idx + 1}
                </span>
                {isCompleted ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
                ) : isCurrent ? (
                  <Circle className="w-3 h-3 fill-current shrink-0" aria-hidden="true" />
                ) : null}
              </div>
              <div className="mt-1 font-medium leading-snug whitespace-nowrap" title={locale === 'id' ? meta.id : meta.en}>
                {locale === 'id' ? meta.shortId : meta.shortEn}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
