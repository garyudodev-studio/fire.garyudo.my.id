'use client';

import React from 'react';
import {
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
} from '@/app/components/ui/icons';

/**
 * Shared ledger-style primitives for the staff dashboard subpages.
 * Mirrors the masterlist: hairline-separated metrics, calm typography,
 * theme-aware tones (dark default + .theme-light via .staff-dashboard).
 */

export type MetricTone = 'neutral' | 'rose' | 'amber' | 'emerald' | 'sky';

const TONE_TEXT: Record<MetricTone, string> = {
  neutral: 'text-ink-100',
  rose: 'staff-tone-rose',
  amber: 'staff-tone-amber',
  emerald: 'staff-tone-emerald',
  sky: 'staff-tone-sky',
};

export function MetricLedger({
  label,
  children,
}: {
  label?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="panel min-w-0 overflow-hidden" aria-label={label}>
      <div className="grid grid-cols-2 gap-px bg-line md:grid-cols-4 xl:grid-cols-7">
        {children}
      </div>
    </section>
  );
}

export function MetricCell({
  label,
  value,
  sub,
  tone = 'neutral',
}: {
  label: string;
  value: React.ReactNode;
  sub?: string;
  tone?: MetricTone;
}) {
  return (
    <div className="min-w-0 bg-ink-900 px-3.5 py-3 sm:px-5 sm:py-4">
      <p className="text-[11px] font-medium leading-tight text-ink-500">{label}</p>
      <p className={`mt-1.5 text-[22px] font-semibold leading-none tracking-tight tabular-nums sm:mt-2 sm:text-2xl ${TONE_TEXT[tone]}`}>
        {value}
      </p>
      {sub && <p className="mt-1.5 break-words text-[11px] leading-snug text-ink-500">{sub}</p>}
    </div>
  );
}

export function ScoreCell({
  rate,
  addressed = 0,
  label = 'Health score',
}: {
  rate: number;
  addressed?: number;
  label?: string;
}) {
  const r = 15;
  const circ = 2 * Math.PI * r;
  const dash = (Math.max(0, Math.min(100, rate)) / 100) * circ;
  const tone = rate >= 80 ? 'staff-tone-emerald' : rate >= 50 ? 'staff-tone-amber' : 'staff-tone-rose';

  return (
    <div className="col-span-2 min-w-0 bg-ink-900 px-3.5 py-3 sm:px-5 sm:py-4 md:col-span-2 xl:col-span-1">
      <p className="text-[11px] font-medium leading-tight text-ink-500">{label}</p>
      <div className="mt-1.5 flex items-center gap-2.5 sm:mt-2">
        <svg
          width="36"
          height="36"
          viewBox="0 0 36 36"
          className={`shrink-0 -rotate-90 ${tone}`}
          aria-hidden="true"
        >
          <circle cx="18" cy="18" r={r} fill="none" stroke="var(--color-ink-750)" strokeWidth="4" />
          <circle
            cx="18"
            cy="18"
            r={r}
            fill="none"
            stroke="currentColor"
            strokeWidth="4"
            strokeLinecap="round"
            strokeDasharray={`${dash} ${circ}`}
            style={{ transition: 'stroke-dasharray 0.7s cubic-bezier(0.4, 0, 0.2, 1)' }}
          />
        </svg>
        <span className={`text-2xl font-semibold leading-none tracking-tight tabular-nums ${tone}`}>
          {rate}%
        </span>
      </div>
      <p className="mt-1.5 break-words text-[11px] leading-snug text-ink-500">
        {addressed > 0 ? `${addressed} resolved or in progress via CAPA` : 'Pass rate plus CAPA progress'}
      </p>
    </div>
  );
}

export function FilterSelect({
  id,
  label,
  value,
  onChange,
  disabled = false,
  className = '',
  children,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={`min-w-0 ${className}`}>
      <label htmlFor={id} className="field-label">
        {label}
      </label>
      <div className="relative">
        <select
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          className="select min-h-[38px] w-full min-w-0 py-2 pr-8 text-xs disabled:cursor-not-allowed disabled:opacity-50"
        >
          {children}
        </select>
        <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-500">
          <ChevronDownIcon size={13} />
        </span>
      </div>
    </div>
  );
}

export function FilterToggle({
  expanded,
  onToggle,
  controls,
  activeCount = 0,
  className = '',
}: {
  expanded: boolean;
  onToggle: () => void;
  controls: string;
  activeCount?: number;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={expanded}
      aria-controls={controls}
      className={`inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-line bg-ink-850 px-3 py-2 text-xs font-medium text-ink-200 transition-colors hover:border-line-strong hover:bg-ink-800 md:hidden ${className}`}
    >
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <line x1="4" y1="21" x2="4" y2="14" />
        <line x1="4" y1="10" x2="4" y2="3" />
        <line x1="12" y1="21" x2="12" y2="12" />
        <line x1="12" y1="8" x2="12" y2="3" />
        <line x1="20" y1="21" x2="20" y2="16" />
        <line x1="20" y1="12" x2="20" y2="3" />
        <line x1="1" y1="14" x2="7" y2="14" />
        <line x1="9" y1="8" x2="15" y2="8" />
        <line x1="17" y1="16" x2="23" y2="16" />
      </svg>
      <span>Filters</span>
      {activeCount > 0 && (
        <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-ember-600 px-1.5 text-[11px] font-semibold tabular-nums text-white">
          {activeCount}
        </span>
      )}
      <ChevronDownIcon size={14} className={`transition-transform duration-200 ${expanded ? 'rotate-180' : ''}`} />
    </button>
  );
}

export function FilterRequired({ scope }: { scope: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
      <span className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-line bg-ink-850 text-ink-500">
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
        </svg>
      </span>
      <p className="text-sm font-medium text-ink-200">Select a month to view {scope}</p>
      <p className="max-w-md text-xs leading-relaxed text-ink-500">
        Choose a <span className="font-medium text-ink-300">Month</span> (and optionally a{' '}
        <span className="font-medium text-ink-300">Week</span>) above. Data loads for the selected period only.
      </p>
    </div>
  );
}

export function Pagination({
  total,
  page,
  pageSize,
  onChange,
}: {
  total: number;
  page: number;
  pageSize: number;
  onChange: (page: number) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  if (totalPages <= 1) return null;

  const pages: (number | '…')[] = [];
  const win = 2;
  const lo = Math.max(1, page - win);
  const hi = Math.min(totalPages, page + win);
  if (lo > 1) {
    pages.push(1);
    if (lo > 2) pages.push('…');
  }
  for (let i = lo; i <= hi; i++) pages.push(i);
  if (hi < totalPages) {
    if (hi < totalPages - 1) pages.push('…');
    pages.push(totalPages);
  }

  const start = (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, total);

  return (
    <div className="flex flex-col items-center justify-between gap-2 border-t border-line px-4 py-3 sm:flex-row sm:px-5">
      <p className="text-[11px] tabular-nums text-ink-500">
        {total === 0 ? 'No results' : `Showing ${start}–${end} of ${total}`}
      </p>
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => onChange(page - 1)}
          disabled={page <= 1}
          aria-label="Previous page"
          title="Previous page"
          className="icon-btn h-10 w-10 sm:h-8 sm:w-8 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <ChevronLeftIcon size={15} />
        </button>
        {pages.map((p, idx) =>
          p === '…' ? (
            <span key={`e${idx}`} className="px-1.5 text-xs text-ink-600">
              …
            </span>
          ) : (
            <button
              key={p}
              type="button"
              onClick={() => onChange(p)}
              aria-label={`Page ${p}`}
              aria-current={p === page ? 'page' : undefined}
              className={`h-10 min-w-10 rounded-md px-2 text-xs font-medium tabular-nums transition-colors sm:h-8 sm:min-w-8 ${
                p === page
                  ? 'staff-segment-active border border-line'
                  : 'text-ink-400 hover:bg-ink-800 hover:text-ink-100'
              }`}
            >
              {p}
            </button>
          ),
        )}
        <button
          type="button"
          onClick={() => onChange(page + 1)}
          disabled={page >= totalPages}
          aria-label="Next page"
          title="Next page"
          className="icon-btn h-10 w-10 sm:h-8 sm:w-8 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <ChevronRightIcon size={15} />
        </button>
      </div>
    </div>
  );
}
