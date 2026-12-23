'use client';

import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { getSupabaseClient } from '@/app/lib/supabaseClient';
import { fetchAllRows } from '@/app/lib/pagedFetch';
import { getPeriodEndDate, equipmentExistsInPeriod } from '@/app/lib/equipmentPeriod';
import { buildEquipmentTypeOptions } from '@/app/lib/equipmentTypes';
import InspectionDetailModal, { InspectionRecord } from '@/app/components/inspection/InspectionDetailModal';
import InspectionChecklistModal from '@/app/components/inspection/InspectionChecklistModal';
import ProtectedImage from '@/app/components/ui/ProtectedImage';
import QRScannerModal from '@/app/components/ui/QRScannerModal';
import { CheckIcon, ChevronLeftIcon, ChevronRightIcon, DownloadIcon, LinkIcon, SearchIcon, XIcon } from '@/app/components/ui/icons';
import type { ImprovementRecord } from '@/app/components/inspection/ImprovementModal';
import { isRefillSkipped } from '@/app/lib/inspectionRefill';
import type { GuestEquipmentExportRow, GuestExportFilter, GuestInspectionExportRow } from '@/app/lib/guestExcel';
import { isExportAbortError } from '@/app/lib/exportProgress';
import { ExportProgressOverlay, useExportProgress } from '@/app/components/ui/ExportProgress';

// ─── Types ───────────────────────────────────────────────────────────────────

interface PicPerson {
  id?: string;
  name?: string;
  phone?: string | null;
  image_profile?: string | null;
  image_contact?: string | null;
}

interface EquipmentMaster {
  id: string;
  no_id: string;
  type: string;
  entity: string | null;
  facility: string | null;
  area: string | null;
  location: string | null;
  created_at?: string | null;
  start_date?: string | null;
  pic_1?: PicPerson | null;
  pic_2?: PicPerson | null;
}

// ─── Helpers ────────────────────────────────────────────────────────────────

// Equipment type is the fastest visual handle in dense tables: four well-separated
// hues at 700 so the label stays readable on white without turning into a badge.
const TYPE_TEXT_COLOR: Record<string, string> = {
  'Fire Extinguisher': 'text-orange-700',
  'Fire Alarm': 'text-rose-700',
  'Fire Hydrant': 'text-sky-700',
  'Emergency Lamp': 'text-emerald-700',
};

function formatMonthYear(monthYear: string): string {
  const [mm, yyyy] = monthYear.split('/');
  const monthNum = parseInt(mm, 10);
  const year = parseInt(yyyy, 10);
  if (!mm || isNaN(monthNum) || isNaN(year)) return monthYear;
  return `${new Date(Date.UTC(year, monthNum - 1)).toLocaleString('en-US', { month: 'long' })} ${year}`;
}

// ─── Period helpers ───────────────────────────────────────────────────────────
// Week values are stored as "Week N" but URLs/legacy data may carry "1", "W1",
// "week 1", etc. Normalize everything to "Week N" so filtering, coverage and
// period-end calculations never silently mismatch (parseInt("Week 1") is NaN,
// which previously broke week sorting and ?week=1 URL filters).
function normalizeWeek(value?: string | null): string {
  if (!value) return '';
  const trimmed = value.trim();
  if (/^week\s+\d+$/i.test(trimmed)) {
    return `Week ${parseInt(trimmed.replace(/[^0-9]/g, ''), 10)}`;
  }
  const digits = trimmed.replace(/[^0-9]/g, '');
  if (digits) return `Week ${parseInt(digits, 10)}`;
  return trimmed;
}

function weekNumber(value?: string | null): number {
  const n = parseInt((value ?? '').replace(/[^0-9]/g, ''), 10);
  return isNaN(n) ? 0 : n;
}

// Fallback coverage key when an equipment row was deleted & recreated with a
// new UUID: same physical equipment (same no_id + type) still counts as
// inspected for the period if an inspection with that no_id + type exists.
function coverageKey(noId?: string | null, type?: string | null): string {
  return `${(noId ?? '').trim().toLowerCase()}|${(type ?? '').trim().toLowerCase()}`;
}

type StatusTone = 'emerald' | 'rose' | 'amber' | 'stone';

const STATUS_TONE_TEXT: Record<StatusTone, string> = {
  emerald: 'text-emerald-700',
  rose: 'text-rose-700',
  amber: 'text-amber-700',
  stone: 'text-stone-500',
};

const STATUS_TONE_DOT: Record<StatusTone, string> = {
  emerald: 'bg-emerald-500',
  rose: 'bg-rose-500',
  amber: 'bg-amber-500',
  stone: 'bg-stone-300',
};

function StatusLabel({ tone, children, className = '' }: { tone: StatusTone; children: React.ReactNode; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium ${STATUS_TONE_TEXT[tone]} ${className}`}>
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${STATUS_TONE_DOT[tone]}`} aria-hidden="true" />
      {children}
    </span>
  );
}

function CapaStatusBadge({ improvement }: { improvement?: ImprovementRecord | null }) {
  if (!improvement) return <span className="text-xs text-stone-400">None</span>;
  if (improvement.status === 'RESOLVED') return <StatusLabel tone="emerald">RESOLVED</StatusLabel>;
  if (improvement.status === 'IN_PROGRESS') return <StatusLabel tone="amber">IN PROGRESS</StatusLabel>;
  return <StatusLabel tone="rose">OPEN</StatusLabel>;
}

// PIC cell: profile image + name (falls back to initial avatar)
function PicCell({ pic }: { pic?: PicPerson | null }) {
  if (!pic?.name) {
    return <span className="text-xs text-stone-300">—</span>;
  }
  return (
    <div className="flex min-w-0 items-center gap-2" title={pic.name}>
      {pic.image_profile ? (
        <ProtectedImage
          src={pic.image_profile}
          alt=""
          className="h-6 w-6 flex-shrink-0 rounded-full border border-stone-200 object-cover"
        />
      ) : (
        <span className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full border border-stone-200 bg-stone-100 text-[11px] font-medium text-stone-600">
          {pic.name[0].toUpperCase()}
        </span>
      )}
      <span className="min-w-0 flex-1 truncate text-xs text-stone-700">{pic.name}</span>
    </div>
  );
}

const PAGE_SIZE = 13;

// WAI-ARIA tab list keyboard support: arrows move between tabs and activate them,
// Home/End jump to the first/last tab. Works for horizontal (desktop) and 2-col
// grid (mobile) layouts by treating Up/Down as previous/next as well.
function handleTabListKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
  const k = e.key;
  if (k !== 'ArrowRight' && k !== 'ArrowLeft' && k !== 'ArrowUp' && k !== 'ArrowDown' && k !== 'Home' && k !== 'End') return;
  const tabs = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
  const current = tabs.indexOf(document.activeElement as HTMLButtonElement);
  if (current < 0) return;
  e.preventDefault();
  const next =
    k === 'Home' ? 0
      : k === 'End' ? tabs.length - 1
        : k === 'ArrowRight' || k === 'ArrowDown' ? (current + 1) % tabs.length
          : (current - 1 + tabs.length) % tabs.length;
  tabs[next].focus();
  tabs[next].click();
}

// ─── Main Page ────────────────────────────────────────────────────────────────

type TabKey = 'uninspected' | 'unsafe' | 'safe' | 'report';

// Per-tab table color scheme removed: guest tables use one neutral paper/ink palette.

type KpiTone = 'neutral' | 'rose' | 'emerald' | 'amber';

function KpiCell({
  label, value, sub, tone = 'neutral', onClick, hint,
}: {
  label: string;
  value: string | number;
  sub?: string;
  tone?: KpiTone;
  onClick?: () => void;
  hint?: string;
}) {
  const toneClass = tone === 'rose' ? 'text-rose-700' : tone === 'emerald' ? 'text-emerald-700' : tone === 'amber' ? 'text-amber-700' : 'text-stone-900';
  const content = (
    <>
      <span className="flex items-start justify-between gap-2">
        <span className="text-[11px] font-medium leading-tight text-stone-500">{label}</span>
        {onClick && (
          <ChevronRightIcon
            size={12}
            className="mt-px shrink-0 text-stone-300 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-stone-600"
          />
        )}
      </span>
      <span className={`mt-2 block text-2xl font-semibold leading-none tracking-tight tabular-nums ${toneClass}`}>{value}</span>
      {sub && <span className="mt-1.5 block text-[11px] leading-snug text-stone-400 break-words">{sub}</span>}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        title={hint}
        className="group min-w-0 bg-white px-3.5 py-3.5 text-left transition-colors hover:bg-stone-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-stone-900/30 active:bg-stone-100 sm:px-4 sm:py-4"
      >
        {content}
      </button>
    );
  }
  return <div className="min-w-0 bg-white px-3.5 py-3.5 sm:px-4 sm:py-4">{content}</div>;
}

// Dismissible summary tag for an active filter, shown under the filter row.
function FilterTag({ label, value, onRemove }: { label: string; value: string; onRemove: () => void }) {
  return (
    <span className="inline-flex max-w-full items-center gap-1 rounded-md border border-stone-200 bg-stone-50 py-0.5 pl-2 pr-0.5 text-[11px] leading-none">
      <span className="shrink-0 text-stone-400">{label}</span>
      <span className="min-w-0 max-w-[180px] truncate font-medium text-stone-800" title={value}>{value}</span>
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove ${label.toLowerCase()} filter: ${value}`}
        title={`Remove ${label.toLowerCase()} filter`}
        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-stone-400 transition-colors hover:bg-stone-200 hover:text-stone-800 sm:h-6 sm:w-6"
      >
        <XIcon size={11} />
      </button>
    </span>
  );
}

function HealthCell({ rate, addressed = 0, className = '' }: { rate: number; addressed?: number; className?: string }) {
  const r = 36;
  const circ = 2 * Math.PI * r;
  const dash = (rate / 100) * circ;
  const color = rate >= 80 ? '#059669' : rate >= 50 ? '#d97706' : '#e11d48';
  return (
    <div className={`flex min-w-0 items-center gap-3.5 bg-white px-3.5 py-3.5 sm:px-4 sm:py-4 ${className}`}>
      <svg width="48" height="48" viewBox="0 0 96 96" className="h-12 w-12 shrink-0" aria-hidden="true">
        <circle cx="48" cy="48" r={r} fill="none" stroke="#e7e5e4" strokeWidth="10" />
        <circle
          cx="48" cy="48" r={r}
          fill="none" stroke={color} strokeWidth="10"
          strokeDasharray={`${dash} ${circ}`}
          strokeLinecap="round"
          transform="rotate(-90 48 48)"
          style={{ transition: 'stroke-dasharray 0.8s cubic-bezier(.4,0,.2,1)' }}
        />
      </svg>
      <div className="min-w-0">
        <p className="text-[11px] font-medium leading-tight text-stone-500">Health score</p>
        <p className="mt-1 text-xl font-semibold leading-none tracking-tight tabular-nums text-stone-900 sm:text-2xl">{rate}%</p>
        <p className="mt-1.5 text-[11px] leading-snug text-stone-400 break-words">
          {addressed > 0 ? `${addressed} CAPA in progress or resolved` : 'Pass rate + CAPA'}
        </p>
      </div>
    </div>
  );
}

function FilterRequired({ scope = 'data' }: { scope?: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-1.5 px-4 py-12 text-center sm:px-6">
      <span className="mb-1.5 inline-flex h-9 w-9 items-center justify-center rounded-full border border-stone-200 bg-stone-50 text-stone-400">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
        </svg>
      </span>
      <p className="text-sm font-medium text-stone-700">Select a period to view {scope}</p>
      <p className="max-w-md text-xs leading-relaxed text-stone-500">
        Choose a <strong className="font-medium text-stone-700">Month</strong> (and optionally <strong className="font-medium text-stone-700">Week</strong>) above to see records for that period.
      </p>
    </div>
  );
}

function TypeBreakdown({
  inspections,
  masterlist,
  types,
  periodText,
  activeType,
  onSelectType,
}: {
  inspections: InspectionRecord[];
  masterlist: EquipmentMaster[];
  types?: string[];
  periodText: string;
  activeType?: string;
  onSelectType?: (type: string) => void;
}) {
  const [collapsed, setCollapsed] = useState(true);

  const inspectedIds = new Set(inspections.map((i) => i.equipment_id));
  const inspectedKeys = new Set(inspections.map((i) => coverageKey(i.equipment_no_id, i.equipment_type)));
  const isCovered = (e: EquipmentMaster) =>
    inspectedIds.has(e.id) || inspectedKeys.has(coverageKey(e.no_id, e.type));
  const totalMasterlistAll = masterlist.length;
  const uniqueAllInspected = masterlist.filter((e) => isCovered(e)).length;
  const overallPending = Math.max(0, totalMasterlistAll - uniqueAllInspected);
  const overallCoverage = totalMasterlistAll > 0 ? Math.round((uniqueAllInspected / totalMasterlistAll) * 100) : 0;

  const rows = (types ?? buildEquipmentTypeOptions(
    masterlist.map((e) => e.type),
    inspections.map((i) => i.equipment_type),
  )).map((t) => {
    const typeMaster = masterlist.filter((e) => e.type === t);
    const totalEquip = typeMaster.length;
    const typeInspected = typeMaster.filter((e) => isCovered(e));
    const inspectedCount = typeInspected.length;
    const passCount = typeInspected.filter((e) =>
      inspections.some((i) => (i.equipment_id === e.id || coverageKey(i.equipment_no_id, i.equipment_type) === coverageKey(e.no_id, e.type)) && i.status === 'PASS')
    ).length;
    const inspectionCount = inspections.filter((i) => i.equipment_type === t).length;
    const notInspected = Math.max(0, totalEquip - inspectedCount);
    const passRate = inspectedCount > 0 ? Math.round((passCount / inspectedCount) * 100) : null;
    const coverage = totalEquip > 0 ? Math.round((inspectedCount / totalEquip) * 100) : null;

    return { type: t, totalEquip, inspectedCount, inspectionCount, passCount, notInspected, passRate, coverage };
  });

  return (
    <div className="min-w-0 space-y-4 p-4 sm:p-5">
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          className="group flex min-w-0 items-start gap-2 text-left"
          aria-expanded={!collapsed}
        >
          <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center text-stone-400 transition-transform duration-200 group-hover:text-stone-700 ${collapsed ? '' : 'rotate-180'}`}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </span>
          <span className="min-w-0">
            <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="text-sm font-semibold text-stone-900">Coverage breakdown</span>
              <span className="text-xs text-stone-400">{periodText}</span>
            </span>
            <span className="mt-1 block text-xs leading-relaxed text-stone-500">
              <span className="font-medium tabular-nums text-stone-800">{uniqueAllInspected}</span> of{' '}
              <span className="font-medium tabular-nums text-stone-800">{totalMasterlistAll}</span> equipment inspected
              <span className="mx-1.5 text-stone-300">·</span>
              <span className="font-medium tabular-nums text-stone-800">{overallCoverage}%</span> coverage
            </span>
          </span>
        </button>

        <div className="shrink-0 pl-7 sm:pl-0">
          {totalMasterlistAll === 0 ? (
            <StatusLabel tone="stone">No equipment in scope</StatusLabel>
          ) : overallPending === 0 ? (
            <StatusLabel tone="emerald">Fully inspected</StatusLabel>
          ) : (
            <StatusLabel tone="amber">{overallPending} equipment pending</StatusLabel>
          )}
        </div>
      </div>

      {!collapsed && (
        <>
          <div className="space-y-4 pt-1">
            {rows.map((r) => {
              const inspW = r.totalEquip > 0 ? (r.inspectedCount / r.totalEquip) * 100 : 0;
              const passW = r.inspectedCount > 0 ? (r.passCount / r.inspectedCount) * 100 : 0;
              const isActive = activeType === r.type;
              const canFilter = r.totalEquip > 0 || r.inspectionCount > 0;

              return (
                <button
                  key={r.type}
                  type="button"
                  onClick={() => onSelectType?.(r.type)}
                  disabled={!onSelectType || !canFilter}
                  aria-pressed={isActive}
                  title={
                    !canFilter
                      ? `No ${r.type} equipment in scope`
                      : isActive
                        ? `Clear the ${r.type} filter`
                        : `Filter records to ${r.type}`
                  }
                  className={`-mx-2 block w-[calc(100%+1rem)] rounded-lg px-2 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stone-900/20 ${
                    canFilter ? 'hover:bg-stone-50' : 'cursor-default opacity-60'
                  } ${isActive ? 'bg-stone-50 ring-1 ring-stone-200' : ''}`}
                >
                  <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <span className={`text-xs font-medium ${TYPE_TEXT_COLOR[r.type] ?? 'text-stone-900'}`}>{r.type}</span>
                    {r.totalEquip > 0 ? (
                      <span className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-[11px] tabular-nums text-stone-500">
                        <span>
                          <span className="font-medium text-stone-800">{r.inspectedCount}</span> / {r.totalEquip} inspected
                        </span>
                        {r.passRate !== null && (
                          <span><span className="font-medium text-stone-800">{r.passRate}%</span> pass</span>
                        )}
                        {r.notInspected > 0 ? (
                          <span className="font-medium text-amber-700">{r.notInspected} pending</span>
                        ) : (
                          <span className="font-medium text-emerald-700">Complete</span>
                        )}
                      </span>
                    ) : (
                      <span className="text-[11px] text-stone-500">
                        {r.inspectionCount > 0
                          ? `${r.inspectionCount} inspection${r.inspectionCount === 1 ? '' : 's'} · no masterlist equipment`
                          : 'No equipment in scope'}
                      </span>
                    )}
                  </span>

                  <span className="relative mt-1.5 block h-1.5 w-full overflow-hidden rounded-full bg-stone-200">
                    <span
                      className="absolute inset-y-0 left-0 block rounded-full bg-stone-400 transition-all duration-700"
                      style={{ width: `${inspW}%`, maxWidth: '100%' }}
                    />
                    <span
                      className="absolute inset-y-0 left-0 block rounded-full bg-emerald-600 transition-all duration-700"
                      style={{ width: `${(inspW * passW) / 100}%`, maxWidth: '100%' }}
                    />
                  </span>
                </button>
              );
            })}
          </div>

          {overallPending > 0 && (
            <div className="border-l-2 border-amber-500 pl-3 text-xs text-stone-600">
              <p className="font-medium text-stone-900">Inspection period incomplete</p>
              <p className="mt-0.5 leading-relaxed">
                <span className="font-medium tabular-nums text-stone-800">{overallPending} of {totalMasterlistAll}</span> masterlist equipment have not been inspected during {periodText}. Ensure all equipment receives an inspection.
              </p>
            </div>
          )}

        </>
      )}
    </div>
  );
}



// ─── PIC 2 Area Performance Scorecard ───────────────────────────────────────────────
// Groups the in-scope masterlist by PIC 2 person and shows per-person KPIs:
// coverage, pass rate, CAPA status and health score for the selected period.

interface Pic2KpiRow {
  key: string;
  pic: PicPerson | null;
  areas: string[];
  totalEquip: number;
  inspectedCount: number;
  passEquip: number;
  unsafeInspections: number;
  openCount: number;
  resolvedCount: number;
  inProgressCount: number;
  notInspected: number;
  coverage: number;
  passRate: number | null;
  health: number;
  supportCount: number;
  selfCount: number;
  otherCount: number;
  supportPct: number | null;
  pairedPic1: PairedPic1[];
}

interface PairedPic1 {
  key: string;
  pic: PicPerson | null;
  equipCount: number;
  inspectionsDone: number;
}

function Pic2AreaKpi({
  inspections,
  masterlist,
  improvementsMap,
  periodText,
}: {
  inspections: InspectionRecord[];
  masterlist: EquipmentMaster[];
  improvementsMap: Map<string, ImprovementRecord>;
  periodText: string;
}) {
  const [collapsed, setCollapsed] = useState(true);
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  const inspByEquipment = useMemo(() => {
    const map = new Map<string, InspectionRecord[]>();
    for (const insp of inspections) {
      const arr = map.get(insp.equipment_id);
      if (arr) arr.push(insp);
      else map.set(insp.equipment_id, [insp]);
    }
    return map;
  }, [inspections]);

  const inspByCoverageKey = useMemo(() => {
    const map = new Map<string, InspectionRecord[]>();
    for (const insp of inspections) {
      const k = coverageKey(insp.equipment_no_id, insp.equipment_type);
      const arr = map.get(k);
      if (arr) arr.push(insp);
      else map.set(k, [insp]);
    }
    return map;
  }, [inspections]);

  const inspectionsForEquip = useMemo(() => {
    const byId = inspByEquipment;
    const byKey = inspByCoverageKey;
    return (e: EquipmentMaster): InspectionRecord[] => {
      const hit = byId.get(e.id) ?? [];
      if (hit.length > 0) return hit;
      return byKey.get(coverageKey(e.no_id, e.type)) ?? [];
    };
  }, [inspByEquipment, inspByCoverageKey]);

  const allRows: Pic2KpiRow[] = useMemo(() => {
    const groups = new Map<string, { pic: PicPerson | null; items: EquipmentMaster[] }>();
    for (const equip of masterlist) {
      const picId = equip.pic_2?.id?.trim() || '';
      const key = picId || `__unassigned__${(equip.pic_2?.name ?? '').toLowerCase() || 'none'}`;
      const entry = groups.get(key);
      if (entry) entry.items.push(equip);
      else groups.set(key, { pic: equip.pic_2 ?? null, items: [equip] });
    }

    const normName = (s?: string | null) => (s ?? '').trim().toLowerCase();
    const allPic1Names = new Set(
      masterlist.map((e) => normName(e.pic_1?.name)).filter((n) => n !== '')
    );

    const rows: Pic2KpiRow[] = [];
    for (const [key, { pic, items }] of groups) {
      const itemIds = new Set(items.map((e) => e.id));
      const itemKeys = new Set(items.map((e) => coverageKey(e.no_id, e.type)));
      const grpInspections = inspections.filter(
        (i) => itemIds.has(i.equipment_id) || itemKeys.has(coverageKey(i.equipment_no_id, i.equipment_type))
      );
      const inspectedIds = new Set(grpInspections.map((i) => i.equipment_id));
      const inspectedKeys = new Set(grpInspections.map((i) => coverageKey(i.equipment_no_id, i.equipment_type)));
      const inspectedCount = items.filter(
        (e) => inspectedIds.has(e.id) || inspectedKeys.has(coverageKey(e.no_id, e.type))
      ).length;
      const passEquip = items.filter((e) =>
        inspectionsForEquip(e).some((i) => i.status === 'PASS')
      ).length;
      const unsafeInspections = grpInspections.filter((i) => i.status !== 'PASS');
      const resolvedCount = unsafeInspections.filter((i) => improvementsMap.get(i.id)?.status === 'RESOLVED').length;
      const inProgressCount = unsafeInspections.filter((i) => improvementsMap.get(i.id)?.status === 'IN_PROGRESS').length;
      const openCount = unsafeInspections.filter((i) => {
        const imp = improvementsMap.get(i.id);
        return !imp || imp.status === 'OPEN';
      }).length;
      const safeCount = grpInspections.filter((i) => i.status === 'PASS').length;
      const totalInspections = grpInspections.length;
      const notInspected = Math.max(0, items.length - inspectedCount);
      const areas = Array.from(new Set(items.map((e) => e.area).filter(Boolean) as string[])).sort();

      // ★ PIC 1 support: whose name is on the inspection reports for this PIC 2's equipment?
      // The inspection form auto-fills the inspector from PIC 1 first, then PIC 2, so matching
      // inspector_name against the paired PIC names reveals how much support PIC 1 provided
      // within each PIC 2's coverage.
      const pic2Norm = normName(pic?.name);
      let supportCount = 0;
      let selfCount = 0;
      let otherCount = 0;
      const pairedMap = new Map<string, { pic: PicPerson | null; equipIds: Set<string> }>();
      for (const e of items) {
        const p1Id = e.pic_1?.id?.trim() || '';
        const p1Key = p1Id || `__nop1__${normName(e.pic_1?.name)}`;
        const slot = pairedMap.get(p1Key);
        if (slot) slot.equipIds.add(e.id);
        else pairedMap.set(p1Key, { pic: e.pic_1 ?? null, equipIds: new Set([e.id]) });
      }
      const pairedDone = new Map<string, number>();
      for (const insp of grpInspections) {
        const inspNorm = normName(insp.inspector_name);
        if (inspNorm !== '' && inspNorm === pic2Norm) {
          selfCount += 1;
        } else if (inspNorm !== '' && allPic1Names.has(inspNorm)) {
          supportCount += 1;
          const matchKey = [...pairedMap.keys()].find((k) => normName(pairedMap.get(k)?.pic?.name) === inspNorm);
          if (matchKey) pairedDone.set(matchKey, (pairedDone.get(matchKey) ?? 0) + 1);
        } else {
          otherCount += 1;
        }
      }
      const pairedPic1: PairedPic1[] = [...pairedMap.entries()]
        .map(([k, v]) => ({
          key: k,
          pic: v.pic,
          equipCount: v.equipIds.size,
          inspectionsDone: pairedDone.get(k) ?? 0,
        }))
        .sort((a, b) => b.inspectionsDone - a.inspectionsDone || b.equipCount - a.equipCount);

      rows.push({
        key,
        pic,
        areas,
        totalEquip: items.length,
        inspectedCount,
        passEquip,
        unsafeInspections: unsafeInspections.length,
        openCount,
        resolvedCount,
        inProgressCount,
        notInspected,
        coverage: items.length > 0 ? Math.round((inspectedCount / items.length) * 100) : 0,
        passRate: inspectedCount > 0 ? Math.round((passEquip / inspectedCount) * 100) : null,
        health: totalInspections > 0
          ? Math.round(((safeCount + resolvedCount + inProgressCount) / totalInspections) * 100)
          : 100,
        supportCount,
        selfCount,
        otherCount,
        supportPct: totalInspections > 0 ? Math.round((supportCount / totalInspections) * 100) : null,
        pairedPic1,
      });
    }
    return rows;
  }, [masterlist, inspections, inspectionsForEquip, improvementsMap]);

  // Default order: most PIC 1 support first.
  const rows = useMemo(() => {
    return [...allRows].sort(
      (a, b) => (b.supportPct ?? -1) - (a.supportPct ?? -1) || b.notInspected - a.notInspected
    );
  }, [allRows]);

  const totalPic2 = allRows.length;
  const totalPending = allRows.reduce((s, r) => s + r.notInspected, 0);
  const totalOpen = allRows.reduce((s, r) => s + r.openCount, 0);
  const totalSupport = allRows.reduce((s, r) => s + r.supportCount, 0);
  const totalSelf = allRows.reduce((s, r) => s + r.selfCount, 0);
  const totalOther = allRows.reduce((s, r) => s + r.otherCount, 0);
  const totalPerformed = totalSupport + totalSelf + totalOther;

  if (allRows.length === 0) {
    return (
      <div className="p-4 sm:p-5 flex items-center justify-center text-stone-500 text-sm text-center">
        No PIC 2 data available
      </div>
    );
  }

  return (
    <div className="min-w-0 space-y-4 p-4 sm:p-5">
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          className="group flex min-w-0 items-start gap-2 text-left"
          aria-expanded={!collapsed}
        >
          <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center text-stone-400 transition-transform duration-200 group-hover:text-stone-700 ${collapsed ? '' : 'rotate-180'}`}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </span>
          <span className="min-w-0">
            <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="text-sm font-semibold text-stone-900">PIC 2 area performance</span>
              <span className="text-xs text-stone-400">{periodText}</span>
            </span>
            <span className="mt-1 block text-xs leading-relaxed text-stone-500">
              <span className="font-medium tabular-nums text-stone-800">{totalPic2}</span> PIC 2 responsible
              <span className="mx-1.5 text-stone-300">·</span>
              <span className={`font-medium tabular-nums ${totalPending > 0 ? 'text-amber-700' : 'text-stone-800'}`}>{totalPending} pending</span>
              <span className="mx-1.5 text-stone-300">·</span>
              <span className={`font-medium tabular-nums ${totalOpen > 0 ? 'text-rose-700' : 'text-stone-800'}`}>{totalOpen} needs action</span>
              <span className="mx-1.5 text-stone-300">·</span>
              <span className="font-medium tabular-nums text-stone-800">{totalSupport} supported by PIC 1</span>
            </span>
          </span>
        </button>

        <div className="shrink-0 pl-7 sm:pl-0">
          {totalPending === 0 ? (
            <StatusLabel tone="emerald">All areas covered</StatusLabel>
          ) : (
            <StatusLabel tone="amber">{totalPending} equipment pending</StatusLabel>
          )}
        </div>
      </div>

      {!collapsed && (
        <>
          {totalPerformed > 0 && (
            <div className="rounded-lg border border-stone-200 bg-stone-50/70 px-3.5 py-3">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <span className="text-xs font-medium text-stone-700">Inspection performer mix</span>
                <span className="text-[11px] tabular-nums text-stone-400">{totalPerformed} inspections in selected scope</span>
              </div>
              <div className="mt-2 flex h-1.5 w-full overflow-hidden rounded-full bg-stone-200">
                <div className="h-full bg-stone-900 transition-all duration-500" style={{ width: `${(totalSupport / totalPerformed) * 100}%` }} />
                <div className="h-full bg-stone-500 transition-all duration-500" style={{ width: `${(totalSelf / totalPerformed) * 100}%` }} />
                <div className="h-full bg-stone-300 transition-all duration-500" style={{ width: `${(totalOther / totalPerformed) * 100}%` }} />
              </div>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] tabular-nums text-stone-500">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-stone-900" aria-hidden="true" />
                  PIC 1 support <span className="font-medium text-stone-800">{totalSupport}</span>
                  <span className="text-stone-400">({Math.round((totalSupport / totalPerformed) * 100)}%)</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-stone-500" aria-hidden="true" />
                  Performed by PIC 2 <span className="font-medium text-stone-800">{totalSelf}</span>
                  <span className="text-stone-400">({Math.round((totalSelf / totalPerformed) * 100)}%)</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-stone-300" aria-hidden="true" />
                  Other inspectors <span className="font-medium text-stone-800">{totalOther}</span>
                  <span className="text-stone-400">({Math.round((totalOther / totalPerformed) * 100)}%)</span>
                </span>
              </div>
            </div>
          )}

            <div className="w-full min-w-0 overflow-x-auto">
              <table className="guest-cards w-full text-left min-w-[900px] md:min-w-[900px] md:table-fixed xl:min-w-0">
                <thead>
                  <tr className="border-b border-stone-200 bg-stone-50/80">
                    <th className="th md:w-[16%]">PIC 2</th>
                    <th className="th md:w-[16%]">Areas</th>
                    <th className="th md:w-[6%] md:text-center">Total</th>
                    <th className="th md:w-[14%]">Coverage</th>
                    <th className="th md:w-[6%] md:text-center">PASS</th>
                    <th className="th md:w-[11%] md:text-center">Needs action</th>
                    <th className="th md:w-[10%] md:text-center">Pending</th>
                    <th className="th md:w-[7%] md:text-center">Health</th>
                    <th className="th md:w-[14%] md:text-center">PIC 1 support</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {rows.map((r) => {
                    return (
                      <React.Fragment key={r.key}>
                        <tr className="transition-colors hover:bg-stone-50">
                          <td data-label="PIC 2" className="td">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setExpandedKey((k) => (k === r.key ? null : r.key))}
                                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-stone-200 bg-white text-stone-500 transition-colors hover:border-stone-300 hover:text-stone-900 md:h-6 md:w-6"
                                title={expandedKey === r.key ? 'Hide PIC 1 support detail' : 'Show PIC 1 support detail'}
                                aria-expanded={expandedKey === r.key}
                              >
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className={`transition-transform duration-200 ${expandedKey === r.key ? 'rotate-90' : ''}`} aria-hidden="true">
                                  <polyline points="9 18 15 12 9 6" />
                                </svg>
                              </button>
                              <PicCell pic={r.pic} />
                            </div>
                          </td>
                          <td data-label="Areas" className="td whitespace-normal text-xs text-stone-500">
                            {r.areas.length > 0 ? (
                              <span className="block min-w-0 flex-1 break-words">
                                {r.areas.join(', ')}
                              </span>
                            ) : (
                              <span className="text-stone-300">—</span>
                            )}
                          </td>
                          <td data-label="Total" className="td md:text-center text-xs font-semibold tabular-nums text-stone-900">
                            {r.totalEquip}
                          </td>
                          <td data-label="Coverage" className="td">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2 min-w-0">
                                <div className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-stone-200">
                                  <div
                                    className={`absolute left-0 top-0 h-full rounded-full transition-all duration-500 ${r.coverage === 100 ? 'bg-emerald-600' : 'bg-stone-800'}`}
                                    style={{ width: `${r.coverage}%` }}
                                  />
                                </div>
                                <span className="text-[11px] font-medium tabular-nums text-stone-800 whitespace-nowrap">
                                  {r.inspectedCount}/{r.totalEquip} · {r.coverage}%
                                </span>
                              </div>
                              {r.passRate !== null && (
                                <span className="mt-0.5 block text-[11px] tabular-nums text-stone-400">{r.passRate}% pass ({r.passEquip} equip)</span>
                              )}
                            </div>
                          </td>
                          <td data-label="PASS" className="td md:text-center text-xs font-semibold tabular-nums text-stone-900">
                            {r.passEquip}
                          </td>
                          <td data-label="Needs Action" className="td md:text-center">
                            <div className="min-w-0 flex-1 whitespace-normal">
                              {r.openCount > 0 ? (
                                <StatusLabel tone="rose">{r.openCount} OPEN</StatusLabel>
                              ) : r.unsafeInspections > 0 ? (
                                <StatusLabel tone="emerald">CAPA done</StatusLabel>
                              ) : (
                                <span className="text-xs text-stone-300">—</span>
                              )}
                              {(r.resolvedCount + r.inProgressCount) > 0 && (
                                <div className="mt-0.5 text-[11px] leading-snug tabular-nums text-stone-400">
                                  {r.resolvedCount} resolved · {r.inProgressCount} in progress
                                </div>
                              )}
                            </div>
                          </td>
                          <td data-label="Pending" className="td md:text-center">
                            {r.notInspected > 0 ? (
                              <StatusLabel tone="amber">{r.notInspected} pending</StatusLabel>
                            ) : (
                              <StatusLabel tone="emerald">Complete</StatusLabel>
                            )}
                          </td>
                          <td data-label="Health" className="td md:text-center text-xs font-semibold tabular-nums">
                            <span className={r.health >= 80 ? 'text-emerald-700' : r.health >= 50 ? 'text-amber-700' : 'text-rose-700'}>{r.health}%</span>
                          </td>
                          <td data-label="PIC 1 Support" className="td md:text-center">
                            {r.supportPct === null ? (
                              <span className="text-xs text-stone-300">—</span>
                            ) : (
                              <div className="flex min-w-0 flex-1 flex-col items-end gap-1 md:flex-none md:items-center">
                                {(() => {
                                  const total = r.supportCount + r.selfCount + r.otherCount;
                                  const seg = (n: number) => (total > 0 ? `${(n / total) * 100}%` : '0%');
                                  return (
                                    <div
                                      className="flex h-1.5 w-full max-w-[150px] overflow-hidden rounded-full bg-stone-200"
                                      title={`${r.supportCount} supported by PIC 1 · ${r.selfCount} by PIC 2 · ${r.otherCount} by others`}
                                    >
                                      <div className="h-full bg-stone-900" style={{ width: seg(r.supportCount) }} />
                                      <div className="h-full bg-stone-500" style={{ width: seg(r.selfCount) }} />
                                      <div className="h-full bg-stone-300" style={{ width: seg(r.otherCount) }} />
                                    </div>
                                  );
                                })()}
                                <span className="text-[11px] font-medium tabular-nums text-stone-800 whitespace-nowrap">
                                  {r.supportPct}% supported ({r.supportCount})
                                </span>
                                <span className="text-[11px] tabular-nums text-stone-400 whitespace-nowrap">
                                  {r.selfCount} by PIC 2 · {r.otherCount} others
                                </span>
                              </div>
                            )}
                          </td>
                        </tr>
                        {expandedKey === r.key && (
                          <tr className="guest-detail-row bg-stone-50">
                            <td colSpan={9} className="td guest-detail-cell">
                              <div className="w-full rounded-lg border border-stone-200 bg-white p-3.5">
                                <p className="text-xs font-semibold text-stone-900">
                                  PIC 1 support detail — {r.pic?.name ?? 'Unassigned'}
                                </p>
                                <p className="mt-1 mb-3 text-[11px] leading-relaxed text-stone-500">
                                  Inspections each paired PIC 1 completed within this PIC 2&apos;s area.
                                  <span className="mx-1.5 text-stone-300">·</span>
                                  <span className="inline-block h-1.5 w-1.5 rounded-full bg-stone-900 align-middle" /> PIC 1 support
                                  <span className="mx-1 text-stone-300">·</span>
                                  <span className="inline-block h-1.5 w-1.5 rounded-full bg-stone-500 align-middle" /> PIC 2 self
                                  <span className="mx-1 text-stone-300">·</span>
                                  <span className="inline-block h-1.5 w-1.5 rounded-full bg-stone-300 align-middle" /> others
                                </p>
                                {(() => {
                                  const maxDone = Math.max(1, ...r.pairedPic1.map((p) => p.inspectionsDone));
                                  return (
                                    <div className="space-y-2.5">
                                      {r.pairedPic1.map((p) => (
                                        <div key={p.key} className="flex flex-col gap-1.5 text-xs sm:flex-row sm:items-center">
                                          <div className="min-w-0 shrink-0 sm:w-52">
                                            {p.pic?.name ? (
                                              <PicCell pic={p.pic} />
                                            ) : (
                                              <span className="text-[11px] italic text-stone-400">No PIC 1 assigned</span>
                                            )}
                                          </div>
                                          <div className="flex min-w-0 flex-1 items-center gap-2.5">
                                            <div className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-stone-200">
                                              <div
                                                className="absolute left-0 top-0 h-full rounded-full bg-stone-900 transition-all duration-500"
                                                style={{ width: `${(p.inspectionsDone / maxDone) * 100}%` }}
                                              />
                                            </div>
                                            <span className="text-[11px] tabular-nums text-stone-500 whitespace-nowrap">
                                              <strong className="font-medium text-stone-800">{p.inspectionsDone}</strong> inspections · {p.equipCount} equip paired
                                            </span>
                                          </div>
                                        </div>
                                      ))}
                                    </div>
                                  );
                                })()}
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
        </>
      )}
    </div>
  );
}

function Pagination({
  total, page, pageSize, onChange,
}: {
  total: number; page: number; pageSize: number; onChange: (p: number) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  if (totalPages <= 1) return null;

  const pages: (number | '…')[] = [];
  const win = 2;
  const lo = Math.max(1, page - win);
  const hi = Math.min(totalPages, page + win);
  if (lo > 1) { pages.push(1); if (lo > 2) pages.push('…'); }
  for (let i = lo; i <= hi; i++) pages.push(i);
  if (hi < totalPages) { if (hi < totalPages - 1) pages.push('…'); pages.push(totalPages); }

  return (
    <div className="flex flex-col items-center justify-between gap-2.5 border-t border-stone-200 bg-white px-3 py-3 sm:px-4 md:flex-row">
      <span className="text-xs tabular-nums text-stone-500 text-center break-words md:text-left">
        {total === 0 ? '0 results' : `${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, total)} of ${total}`}
      </span>
      <div className="flex flex-wrap items-center justify-center gap-0.5">
        <button onClick={() => onChange(page - 1)} disabled={page <= 1} aria-label="Previous page"
          className="inline-flex min-h-[40px] items-center justify-center gap-0.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-stone-600 transition-colors hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-30 sm:min-h-[34px]">
          <ChevronLeftIcon size={14} />
          <span>Prev</span>
        </button>
        {pages.map((p, idx) =>
          p === '…' ? (
            <span key={`e${idx}`} className="px-1 text-xs text-stone-400" aria-hidden="true">…</span>
          ) : (
            <button key={p} onClick={() => onChange(p as number)} aria-label={`Page ${p}`} aria-current={p === page ? 'page' : undefined}
              className={`inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg px-2 text-xs font-medium tabular-nums transition-colors sm:min-h-[34px] sm:min-w-[32px] ${p === page ? 'bg-stone-900 text-white hover:bg-stone-900' : 'text-stone-600 hover:bg-stone-100'}`}>
              {p}
            </button>
          )
        )}
        <button onClick={() => onChange(page + 1)} disabled={page >= totalPages} aria-label="Next page"
          className="inline-flex min-h-[40px] items-center justify-center gap-0.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-stone-600 transition-colors hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-30 sm:min-h-[34px]">
          <span>Next</span>
          <ChevronRightIcon size={14} />
        </button>
      </div>
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────

export default function GuestReportsPage() {
  return (
    <Suspense fallback={<div className="theme-light min-h-screen bg-stone-100 p-4 text-sm text-stone-500 md:p-8">Loading reports…</div>}>
      <GuestReportsInner />
    </Suspense>
  );
}

function GuestReportsInner() {
  const searchParams = useSearchParams();
  const supabase = getSupabaseClient();

  const [inspections, setInspections] = useState<InspectionRecord[]>([]);
  const [masterlist, setMasterlist] = useState<EquipmentMaster[]>([]);
  const [improvementsMap, setImprovementsMap] = useState<Map<string, ImprovementRecord>>(new Map());
  const [loading, setLoading] = useState(true);
  const [lastFetched, setLastFetched] = useState<Date | null>(null);
  const [viewingRecord, setViewingRecord] = useState<InspectionRecord | null>(null);
  const [viewingChecklist, setViewingChecklist] = useState<InspectionRecord | null>(null);
  const [showQrScanner, setShowQrScanner] = useState(false);
  const [qrError, setQrError] = useState<string | null>(null);

  // Filters (initialized from URL query params)
  const [searchQuery, setSearchQuery] = useState(searchParams.get('q') ?? '');
  const [selectedType, setSelectedType] = useState(() => {
    const t = searchParams.get('type');
    return t && t !== 'All' ? t : 'All';
  });
  const [selectedEntity, setSelectedEntity] = useState(searchParams.get('entity') ?? 'All');
  const [selectedFacility, setSelectedFacility] = useState(searchParams.get('facility') ?? 'All');
  const [selectedMonth, setSelectedMonth] = useState(searchParams.get('month') ?? '');
  const [selectedWeek, setSelectedWeek] = useState(() => normalizeWeek(searchParams.get('week') ?? ''));

  // Tab & pagination
  const [activeTab, setActiveTab] = useState<TabKey>(() => {
    const t = searchParams.get('tab');
    return t === 'unsafe' || t === 'safe' || t === 'uninspected' || t === 'report' ? t : 'uninspected';
  });
  const [unsafePage, setUnsafePage] = useState(1);
  const [safePage, setSafePage] = useState(1);
  const [uninspPage, setUninspPage] = useState(1);
  const [reportPage,    setReportPage]    = useState(1);
  const [coverageTab, setCoverageTab] = useState<'breakdown' | 'pic2'>(() =>
    searchParams.get('coverage') === 'pic2' ? 'pic2' : 'breakdown'
  );
  const [reloadTrigger, setReloadTrigger] = useState(0);
  const [copied, setCopied] = useState(false);
  const [exporting, setExporting] = useState(false);
  const exportProgress = useExportProgress();
  const liveExport = exportProgress.state;
  const [exportError, setExportError] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const recordsRef = useRef<HTMLDivElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
  }, []);

  // ── Keep URL in sync with filters (external system update) ──
  useEffect(() => {
    const params = new URLSearchParams();
    if (searchQuery) params.set('q', searchQuery);
    if (selectedEntity !== 'All') params.set('entity', selectedEntity);
    if (selectedFacility !== 'All') params.set('facility', selectedFacility);
    if (selectedType !== 'All') params.set('type', selectedType);
    if (selectedMonth) params.set('month', selectedMonth);
    if (selectedWeek) params.set('week', selectedWeek);
    if (activeTab !== 'uninspected') params.set('tab', activeTab);
    if (coverageTab !== 'breakdown') params.set('coverage', coverageTab);
    const qs = params.toString();
    window.history.replaceState(null, '', qs ? `?${qs}` : window.location.pathname);
  }, [searchQuery, selectedEntity, selectedFacility, selectedType, selectedMonth, selectedWeek, activeTab, coverageTab]);

  // ── "/" jumps to search (Esc clears it, inside the field or not) ──
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!target?.isContentEditable;

      if (e.key === 'Escape' && searchQuery && !typing) {
        if (viewingRecord || viewingChecklist || showQrScanner) return;
        setSearchQuery('');
        return;
      }

      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      if (typing) return;
      if (viewingRecord || viewingChecklist || showQrScanner) return;
      e.preventDefault();
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [viewingRecord, viewingChecklist, showQrScanner, searchQuery]);

  // ── Derived filter options from masterlist ──
  const uniqueEntities = useMemo(() => ['All', ...Array.from(new Set(masterlist.map(e => e.entity).filter(Boolean) as string[])).sort()], [masterlist]);
  const uniqueFacilities = useMemo(() => {
    const base = masterlist.filter(m => selectedEntity === 'All' || m.entity === selectedEntity);
    return ['All', ...Array.from(new Set(base.map(m => m.facility).filter(Boolean) as string[])).sort()];
  }, [masterlist, selectedEntity]);
  const equipmentTypeFilterOptions = useMemo(
    () => buildEquipmentTypeOptions(
      masterlist.map((e) => e.type),
      inspections.map((i) => i.equipment_type),
    ),
    [masterlist, inspections],
  );

  const monthOptions = useMemo(() => {
    return Array.from(new Set(inspections.map((i) => i.month_year).filter(Boolean))).sort().reverse();
  }, [inspections]);

  const weekOptions = useMemo(() => {
    const base = inspections.filter((i) => i.month_year === selectedMonth);
    return Array.from(new Set(base.map((i) => normalizeWeek(i.week)).filter(Boolean)))
      .sort((a, b) => weekNumber(a) - weekNumber(b));
  }, [inspections, selectedMonth]);

  // ── Fetch (guest: no auth required) ──
  useEffect(() => {
    const fetchData = async () => {
      setLoading(true);

      // NOTE: fetch ALL pages — inspections already exceeds PostgREST's 1000-row
      // default limit, and a truncated fetch silently drops the oldest records,
      // making inspected equipment reappear as "Not Inspected".
      const [inspData, masterData, impData] = await Promise.all([
        fetchAllRows<InspectionRecord>(
          supabase,
          'inspections',
          `*, equipment:equipment_id(location, facility, area, entity, pic_1:pic_1_id(id, name, phone, image_profile, image_contact), pic_2:pic_2_id(id, name, phone, image_profile, image_contact))`
        ),
        fetchAllRows<EquipmentMaster>(
          supabase,
          'equipment',
          'id, no_id, type, entity, facility, area, location, created_at, start_date, pic_1:pic_1_id(id, name, phone, image_profile, image_contact), pic_2:pic_2_id(id, name, phone, image_profile, image_contact)'
        ),
        fetchAllRows<ImprovementRecord>(supabase, 'improvements', '*'),
      ]);

      setInspections(inspData);
      setMasterlist(masterData);

      const map = new Map<string, ImprovementRecord>();
      impData.forEach((imp) => map.set(imp.inspection_id, imp));
      setImprovementsMap(map);

      setLastFetched(new Date());
      setLoading(false);
    };

    fetchData();
  }, [supabase, reloadTrigger]);

  // ── QR code scan: resolve equipment and open its latest inspection ──
  const handleQrScan = (scanned: string) => {
    setShowQrScanner(false);
    setQrError(null);

    let value = scanned.trim();

    // Some scanners return the payload URL-encoded; normalize it first.
    try {
      const decoded = decodeURIComponent(value);
      if (decoded !== value) value = decoded.trim();
    } catch {
      // keep original value if decoding fails
    }

    const lower = value.toLowerCase();

    // Legacy ID tags encoded "{TYPE}-{no_id}" (e.g. "APAR-D1-001"), newer ones
    // encode the equipment's UUID directly. no_id in the masterlist is just "D1-001".
    const LEGACY_PREFIXES = ['apar', 'alarm', 'hydrant', 'emergency', 'exit'];

    const match =
      masterlist.find((e) => e.id === value) ||
      masterlist.find((e) => e.no_id.toLowerCase() === lower) ||
      masterlist.find((e) => {
        const noId = e.no_id.toLowerCase();
        return LEGACY_PREFIXES.some((p) => lower === `${p}-${noId}`) || lower.endsWith(`-${noId}`);
      });

    if (!match) {
      setQrError(`No equipment found for scanned code: "${value.slice(0, 50)}". Try again or search manually.`);
      return;
    }

    // Show the latest inspection for this equipment in the filled checklist template
    const latestInspection = inspections.find((i) => i.equipment_id === match.id);
    if (latestInspection) {
      setViewingChecklist(latestInspection);
    } else {
      setQrError(`No inspection recorded yet for "${match.no_id}". Shown below in the uninspected list.`);
      setSearchQuery(match.no_id);
      setActiveTab('uninspected');
    }
  };

  // ── Apply filters to inspections ──
  const filteredInspections = useMemo(() => {
    return inspections.filter((item) => {
      const matchSearch =
        item.equipment_no_id.toLowerCase().includes(searchQuery.toLowerCase()) ||
        item.inspector_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        item.equipment_type.toLowerCase().includes(searchQuery.toLowerCase());

      const matchType = selectedType === 'All' || item.equipment_type === selectedType;
      const entity = item.equipment?.entity ?? '';
      const facility = item.equipment?.facility ?? '';
      const matchEntity = selectedEntity === 'All' || entity === selectedEntity;
      const matchFacility = selectedFacility === 'All' || facility === selectedFacility;

      const matchMonth = !selectedMonth || item.month_year === selectedMonth;
      const matchWeek = !selectedWeek || normalizeWeek(item.week) === selectedWeek;

      return matchSearch && matchType && matchEntity && matchFacility && matchMonth && matchWeek;
    });
  }, [inspections, searchQuery, selectedType, selectedEntity, selectedFacility, selectedMonth, selectedWeek]);

  // ── Apply same filters to masterlist for coverage ──
  // Equipment added to the masterlist AFTER the selected period is excluded, so new
  // equipment never inflates the "uninspected" count of past periods.
  // With "All Weeks" active, the cut-off is the latest week that actually has inspection data.
  const periodEndDate = useMemo(
    () => getPeriodEndDate(selectedMonth, selectedWeek, weekOptions),
    [selectedMonth, selectedWeek, weekOptions]
  );
  // Entity/facility/period scope for coverage. The type filter is applied on top
  // so the coverage breakdown can keep listing every type while one is selected.
  const coverageMasterlist = useMemo(() => {
    return masterlist.filter((m) => {
      const matchEntity = selectedEntity === 'All' || m.entity === selectedEntity;
      const matchFacility = selectedFacility === 'All' || m.facility === selectedFacility;
      return matchEntity && matchFacility && equipmentExistsInPeriod(m, periodEndDate);
    });
  }, [masterlist, selectedEntity, selectedFacility, periodEndDate]);
  const filteredMasterlist = useMemo(() => {
    return selectedType === 'All'
      ? coverageMasterlist
      : coverageMasterlist.filter((m) => m.type === selectedType);
  }, [coverageMasterlist, selectedType]);

  const unsafeRows = useMemo(() => filteredInspections.filter(i => i.status !== 'PASS'), [filteredInspections]);
  const safeRows = useMemo(() => filteredInspections.filter(i => i.status === 'PASS'), [filteredInspections]);
  const resolvedCount = useMemo(
    () => unsafeRows.filter((i) => improvementsMap.get(i.id)?.status === 'RESOLVED').length,
    [unsafeRows, improvementsMap]
  );
  const inProgressCount = useMemo(
    () => unsafeRows.filter((i) => improvementsMap.get(i.id)?.status === 'IN_PROGRESS').length,
    [unsafeRows, improvementsMap]
  );
  const openCount = useMemo(
    () => unsafeRows.filter((i) => {
      const imp = improvementsMap.get(i.id);
      return !imp || imp.status === 'OPEN';
    }).length,
    [unsafeRows, improvementsMap]
  );

  const totalInspections = filteredInspections.length;
  const safeCount = safeRows.length;
  const unsafeCount = unsafeRows.length;
  const healthScore = totalInspections > 0
    ? Math.round(((safeCount + resolvedCount + inProgressCount) / totalInspections) * 100)
    : 100;

  const periodText = useMemo(() => {
    if (selectedMonth && selectedWeek) return `${selectedWeek} · ${formatMonthYear(selectedMonth)}`;
    if (selectedMonth) return formatMonthYear(selectedMonth);
    return 'All Recorded Dates';
  }, [selectedMonth, selectedWeek]);

  const hasPeriodFilter = selectedMonth !== '' || selectedWeek !== '';

  // ── Coverage / "Not inspected" ──
  // Inspected scope matches the masterlist scope (type/entity/facility) PLUS the selected
  // period (month/week), so "inspected" only counts equipment that was inspected during the
  // selected week. This keeps the "not inspected" count accurate per week without mutating
  // or affecting any previously saved inspection/report data.
  const coveragePeriodInspections = useMemo(() => {
    return inspections.filter((item) => {
      const entity = item.equipment?.entity ?? '';
      const facility = item.equipment?.facility ?? '';
      const matchEntity = selectedEntity === 'All' || entity === selectedEntity;
      const matchFacility = selectedFacility === 'All' || facility === selectedFacility;
      const matchMonth = !selectedMonth || item.month_year === selectedMonth;
      const matchWeek = !selectedWeek || normalizeWeek(item.week) === selectedWeek;
      return matchEntity && matchFacility && matchMonth && matchWeek;
    });
  }, [inspections, selectedEntity, selectedFacility, selectedMonth, selectedWeek]);
  const scopeInspections = useMemo(() => {
    return selectedType === 'All'
      ? coveragePeriodInspections
      : coveragePeriodInspections.filter((item) => item.equipment_type === selectedType);
  }, [coveragePeriodInspections, selectedType]);

  // Match by the real equipment primary key (robust vs no_id string/whitespace
  // mismatches). Fall back to normalized no_id + type so equipment that was
  // deleted & recreated (new UUID, same physical unit) is NOT falsely listed
  // as "Not Inspected" when its inspection still exists under the old UUID.
  const inspectedEquipmentIds = useMemo(
    () => new Set(scopeInspections.map(i => i.equipment_id)),
    [scopeInspections]
  );
  const inspectedCoverageKeys = useMemo(
    () => new Set(scopeInspections.map((i) => coverageKey(i.equipment_no_id, i.equipment_type))),
    [scopeInspections]
  );
  const isInspected = useMemo(() => {
    const ids = inspectedEquipmentIds;
    const keys = inspectedCoverageKeys;
    return (m: EquipmentMaster) =>
      ids.has(m.id) || keys.has(coverageKey(m.no_id, m.type));
  }, [inspectedEquipmentIds, inspectedCoverageKeys]);

  const totalMasterlistCount = filteredMasterlist.length;
  const inspectedMasterlist = useMemo(
    () => filteredMasterlist.filter((m) => isInspected(m)),
    [filteredMasterlist, isInspected]
  );
  const inspectedCount = inspectedMasterlist.length;
  const notInspectedCount = Math.max(0, totalMasterlistCount - inspectedCount);

  // ★ Uninspected equipment list from the masterlist
  const uninspectedRows = useMemo(() => {
    return filteredMasterlist
      .filter((m) => !isInspected(m))
      .sort((a, b) => a.no_id.localeCompare(b.no_id));
  }, [filteredMasterlist, isInspected]);

  // Reset pages when filters change
  const filterSignature = [searchQuery, selectedType, selectedEntity, selectedFacility, selectedMonth, selectedWeek].join('|');
  const [prevFilterSignature, setPrevFilterSignature] = useState(filterSignature);
  if (prevFilterSignature !== filterSignature) {
    setPrevFilterSignature(filterSignature);
    setUnsafePage(1);
    setSafePage(1);
    setUninspPage(1);
    setReportPage(1);
  }
  // ── Pagination slices ──
  const unsafeSlice = useMemo(() => unsafeRows.slice((unsafePage - 1) * PAGE_SIZE, unsafePage * PAGE_SIZE), [unsafeRows, unsafePage]);
  const safeSlice = useMemo(() => safeRows.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE), [safeRows, safePage]);
  const uninspSlice = useMemo(() => uninspectedRows.slice((uninspPage - 1) * PAGE_SIZE, uninspPage * PAGE_SIZE), [uninspectedRows, uninspPage]);
  const reportSlice = useMemo(() => filteredInspections.slice((reportPage - 1) * PAGE_SIZE, reportPage * PAGE_SIZE), [filteredInspections, reportPage]);

  const setThisMonth = () => {
    const now = new Date();
    setSelectedMonth(`${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`);
    setSelectedWeek('');
  };
  const clearDates = () => {
    setSelectedMonth('');
    setSelectedWeek('');
  };
  const resetFilters = () => {
    setSearchQuery('');
    setSelectedEntity('All');
    setSelectedFacility('All');
    setSelectedType('All');
    setSelectedMonth('');
    setSelectedWeek('');
  };
  const hasActiveFilters =
    searchQuery !== '' ||
    selectedEntity !== 'All' ||
    selectedFacility !== 'All' ||
    selectedType !== 'All' ||
    selectedMonth !== '' ||
    selectedWeek !== '';

  // KPI quick-jump: switch to the matching records tab and bring it into view.
  const goToTab = (tab: TabKey) => {
    setActiveTab(tab);
    if (tab === 'uninspected') setUninspPage(1);
    else if (tab === 'unsafe') setUnsafePage(1);
    else if (tab === 'safe') setSafePage(1);
    else setReportPage(1);
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    recordsRef.current?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  };

  // Copy the current URL (filters + tab + coverage are all in the query string).
  const copyLink = async () => {
    const url = window.location.href;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch { /* clipboard unavailable */ }
      ta.remove();
    }
    setCopied(true);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopied(false), 1800);
  };

  // Export every filtered row of the active tab (not just the visible page).
  const exportRowCount =
    activeTab === 'uninspected' ? uninspectedRows.length
      : activeTab === 'safe' ? safeRows.length
        : activeTab === 'unsafe' ? unsafeRows.length
          : filteredInspections.length;

  const exportActiveExcel = async () => {
    if (exporting || loading || !hasPeriodFilter || exportRowCount === 0) return;
    setExporting(true);
    setExportError(null);
    const tabTitle =
      activeTab === 'report'
        ? 'Inspection report'
        : activeTab === 'unsafe'
          ? 'Needs attention'
          : activeTab === 'safe'
            ? 'Safe conditions'
            : 'Uninspected equipment';
    const session = exportProgress.start(`Guest export · ${tabTitle}`);

    try {
      // Dynamically imported so ExcelJS stays out of the initial page bundle.
      const { exportGuestExcel, guestExcelFilename } = await import('@/app/lib/guestExcel');
      const filters: GuestExportFilter[] = [];
      if (searchQuery.trim()) filters.push({ label: 'Search', value: searchQuery.trim() });
      if (selectedType !== 'All') filters.push({ label: 'Type', value: selectedType });
      if (selectedEntity !== 'All') filters.push({ label: 'Entity', value: selectedEntity });
      if (selectedFacility !== 'All') filters.push({ label: 'Facility', value: selectedFacility });
      if (selectedMonth) filters.push({ label: 'Month', value: selectedMonth });
      if (selectedWeek) filters.push({ label: 'Week', value: selectedWeek });

      const shared = {
        filters,
        periodLabel: periodText,
        generatedAt: new Date(),
        filename: guestExcelFilename(activeTab, selectedMonth, selectedWeek),
        onProgress: session.onProgress,
        signal: session.signal,
      };

      if (activeTab === 'uninspected') {
        const rows: GuestEquipmentExportRow[] = uninspectedRows.map((e) => ({
          no_id: e.no_id,
          type: e.type,
          entity: e.entity ?? '',
          facility: e.facility ?? '',
          area: e.area ?? '',
          location: e.location ?? '',
          pic_1: e.pic_1?.name ?? '',
          pic_2: e.pic_2?.name ?? '',
        }));
        await exportGuestExcel({
          ...shared,
          tab: 'uninspected',
          rows,
          totalMasterlist: totalMasterlistCount,
        });
      } else {
        const sourceRows = activeTab === 'safe' ? safeRows : activeTab === 'unsafe' ? unsafeRows : filteredInspections;
        const rows: GuestInspectionExportRow[] = sourceRows.map((item) => {
          const imp = improvementsMap.get(item.id);
          return {
            id: item.id,
            equipment_no_id: item.equipment_no_id,
            equipment_type: item.equipment_type,
            entity: item.equipment?.entity ?? '',
            facility: item.equipment?.facility ?? '',
            area: item.equipment?.area ?? '',
            location: item.equipment?.location ?? '',
            inspection_date: item.inspection_date,
            week: item.week,
            month_year: item.month_year,
            pic_1: item.equipment?.pic_1?.name ?? '',
            pic_2: item.equipment?.pic_2?.name ?? '',
            inspector_name: item.inspector_name,
            is_pass: item.status === 'PASS',
            is_refill: item.status === 'PASS' && isRefillSkipped(item),
            capa_status: imp?.status ?? '',
            remarks: item.remarks ?? '',
            action_taken: item.action_taken ?? '',
            photo_urls: (item.photo_url || '').split(',').map((p) => p.trim()).filter(Boolean),
          };
        });
        await exportGuestExcel({
          ...shared,
          tab: activeTab,
          rows,
        });
      }
      exportProgress.complete();
    } catch (err) {
      if (isExportAbortError(err)) return;
      console.error('Guest Excel export failed', err);
      exportProgress.fail();
      setExportError('Excel export failed. Please try again.');
    } finally {
      setExporting(false);
    }
  };

  // ─── Render ──────────────────────────────────────────────────────────────

  const renderInspectionTable = (rows: InspectionRecord[], isUnsafe: boolean) => {
    return (
      <div className="min-w-0">
        {loading ? (
          <div className="flex flex-col items-center gap-3 py-20 text-stone-500">
            <div className="h-6 w-6 animate-spin rounded-full border-2 border-stone-200 border-t-stone-800" />
            <p className="text-xs">Loading reports…</p>
          </div>
        ) : rows.length === 0 ? (
          <div className="px-4 py-16 text-center">
            <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full border border-stone-200 bg-stone-50 text-stone-400">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                {isUnsafe ? <polyline points="20 6 9 17 4 12" /> : <circle cx="12" cy="12" r="9" />}
              </svg>
            </div>
            <p className="text-sm text-stone-500">{isUnsafe ? 'No unsafe conditions found.' : 'No safe records match your filters.'}</p>
          </div>
        ) : (
          <>
            <div className="w-full min-w-0 overflow-x-auto">
              <table className="guest-cards w-full text-left min-w-[720px] md:min-w-[950px] md:table-fixed xl:min-w-0">
                <thead>
                  <tr className="border-b border-stone-200 bg-stone-50/80">
                    <th className="th md:w-[8%]">Equipment ID</th>
                    <th className="th md:w-[13%]">Type</th>
                    <th className="th md:w-[14%]">Entity / facility</th>
                    <th className="th md:w-[14%]">Area / location</th>
                    <th className="th md:w-[11%]">Date / period</th>
                    <th className="th md:w-[12%]">PIC 1</th>
                    <th className="th md:w-[10%]">PIC 2</th>
                    {isUnsafe && <th className="th md:w-[10%]">CAPA status</th>}
                    <th className="th md:w-[8%] md:px-2 text-right">Detail</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {rows.map((item) => {
                    const entity = item.equipment?.entity ?? '';
                    const facility = item.equipment?.facility ?? '';
                    return (
                      <tr
                        key={item.id}
                        onClick={() => setViewingRecord(item)}
                        className="cursor-pointer transition-colors hover:bg-stone-50"
                      >
                        <td data-label="Equipment ID" className="td font-mono text-xs font-semibold text-stone-900">
                          <span className="block truncate">{item.equipment_no_id}</span>
                        </td>
                        <td data-label="Type" className="td">
                          <span className={`block truncate text-xs font-medium ${TYPE_TEXT_COLOR[item.equipment_type] ?? 'text-stone-600'}`} title={item.equipment_type}>{item.equipment_type}</span>
                        </td>
                        <td data-label="Entity / Facility" className="td text-xs">
                          <div className="min-w-0 flex-1 whitespace-normal">
                            {entity && <div className="font-medium text-stone-800 break-words" title={entity}>{entity}</div>}
                            {facility && <div className="text-[11px] text-stone-500 break-words" title={facility}>{facility}</div>}
                            {!entity && !facility && <span className="text-stone-300">—</span>}
                          </div>
                        </td>
                        <td data-label="Area / Location" className="td text-xs text-stone-500">
                          <span className="block min-w-0 flex-1 truncate" title={[item.equipment?.area, item.equipment?.location].filter(Boolean).join(' · ') || undefined}>
                            {[item.equipment?.area, item.equipment?.location].filter(Boolean).join(' · ') || (item.equipment?.area || '—')}
                          </span>
                        </td>
                        <td data-label="Date / Period" className="td text-xs tabular-nums">
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-stone-700">{item.inspection_date}</div>
                            <div className="truncate text-[11px] text-stone-400">{item.week} ({item.month_year})</div>
                          </div>
                        </td>
                        <td data-label="PIC 1" className="td">
                          <PicCell pic={item.equipment?.pic_1} />
                        </td>
                        <td data-label="PIC 2" className="td">
                          <PicCell pic={item.equipment?.pic_2} />
                        </td>
                        {isUnsafe && (
                          <td data-label="CAPA Status" className="td">
                            <CapaStatusBadge improvement={improvementsMap.get(item.id)} />
                          </td>
                        )}
                        <td data-label="Action" className="td md:px-2 text-right">
                          <button
                            onClick={(e) => { e.stopPropagation(); setViewingRecord(item); }}
                            className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 whitespace-nowrap transition-colors hover:border-stone-300 hover:bg-stone-50 hover:text-stone-900 md:min-h-[32px] md:px-2 xl:px-3"
                          >
                            Details
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pagination
              total={isUnsafe ? unsafeRows.length : safeRows.length}
              page={isUnsafe ? unsafePage : safePage}
              pageSize={PAGE_SIZE}
              onChange={isUnsafe ? setUnsafePage : setSafePage}
            />
          </>
        )}
      </div>
    );
  };

  // ★ Uninspected equipment table
  const renderUninspectedTable = () => {
    return (
      <div className="min-w-0">
        {loading ? (
          <div className="flex flex-col items-center gap-3 py-20 text-stone-500">
            <div className="h-6 w-6 animate-spin rounded-full border-2 border-stone-200 border-t-stone-800" />
            <p className="text-xs">Loading equipment…</p>
          </div>
        ) : uninspSlice.length === 0 ? (
          <div className="px-4 py-16 text-center">
            <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full border border-stone-200 bg-stone-50 text-stone-400">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <polyline points="20 6 9 17 4 12" />
              </svg>
            </div>
            <p className="text-sm text-stone-500">
              {notInspectedCount === 0
                ? 'All equipment in the masterlist has been inspected. No pending items.'
                : 'No uninspected equipment match your filters.'}
            </p>
          </div>
        ) : (
          <>
            <div className="w-full min-w-0 overflow-x-auto">
              <table className="guest-cards w-full text-left min-w-[680px] md:min-w-[900px] md:table-fixed xl:min-w-0">
                <thead>
                  <tr className="border-b border-stone-200 bg-stone-50/80">
                    <th className="th md:w-[14%]">Equipment ID</th>
                    <th className="th md:w-[13%]">Type</th>
                    <th className="th md:w-[16%]">Entity / facility</th>
                    <th className="th md:w-[15%]">Area / location</th>
                    <th className="th md:w-[14%]">PIC 1</th>
                    <th className="th md:w-[14%]">PIC 2</th>
                    <th className="th md:w-[14%] text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {uninspSlice.map((equip) => (
                    <tr key={equip.id} className="transition-colors hover:bg-stone-50">
                      <td data-label="Equipment ID" className="td font-mono text-xs font-semibold text-stone-900">
                        <span className="block truncate">{equip.no_id}</span>
                      </td>
                      <td data-label="Type" className="td">
                        <span className={`block truncate text-xs font-medium ${TYPE_TEXT_COLOR[equip.type] ?? 'text-stone-600'}`} title={equip.type}>{equip.type}</span>
                      </td>
                      <td data-label="Entity / Facility" className="td text-xs">
                        <div className="min-w-0 flex-1 whitespace-normal">
                          {equip.entity && <div className="font-medium text-stone-800 break-words" title={equip.entity}>{equip.entity}</div>}
                          {equip.facility && <div className="text-[11px] text-stone-500 break-words" title={equip.facility}>{equip.facility}</div>}
                          {!equip.entity && !equip.facility && <span className="text-stone-300">—</span>}
                        </div>
                      </td>
                      <td data-label="Area / Location" className="td text-xs text-stone-500">
                        <span className="block min-w-0 flex-1 truncate" title={[equip.area, equip.location].filter(Boolean).join(' · ') || undefined}>
                          {[equip.area, equip.location].filter(Boolean).join(' · ') || (equip.area || '—')}
                        </span>
                      </td>
                      <td data-label="PIC 1" className="td">
                        <PicCell pic={equip.pic_1} />
                      </td>
                      <td data-label="PIC 2" className="td">
                        <PicCell pic={equip.pic_2} />
                      </td>
                      <td data-label="Status" className="td text-right">
                        <StatusLabel tone="amber">Not inspected</StatusLabel>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination
              total={uninspectedRows.length}
              page={uninspPage}
              pageSize={PAGE_SIZE}
              onChange={setUninspPage}
            />
          </>
        )}
      </div>
    );
  };

  // ★ Inspection Result Report table
  const renderReport = () => {
    const entityLabel = selectedEntity === 'All' ? 'All Entities' : selectedEntity;
    const facilityLabel = selectedFacility === 'All' ? 'All Facilities' : selectedFacility;

    return (
      <div className="min-w-0">
        {loading ? (
          <div className="flex flex-col items-center gap-3 py-20 text-stone-500">
            <div className="h-6 w-6 animate-spin rounded-full border-2 border-stone-200 border-t-stone-800" />
            <p className="text-xs">Loading report…</p>
          </div>
        ) : reportSlice.length === 0 ? (
          <div className="px-4 py-16 text-center">
            <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full border border-stone-200 bg-stone-50 text-stone-400">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
              </svg>
            </div>
            <p className="text-sm text-stone-500">No inspection results match your filters.</p>
          </div>
        ) : (
          <>
            {/* ── Report masthead ── */}
            <div className="border-b border-stone-200 px-4 py-4 sm:px-5 sm:py-5">
              <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
                <div className="flex min-w-0 items-start gap-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/logoyj.jpeg"
                    alt="Company logo"
                    className="h-11 w-11 shrink-0 rounded-lg border border-stone-200 bg-white object-contain p-1 sm:h-12 sm:w-12"
                    draggable={false}
                  />
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold tracking-tight text-stone-900 break-words sm:text-base">Inspection Result Report</h3>
                    <p className="mt-1 text-xs text-stone-500 break-words">
                      <span className="font-medium text-stone-800">{entityLabel}</span>
                      <span className="mx-1.5 text-stone-300">·</span>
                      <span className="text-stone-600">{facilityLabel}</span>
                    </p>
                    <p className="mt-0.5 text-xs tabular-nums text-stone-400 break-words">
                      {periodText} <span className="mx-1 text-stone-300">·</span> {totalInspections} inspection results
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 flex-row flex-wrap items-end gap-x-4 gap-y-1 md:flex-col md:items-end md:gap-1.5">
                  <div className="flex items-baseline gap-2">
                    <span className="text-2xl font-semibold leading-none tracking-tight tabular-nums text-stone-900 sm:text-3xl">{healthScore}%</span>
                    <span className="text-xs text-stone-500">pass rate</span>
                  </div>
                  <p className="text-[11px] tabular-nums leading-relaxed text-stone-500 md:text-right">
                    {safeCount} PASS · {resolvedCount} resolved · {inProgressCount} in progress · {openCount} needs action
                  </p>
                </div>
              </div>
            </div>

            {/* ── Result table with inspection photos ── */}
            <div className="w-full min-w-0 overflow-x-auto">
              <table className="guest-cards w-full text-left min-w-[720px] md:min-w-[880px] xl:min-w-[1024px]">
                <thead>
                  <tr className="border-b border-stone-200 bg-stone-50/80">
                    <th className="th">Photo</th>
                    <th className="th">Equipment ID</th>
                    <th className="th">Type</th>
                    <th className="th">Entity / facility</th>
                    <th className="th">Date / period</th>
                    <th className="th">Inspector</th>
                    <th className="th">Status</th>
                    <th className="th">Remarks</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {reportSlice.map((item) => {
                    const entity = item.equipment?.entity ?? '';
                    const facility = item.equipment?.facility ?? '';
                    const photos = (item.photo_url || '').split(',').map((p) => p.trim()).filter(Boolean);
                    const isPass = item.status === 'PASS';
                    return (
                      <tr
                        key={item.id}
                        onClick={() => setViewingRecord(item)}
                        className="cursor-pointer transition-colors hover:bg-stone-50"
                      >
                        <td data-label="Photo" className="td">
                          {photos.length > 0 ? (
                            <ProtectedImage
                              src={photos[0]}
                              alt={`${item.equipment_no_id} inspection photo`}
                              onPreview={() => setViewingRecord(item)}
                              className="h-12 w-16 rounded-md border border-stone-200 object-cover"
                            />
                          ) : (
                            <span className="inline-flex h-12 w-16 items-center justify-center rounded-md border border-stone-200 bg-stone-50 text-stone-300">
                              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                                <rect x="3" y="3" width="18" height="18" rx="2" />
                                <circle cx="9" cy="9" r="2" />
                                <path d="m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21" />
                              </svg>
                            </span>
                          )}
                        </td>
                        <td data-label="Equipment ID" className="td font-mono text-xs font-semibold text-stone-900">
                          {item.equipment_no_id}
                        </td>
                        <td data-label="Type" className="td">
                          <span className={`text-xs font-medium ${TYPE_TEXT_COLOR[item.equipment_type] ?? 'text-stone-600'}`}>{item.equipment_type}</span>
                        </td>
                        <td data-label="Entity / Facility" className="td text-xs">
                          <div className="min-w-0 flex-1 whitespace-normal">
                            {entity && <div className="font-medium text-stone-800 break-words" title={entity}>{entity}</div>}
                            {facility && <div className="text-[11px] text-stone-500 break-words" title={facility}>{facility}</div>}
                            {!entity && !facility && <span className="text-stone-300">—</span>}
                          </div>
                        </td>
                        <td data-label="Date / Period" className="td text-xs tabular-nums">
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-stone-700">{item.inspection_date}</div>
                            <div className="truncate text-[11px] text-stone-400">{item.week} ({item.month_year})</div>
                          </div>
                        </td>
                        <td data-label="Inspector" className="td text-xs text-stone-600">{item.inspector_name}</td>
                        <td data-label="Status" className="td">
                          {(() => {
                            const improvement = improvementsMap.get(item.id);
                            const shownAsCapa = !isPass && !!improvement;
                            if (shownAsCapa) {
                              return <CapaStatusBadge improvement={improvement} />;
                            }
                            if (isPass) {
                              return <StatusLabel tone="emerald">{isRefillSkipped(item) ? 'PASS · REFILL' : 'PASS'}</StatusLabel>;
                            }
                            return <StatusLabel tone="rose">NEEDS ATTENTION</StatusLabel>;
                          })()}
                        </td>
                        <td data-label="Remarks" className="td whitespace-normal text-xs leading-relaxed text-stone-600">
                          {item.remarks || <span className="text-stone-400">No remarks</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pagination
              total={filteredInspections.length}
              page={reportPage}
              pageSize={PAGE_SIZE}
              onChange={setReportPage}
            />
          </>
        )}
      </div>
    );
  };

  return (
    <div className="theme-light guest-report min-h-screen w-full overflow-x-clip bg-stone-100 text-stone-800">
      <div className="w-full p-3 sm:p-4 md:p-6 lg:p-8">
        <div className="mx-auto w-full max-w-7xl min-w-0 space-y-4 sm:space-y-6">

          {/* ── Header ── */}
          <div className="panel min-w-0 overflow-hidden">
            <div className="flex flex-col gap-3 p-4 sm:p-5 md:p-6 lg:flex-row lg:items-start lg:justify-between">
              <div className="flex min-w-0 items-start gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/logoyj.jpeg"
                  alt=""
                  className="h-10 w-10 shrink-0 rounded-lg border border-stone-200 bg-white object-contain p-1 sm:h-11 sm:w-11"
                  draggable={false}
                />
                <div className="min-w-0">
                  <h1 className="text-xl font-semibold tracking-tight text-stone-900 break-words sm:text-2xl">Inspection Reports</h1>
                  <p className="mt-1 max-w-2xl text-xs leading-relaxed text-stone-500">
                    Safety conditions, equipment coverage, and pending inspections.
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2 pl-[52px] lg:pl-0">
                {lastFetched && (
                  <span className="hidden text-[11px] text-stone-400 sm:inline">
                    Updated {lastFetched.toLocaleTimeString()}
                  </span>
                )}
                <button
                  type="button"
                  onClick={copyLink}
                  aria-label={copied ? 'Link copied' : 'Copy link to this view'}
                  className="btn btn-ghost min-h-[40px] items-center gap-1.5 px-2.5 py-2 text-xs sm:min-h-[36px] sm:px-3"
                  title={copied ? 'Link copied to clipboard' : 'Copy a link to this exact view (filters, tab, coverage)'}
                >
                  {copied ? <CheckIcon size={14} className="text-emerald-600" /> : <LinkIcon size={14} />}
                  <span className="hidden sm:inline">{copied ? 'Link copied' : 'Copy link'}</span>
                </button>
                <button
                  type="button"
                  onClick={exportActiveExcel}
                  disabled={loading || exporting || !hasPeriodFilter || exportRowCount === 0}
                  aria-label={exporting ? 'Preparing Excel export' : 'Export the active tab as Excel'}
                  aria-busy={exporting || undefined}
                  className="btn btn-ghost min-h-[40px] items-center gap-1.5 px-2.5 py-2 text-xs sm:min-h-[36px] sm:px-3"
                  title={
                    !hasPeriodFilter
                      ? 'Pick a period to export records'
                      : exporting
                        ? liveExport
                          ? `${liveExport.label} — ${liveExport.detail}`
                          : 'Preparing Excel workbook…'
                        : `Export ${exportRowCount} ${activeTab} row${exportRowCount === 1 ? '' : 's'} as Excel`
                  }
                >
                  {exporting ? (
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="animate-spin" aria-hidden="true">
                      <path d="M21 12a9 9 0 1 1-6.219-8.56" />
                    </svg>
                  ) : (
                    <DownloadIcon size={14} />
                  )}
                  <span className="hidden sm:inline">
                    {exporting
                      ? (liveExport ? `${liveExport.percent}%` : 'Preparing…')
                      : 'Export Excel'}
                  </span>
                </button>
                {exportError && (
                  <span role="alert" className="basis-full text-[11px] font-medium text-rose-600 lg:order-last lg:basis-full lg:text-right">
                    {exportError}
                  </span>
                )}
                <span role="status" aria-live="polite" className="sr-only">
                  {copied ? 'Link copied to clipboard' : ''}
                </span>
                <button
                  onClick={() => { setLoading(true); setReloadTrigger((t) => t + 1); }} disabled={loading}
                  className="btn btn-ghost min-h-[40px] items-center gap-1.5 px-3 py-2 text-xs sm:min-h-[36px]"
                  title="Refresh data"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={loading ? 'animate-spin' : ''}>
                    <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
                    <path d="M21 3v5h-5" />
                    <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
                    <path d="M3 21v-5h5" />
                  </svg>
                  Refresh
                </button>
              </div>
            </div>

            <div className="space-y-3 border-t border-stone-200 p-4 sm:p-5 md:px-6">

            {/* Filter row 1: search, entity, facility, type */}
            <div className="flex flex-wrap items-end gap-2 sm:gap-3">
              <div className="w-full min-w-0 sm:flex-1 sm:min-w-[160px] lg:min-w-[200px]">
                <label className="field-label">Search</label>
                <div className="flex min-w-0 items-center gap-2">
                  <div className="relative min-w-0 flex-1">
                    <SearchIcon size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
                    <input
                      ref={searchInputRef}
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape' && searchQuery) {
                          e.preventDefault();
                          setSearchQuery('');
                        }
                      }}
                      placeholder="ID, inspector, type…"
                      aria-label="Search inspections"
                      title="Press / to focus search"
                      className="input min-w-0 w-full pl-8 pr-9 text-xs"
                    />
                    {searchQuery ? (
                      <button
                        type="button"
                        onClick={() => { setSearchQuery(''); searchInputRef.current?.focus(); }}
                        aria-label="Clear search"
                        title="Clear search"
                        className="absolute right-1 top-1/2 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-stone-400 transition-colors hover:bg-stone-100 hover:text-stone-700"
                      >
                        <XIcon size={13} />
                      </button>
                    ) : (
                      <kbd
                        aria-hidden="true"
                        className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 rounded border border-stone-200 bg-stone-50 px-1.5 py-0.5 font-sans text-[10px] font-medium leading-none text-stone-400 sm:inline-block"
                      >
                        /
                      </kbd>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => { setQrError(null); setShowQrScanner(true); }}
                    className="btn btn-primary min-h-[40px] shrink-0 px-2.5 sm:px-3 py-2 text-xs flex items-center gap-1.5 whitespace-nowrap"
                    title="Scan an equipment ID tag QR code to view its latest inspection result"
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <rect x="3" y="3" width="7" height="7" rx="1" />
                      <rect x="14" y="3" width="7" height="7" rx="1" />
                      <rect x="3" y="14" width="7" height="7" rx="1" />
                      <path d="M14 14h3v3h-3zM14 21h3M21 14h.01M21 21h.01" />
                    </svg>
                    <span className="hidden min-[380px]:inline">Scan QR</span>
                    <span className="min-[380px]:hidden">Scan</span>
                  </button>
                </div>
              </div>
              <div className="w-full min-w-0 sm:w-[calc(50%-6px)] lg:flex-1 lg:min-w-[140px]">
                <label className="field-label">Entity</label>
                <select value={selectedEntity} onChange={(e) => { const v = e.target.value; setSelectedEntity(v); if (v !== selectedEntity) setSelectedFacility('All'); }} className="input min-w-0 text-xs">
                  {uniqueEntities.map(e => <option key={e} value={e}>{e === 'All' ? 'All Entities' : e}</option>)}
                </select>
              </div>
              <div className="w-full min-w-0 sm:w-[calc(50%-6px)] lg:flex-1 lg:min-w-[140px]">
                <label className="field-label">Facility</label>
                <select value={selectedFacility} onChange={(e) => setSelectedFacility(e.target.value)} className="input min-w-0 text-xs">
                  {uniqueFacilities.map(f => <option key={f} value={f}>{f === 'All' ? 'All Facilities' : f}</option>)}
                </select>
              </div>
              <div className="w-full min-w-0 sm:flex-1 sm:min-w-[140px]">
                <label className="field-label">Equipment type</label>
                <select value={selectedType} onChange={(e) => setSelectedType(e.target.value)} className="input min-w-0 text-xs">
                  <option value="All">All Types</option>
                  {equipmentTypeFilterOptions.map(t => <option key={t} value={t}>{t}</option>)}
                </select>
              </div>
            </div>

            {/* Filter row 2: month then week */}
            <div className="flex flex-wrap items-end gap-2 sm:gap-3">
              <div className="w-full min-w-0 min-[420px]:w-[calc(50%-4px)] sm:w-auto">
                <label className="field-label">Month</label>
                <select value={selectedMonth} onChange={(e) => { const v = e.target.value; setSelectedMonth(v); if (v !== selectedMonth) setSelectedWeek(''); }} className="input min-w-0 text-xs w-full sm:w-40">
                  <option value="">All Months</option>
                  {monthOptions.map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </select>
              </div>
              <div className="w-full min-w-0 min-[420px]:w-[calc(50%-4px)] sm:w-auto">
                <label className="field-label">Week</label>
                <select
                  value={selectedWeek}
                  onChange={(e) => setSelectedWeek(normalizeWeek(e.target.value))}
                  disabled={!selectedMonth}
                  className="input min-w-0 text-xs w-full sm:w-36"
                >
                  <option value="">All Weeks</option>
                  {weekOptions.map((w) => (
                    <option key={w} value={w}>{w}</option>
                  ))}
                </select>
              </div>
              <div className="flex flex-wrap gap-2 pb-0.5">
                <button onClick={setThisMonth} className="btn btn-ghost min-h-[40px] sm:min-h-[36px] text-xs px-3 py-2 whitespace-nowrap">
                  This Month
                </button>
                {(selectedMonth || selectedWeek) && (
                  <button onClick={clearDates} className="btn btn-ghost min-h-[40px] sm:min-h-[36px] text-xs px-3 py-2 text-rose-600 hover:text-rose-700 whitespace-nowrap">
                    Clear
                  </button>
                )}
              </div>
            </div>

            {/* Active filter summary: remove one tag or reset everything */}
            {hasActiveFilters && (
              <div className="flex flex-wrap items-center gap-1.5 border-t border-stone-100 pt-3">
                <span className="mr-0.5 text-[11px] font-medium text-stone-400">Active filters</span>
                {searchQuery && (
                  <FilterTag label="Search" value={searchQuery} onRemove={() => setSearchQuery('')} />
                )}
                {selectedEntity !== 'All' && (
                  <FilterTag label="Entity" value={selectedEntity} onRemove={() => setSelectedEntity('All')} />
                )}
                {selectedFacility !== 'All' && (
                  <FilterTag label="Facility" value={selectedFacility} onRemove={() => setSelectedFacility('All')} />
                )}
                {selectedType !== 'All' && (
                  <FilterTag label="Type" value={selectedType} onRemove={() => setSelectedType('All')} />
                )}
                {(selectedMonth || selectedWeek) && (
                  <FilterTag
                    label="Period"
                    value={[selectedWeek, selectedMonth ? formatMonthYear(selectedMonth) : ''].filter(Boolean).join(' · ')}
                    onRemove={clearDates}
                  />
                )}
                <button
                  type="button"
                  onClick={resetFilters}
                  className="ml-0.5 inline-flex min-h-[32px] items-center rounded-md px-2 text-[11px] font-medium text-stone-500 underline decoration-stone-300 underline-offset-2 transition-colors hover:text-stone-900 hover:decoration-stone-500 sm:min-h-[28px]"
                >
                  Reset all
                </button>
              </div>
            )}

            {qrError && (
              <div className="flex min-w-0 items-start gap-2 text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2 break-words">
                <svg className="shrink-0 mt-0.5" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="12" cy="12" r="10" />
                  <line x1="12" y1="8" x2="12" y2="12" />
                  <line x1="12" y1="16" x2="12.01" y2="16" />
                </svg>
                <span className="min-w-0 flex-1 break-words">{qrError}</span>
                <button onClick={() => setQrError(null)} aria-label="Dismiss" className="ml-auto -my-1 -mr-1 shrink-0 inline-flex h-9 w-9 items-center justify-center rounded-lg text-rose-500 hover:text-rose-700 hover:bg-rose-100 transition-colors"><XIcon size={14} /></button>
              </div>
            )}
            </div>
          </div>

          {/* ── KPI ledger ── */}
          {hasPeriodFilter ? (
            <div className="panel min-w-0 overflow-hidden">
              <div className="grid grid-cols-2 gap-px bg-stone-200 sm:grid-cols-3 lg:grid-cols-6 xl:grid-cols-8">
                <KpiCell
                  label="Total inspections"
                  value={totalInspections}
                  sub="In selected filters"
                  onClick={() => goToTab('report')}
                  hint="Open the inspection result report"
                />
                <KpiCell
                  label="Needs attention"
                  value={openCount}
                  sub="Open CAPA"
                  tone={openCount > 0 ? 'rose' : 'neutral'}
                  onClick={() => goToTab('unsafe')}
                  hint="View unsafe conditions"
                />
                <KpiCell
                  label="Resolved"
                  value={resolvedCount}
                  sub="CAPA completed"
                  tone={resolvedCount > 0 ? 'emerald' : 'neutral'}
                  onClick={() => goToTab('unsafe')}
                  hint="View unsafe conditions with CAPA"
                />
                <KpiCell
                  label="In progress"
                  value={inProgressCount}
                  sub="CAPA ongoing"
                  tone={inProgressCount > 0 ? 'amber' : 'neutral'}
                  onClick={() => goToTab('unsafe')}
                  hint="View unsafe conditions with CAPA"
                />
                <KpiCell
                  label="Safe"
                  value={safeCount}
                  sub="PASS results"
                  tone={safeCount > 0 ? 'emerald' : 'neutral'}
                  onClick={() => goToTab('safe')}
                  hint="View safe conditions"
                />
                <KpiCell
                  label="Not inspected"
                  value={notInspectedCount}
                  sub={`of ${totalMasterlistCount} equipment`}
                  tone={notInspectedCount > 0 ? 'amber' : 'neutral'}
                  onClick={() => goToTab('uninspected')}
                  hint="View uninspected equipment"
                />
                <HealthCell
                  className="col-span-2 sm:col-span-3 lg:col-span-6 xl:col-span-2"
                  rate={healthScore}
                  addressed={resolvedCount + inProgressCount}
                />
              </div>
            </div>
          ) : (
            <div className="panel min-w-0">
              <FilterRequired scope="coverage data" />
            </div>
          )}

          {/* ── Coverage & performance ── */}
          <div className="panel min-w-0 overflow-hidden p-0">
            <div className="grid grid-cols-2 border-b border-stone-200 bg-white sm:flex sm:overflow-x-auto sm:scrollbar-none" role="tablist" aria-label="Coverage views" onKeyDown={handleTabListKeyDown}>
              <button
                type="button"
                role="tab"
                aria-selected={coverageTab === 'breakdown'}
                tabIndex={coverageTab === 'breakdown' ? 0 : -1}
                onClick={() => setCoverageTab('breakdown')}
                className={`-mb-px flex min-h-[44px] w-full items-center justify-center gap-2 whitespace-nowrap border-b-2 border-r border-r-stone-200 last:border-r-0 px-3 py-3 text-xs font-medium transition-colors sm:w-auto sm:shrink-0 sm:justify-start sm:px-4 lg:px-5 lg:text-sm ${
                  coverageTab === 'breakdown'
                    ? 'border-b-stone-900 text-stone-900'
                    : 'border-b-transparent text-stone-500 hover:text-stone-800'
                }`}
              >
                <span className="hidden sm:inline">Coverage breakdown</span>
                <span className="sm:hidden">Coverage</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={coverageTab === 'pic2'}
                tabIndex={coverageTab === 'pic2' ? 0 : -1}
                onClick={() => setCoverageTab('pic2')}
                className={`-mb-px flex min-h-[44px] w-full items-center justify-center gap-2 whitespace-nowrap border-b-2 border-r border-r-stone-200 last:border-r-0 px-3 py-3 text-xs font-medium transition-colors sm:w-auto sm:shrink-0 sm:justify-start sm:px-4 lg:px-5 lg:text-sm ${
                  coverageTab === 'pic2'
                    ? 'border-b-stone-900 text-stone-900'
                    : 'border-b-transparent text-stone-500 hover:text-stone-800'
                }`}
              >
                <span className="hidden sm:inline">PIC 2 performance</span>
                <span className="sm:hidden">PIC 2</span>
              </button>
            </div>

            {!hasPeriodFilter ? (
              <div className="p-0">
                <FilterRequired scope="coverage and performance data" />
              </div>
            ) : coverageTab === 'breakdown' ? (
              <TypeBreakdown
                inspections={coveragePeriodInspections}
                masterlist={coverageMasterlist}
                types={equipmentTypeFilterOptions}
                periodText={periodText}
                activeType={selectedType}
                onSelectType={(t) => setSelectedType((prev) => (prev === t ? 'All' : t))}
              />
            ) : (
              <Pic2AreaKpi
                inspections={scopeInspections}
                masterlist={filteredMasterlist}
                improvementsMap={improvementsMap}
                periodText={periodText}
              />
            )}
          </div>

          {/* ── Records ── */}
          <div ref={recordsRef} className="panel min-w-0 scroll-mt-4 overflow-hidden p-0">
            <div className="grid grid-cols-2 gap-y-px border-b border-stone-200 bg-white max-sm:bg-stone-200 sm:flex sm:overflow-x-auto sm:scrollbar-none" role="tablist" aria-label="Inspection records" onKeyDown={handleTabListKeyDown}>
              <button
                type="button"
                onClick={() => setActiveTab('uninspected')}
                role="tab"
                aria-selected={activeTab === 'uninspected'}
                tabIndex={activeTab === 'uninspected' ? 0 : -1}
                className={`-mb-px flex min-h-[44px] w-full items-center justify-center gap-2 whitespace-nowrap border-b-2 border-r border-r-stone-200 last:border-r-0 max-sm:bg-white px-2.5 py-3 text-xs font-medium transition-colors sm:w-auto sm:shrink-0 sm:justify-start sm:px-4 lg:px-5 lg:text-sm ${
                  activeTab === 'uninspected' ? 'border-b-amber-600 text-amber-700' : 'border-b-transparent text-amber-700 hover:text-amber-800'
                }`}
              >
                <span>Uninspected</span>
                <span className={`text-[11px] tabular-nums sm:text-xs ${activeTab === 'uninspected' ? 'text-stone-700' : 'text-stone-400'}`}>
                  {hasPeriodFilter ? notInspectedCount : '–'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('unsafe')}
                role="tab"
                aria-selected={activeTab === 'unsafe'}
                tabIndex={activeTab === 'unsafe' ? 0 : -1}
                className={`-mb-px flex min-h-[44px] w-full items-center justify-center gap-2 whitespace-nowrap border-b-2 border-r border-r-stone-200 last:border-r-0 max-sm:bg-white px-2.5 py-3 text-xs font-medium transition-colors sm:w-auto sm:shrink-0 sm:justify-start sm:px-4 lg:px-5 lg:text-sm ${
                  activeTab === 'unsafe' ? 'border-b-rose-600 text-rose-700' : 'border-b-transparent text-rose-700 hover:text-rose-800'
                }`}
              >
                <span>Unsafe</span>
                <span className={`text-[11px] tabular-nums sm:text-xs ${activeTab === 'unsafe' ? 'text-stone-700' : 'text-stone-400'}`}>
                  {hasPeriodFilter ? unsafeCount : '–'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('safe')}
                role="tab"
                aria-selected={activeTab === 'safe'}
                tabIndex={activeTab === 'safe' ? 0 : -1}
                className={`-mb-px flex min-h-[44px] w-full items-center justify-center gap-2 whitespace-nowrap border-b-2 border-r border-r-stone-200 last:border-r-0 max-sm:bg-white px-2.5 py-3 text-xs font-medium transition-colors sm:w-auto sm:shrink-0 sm:justify-start sm:px-4 lg:px-5 lg:text-sm ${
                  activeTab === 'safe' ? 'border-b-emerald-600 text-emerald-700' : 'border-b-transparent text-emerald-700 hover:text-emerald-800'
                }`}
              >
                <span>Safe</span>
                <span className={`text-[11px] tabular-nums sm:text-xs ${activeTab === 'safe' ? 'text-stone-700' : 'text-stone-400'}`}>
                  {hasPeriodFilter ? safeCount : '–'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('report')}
                role="tab"
                aria-selected={activeTab === 'report'}
                tabIndex={activeTab === 'report' ? 0 : -1}
                className={`-mb-px flex min-h-[44px] w-full items-center justify-center gap-2 whitespace-nowrap border-b-2 border-r border-r-stone-200 last:border-r-0 max-sm:bg-white px-2.5 py-3 text-xs font-medium transition-colors sm:w-auto sm:shrink-0 sm:justify-start sm:px-4 lg:px-5 lg:text-sm ${
                  activeTab === 'report' ? 'border-b-sky-600 text-sky-700' : 'border-b-transparent text-sky-700 hover:text-sky-800'
                }`}
              >
                <span>Report</span>
                <span className={`text-[11px] tabular-nums sm:text-xs ${activeTab === 'report' ? 'text-stone-700' : 'text-stone-400'}`}>
                  {hasPeriodFilter ? totalInspections : '–'}
                </span>
              </button>
            </div>

            {/* Active tab body */}
            {!hasPeriodFilter ? (
              <div className="p-0">
                <FilterRequired scope="inspection records" />
              </div>
            ) : activeTab === 'uninspected'
              ? renderUninspectedTable()
              : activeTab === 'safe'
                ? renderInspectionTable(safeSlice, false)
                : activeTab === 'report'
                  ? renderReport()
                  : renderInspectionTable(unsafeSlice, true)}
          </div>

          {/* ── Footer ── */}
          <footer className="px-4 pb-2 pt-4 text-center sm:pt-6">
            <p className="text-xs text-stone-500 break-words">
              © 2026 Dev : <a href="https://garyudo.my.id" target="_blank" rel="noopener noreferrer" className="font-medium text-stone-700 transition-colors hover:text-red-800">Garyudo</a>
            </p>
          </footer>
        </div>
      </div>

      <InspectionDetailModal
        inspection={viewingRecord}
        onClose={() => setViewingRecord(null)}
        theme="light"
      />

      <InspectionChecklistModal
        inspection={viewingChecklist}
        allInspections={inspections}
        onClose={() => setViewingChecklist(null)}
      />

      {showQrScanner && (
        <QRScannerModal
          onScan={handleQrScan}
          onClose={() => setShowQrScanner(false)}
        />
      )}

      <ExportProgressOverlay
        state={liveExport}
        onCancel={exportProgress.cancel}
        onDismiss={exportProgress.dismiss}
      />
    </div>
  );
}