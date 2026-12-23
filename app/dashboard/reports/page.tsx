'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { getSupabaseClient } from '@/app/lib/supabaseClient';
import InspectionDetailModal, { InspectionRecord } from '@/app/components/inspection/InspectionDetailModal';
import ImprovementModal, { ImprovementRecord } from '@/app/components/inspection/ImprovementModal';
import InspectionForm from '@/app/components/inspection/InspectionForm';
import { printResultReport } from '@/app/lib/printResultReport';
import { getPeriodEndDate, equipmentExistsInPeriod } from '@/app/lib/equipmentPeriod';
import { buildEquipmentTypeOptions } from '@/app/lib/equipmentTypes';
import { fetchAllRows } from '@/app/lib/pagedFetch';
import ProtectedImage from '@/app/components/ui/ProtectedImage';
import { AlertModal, AlertState } from '@/app/components/ui/CustomModal';
import { isRefillSkipped } from '@/app/lib/inspectionRefill';
import {
  AlertTriangleIcon,
  CheckIcon,
  ChevronRightIcon,
  ClockIcon,
  PencilIcon,
  PrintIcon,
  SearchIcon,
  XIcon,
} from '@/app/components/ui/icons';
import { ToolsMenu, type ToolsMenuSection } from '@/app/components/dashboard/ToolsMenu';
import {
  FilterRequired,
  FilterSelect,
  FilterToggle,
  MetricCell,
  MetricLedger,
  Pagination,
  ScoreCell,
} from '@/app/components/dashboard/Ledger';
import { printEquipmentTags } from '@/app/lib/equipmentPrint';
import { isExportAbortError } from '@/app/lib/exportProgress';
import { ExportProgressOverlay, useExportProgress } from '@/app/components/ui/ExportProgress';

// ─── Types ───────────────────────────────────────────────────────────────────

interface EquipmentPic {
  id?: string;
  name?: string | null;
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
  pic_1?: EquipmentPic | null;
  pic_2?: EquipmentPic | null;
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function getTypeBadgeColor(type: string): string {
  switch (type) {
    case 'Fire Alarm':          return 'tone-ember';
    case 'Fire Hydrant':        return 'tone-sky';
    case 'Fire Extinguisher':   return 'tone-orange';
    case 'Emergency Lamp':      return 'tone-amber';
    default:                    return 'border-line bg-ink-850 text-ink-300';
  }
}

const TYPE_COLORS: Record<string, string> = {
  'Fire Extinguisher':   '#f97316',
  'Fire Alarm':          '#ef4444',
  'Fire Hydrant':        '#38bdf8',
  'Emergency Lamp':      '#fbbf24',
};

const TYPE_TEXT: Record<string, string> = {
  'Fire Extinguisher':   'staff-type-orange',
  'Fire Alarm':          'staff-tone-rose',
  'Fire Hydrant':        'staff-type-sky',
  'Emergency Lamp':      'staff-tone-amber',
};

const PAGE_SIZE = 13;

function formatMonthYear(monthYear: string): string {
  const [mm, yyyy] = monthYear.split('/');
  const monthNum = parseInt(mm, 10);
  const year = parseInt(yyyy, 10);
  if (!mm || isNaN(monthNum) || isNaN(year)) return monthYear;
  return `${new Date(Date.UTC(year, monthNum - 1)).toLocaleString('en-US', { month: 'long' })} ${year}`;
}

// ─── Sub-components ──────────────────────────────────────────────────────────

/**
 * Equipment Type Breakdown
 * Shows: inspected_count / total_masterlist_count, plus pass count out of inspections
 *
 * Bar visual:
 *   full-width track = total masterlist equipment for this type
 *   lighter shade    = inspected so far (any status)
 *   solid fill       = PASS inspections
 */
function TypeBreakdown({
  inspections,
  masterlist,
  types,
  periodText,
  activeType,
}: {
  inspections: InspectionRecord[];
  masterlist: EquipmentMaster[];
  types?: string[];
  periodText: string;
  activeType?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  // Match inspected equipment by the real primary key and intersect with the masterlist,
  // so orphans / duplicate inspection rows never inflate coverage or pending counts.
  const inspectedIds = new Set(inspections.map((i) => i.equipment_id));
  const totalMasterlistAll = masterlist.length;
  const uniqueAllInspected = masterlist.filter((e) => inspectedIds.has(e.id)).length;
  const overallPending = Math.max(0, totalMasterlistAll - uniqueAllInspected);
  const overallCoverage = totalMasterlistAll > 0 ? Math.round((uniqueAllInspected / totalMasterlistAll) * 100) : 0;

  const rows = (types ?? buildEquipmentTypeOptions(
    masterlist.map((e) => e.type),
    inspections.map((i) => i.equipment_type),
  )).map((t) => {
    const typeMaster  = masterlist.filter((e) => e.type === t);
    const totalEquip  = typeMaster.length;
    const typeInspected = typeMaster.filter((e) => inspectedIds.has(e.id));
    const inspectedCount = typeInspected.length;
    const passCount = typeInspected.filter((e) =>
      inspections.some((i) => i.equipment_id === e.id && i.status === 'PASS')
    ).length;
    const inspectionCount = inspections.filter((i) => i.equipment_type === t).length;
    const notInspected = Math.max(0, totalEquip - inspectedCount);
    const passRate = inspectedCount > 0 ? Math.round((passCount / inspectedCount) * 100) : null;
    const coverage = totalEquip > 0 ? Math.round((inspectedCount / totalEquip) * 100) : null;

    return { type: t, totalEquip, inspectedCount, inspectionCount, passCount, notInspected, passRate, coverage };
  });

  return (
    <div className="panel overflow-hidden">
      {/* ── Toggle header ── */}
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-ink-950/40 sm:px-5"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <ChevronRightIcon
            size={15}
            className={`shrink-0 text-ink-500 transition-transform duration-200 ${expanded ? 'rotate-90' : ''}`}
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <h3 className="text-sm font-medium text-ink-100">Equipment coverage</h3>
              <span className="text-[11px] text-ink-500">{periodText}</span>
            </div>
            <p className="mt-0.5 text-[11px] leading-snug text-ink-500">
              Masterlist total: <span className="font-medium tabular-nums text-ink-300">{totalMasterlistAll}</span>
              <span className="mx-1.5 text-ink-600">·</span>
              Inspected: <span className="font-medium tabular-nums text-ink-300">{uniqueAllInspected}/{totalMasterlistAll} ({overallCoverage}%)</span>
            </p>
          </div>
        </div>

        <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium ${
          totalMasterlistAll === 0 ? 'border-line bg-ink-850 text-ink-400' : overallPending === 0 ? 'tone-emerald' : 'tone-amber'
        }`}>
          {totalMasterlistAll === 0 ? (
            'No equipment'
          ) : overallPending === 0 ? (
            <>
              <CheckIcon size={12} />
              Complete
            </>
          ) : (
            <>
              <AlertTriangleIcon size={12} />
              {overallPending} pending
            </>
          )}
        </span>
      </button>

      {/* ── Collapsible body ── */}
      {expanded && (
        <div className="border-t border-line px-4 pb-4 pt-4 sm:px-5 sm:pb-5">
          {rows.length === 0 ? (
            <p className="py-6 text-center text-xs text-ink-500">
              No equipment data available for the selected filters.
            </p>
          ) : (
            <div className="space-y-4">
              {rows.map((r) => {
                const col = TYPE_COLORS[r.type] ?? '#8b91a0';
                const textTone = TYPE_TEXT[r.type] ?? 'text-ink-300';
                const inspW = r.totalEquip > 0 ? (r.inspectedCount / r.totalEquip) * 100 : 0;
                const passW = r.inspectedCount > 0 ? (r.passCount / r.inspectedCount) * 100 : 0;

                return (
                  <div key={r.type} className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="font-medium text-ink-200">{r.type}</span>
                        {activeType === r.type && (
                          <span className="rounded border border-line-strong bg-ink-850 px-1.5 py-0.5 text-[10px] font-medium text-ink-400">
                            Filtered
                          </span>
                        )}
                      </span>
                      {r.totalEquip > 0 ? (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-ink-500">
                          <span>
                            Inspected{' '}
                            <span className="font-medium tabular-nums text-ink-200">
                              {r.inspectedCount}/{r.totalEquip}
                            </span>
                          </span>
                          {r.passRate !== null && (
                            <span className={`font-medium ${textTone}`}>{r.passRate}% pass</span>
                          )}
                          {r.notInspected > 0 ? (
                            <span className="staff-tone-amber">{r.notInspected} not inspected</span>
                          ) : (
                            <span className="staff-tone-emerald inline-flex items-center gap-1">
                              <CheckIcon size={10} /> Complete
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-[11px] text-ink-500">
                          {r.inspectionCount > 0
                            ? `${r.inspectionCount} inspection${r.inspectionCount === 1 ? '' : 's'} · no masterlist equipment`
                            : 'No equipment in scope'}
                        </span>
                      )}
                    </div>

                    <div className="relative h-2 overflow-hidden rounded-full bg-ink-800">
                      <div
                        className="absolute left-0 top-0 h-full rounded-full transition-all duration-700"
                        style={{ width: `${inspW}%`, backgroundColor: `${col}40` }}
                      />
                      <div
                        className="absolute left-0 top-0 h-full rounded-full transition-all duration-700"
                        style={{ width: `${(inspW * passW) / 100}%`, backgroundColor: col }}
                      />
                    </div>
                  </div>
                );
              })}

              {overallPending > 0 && (
                <div className="flex items-start gap-2.5 rounded-lg border border-line bg-ink-850 px-3.5 py-3 text-[11px] leading-relaxed text-ink-500">
                  <AlertTriangleIcon size={14} className="mt-0.5 shrink-0 staff-tone-amber" />
                  <p>
                    <span className="font-medium text-ink-200">
                      {overallPending} of {totalMasterlistAll} equipment
                    </span>{' '}
                    not yet inspected during {periodText}. Complete the remaining inspections to finish this period.
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────

type TabKey = 'uninspected' | 'unsafe' | 'safe' | 'report';

export default function ReportsPage() {
  const router = useRouter();
  const supabase = getSupabaseClient();

  const [inspections, setInspections] = useState<InspectionRecord[]>([]);
  const [masterlist,  setMasterlist]  = useState<EquipmentMaster[]>([]);
  const [improvementsMap, setImprovementsMap] = useState<Map<string, ImprovementRecord>>(new Map());
  const [activeImprovementInspection, setActiveImprovementInspection] = useState<InspectionRecord | null>(null);
  const [activeExistingImprovement, setActiveExistingImprovement] = useState<ImprovementRecord | null>(null);
  const [editingRecord, setEditingRecord] = useState<InspectionRecord | null>(null);
  const [userRole, setUserRole] = useState<string>('inspector');

  const [loading, setLoading] = useState(true);
  const [lastFetched, setLastFetched] = useState<Date | null>(null);
  const [viewingRecord, setViewingRecord] = useState<InspectionRecord | null>(null);
  const [printing, setPrinting] = useState(false);
  const [printingReport, setPrintingReport] = useState(false);
  const [exporting, setExporting] = useState(false);
  const exportProgress = useExportProgress();
  const liveExport = exportProgress.state;
  const [alertModal, setAlertModal] = useState<AlertState | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedType,     setSelectedType]     = useState('All');
  const [selectedEntity,   setSelectedEntity]   = useState('All');
  const [selectedFacility, setSelectedFacility] = useState('All');
  const [selectedMonth, setSelectedMonth] = useState(''); // "MM/YYYY" from inspection data
  const [selectedWeek,  setSelectedWeek]  = useState(''); // "Week N" from inspection data
  const [showFilters, setShowFilters] = useState(false);

  // Tab & pagination
  const [activeTab,   setActiveTab]   = useState<TabKey>('uninspected');
  const [unsafePage,  setUnsafePage]  = useState(1);
  const [safePage,    setSafePage]    = useState(1);
  const [uninspPage,  setUninspPage]  = useState(1);
  const [reportPage,  setReportPage]  = useState(1);
  const [reloadTrigger, setReloadTrigger] = useState(0);

  // ── Derived filter options from masterlist ──
  const uniqueEntities   = useMemo(() => ['All', ...Array.from(new Set(masterlist.map(e => e.entity).filter(Boolean) as string[])).sort()], [masterlist]);
  const uniqueFacilities = useMemo(() => {
    const base = masterlist.filter(e => selectedEntity === 'All' || e.entity === selectedEntity);
    return ['All', ...Array.from(new Set(base.map(e => e.facility).filter(Boolean) as string[])).sort()];
  }, [masterlist, selectedEntity]);
  const equipmentTypeFilterOptions = useMemo(
    () => buildEquipmentTypeOptions(
      masterlist.map((e) => e.type),
      inspections.map((i) => i.equipment_type),
    ),
    [masterlist, inspections],
  );

  // ── Period options derived from inspection data ──
  const monthOptions = useMemo(() => {
    return Array.from(new Set(inspections.map((i) => i.month_year).filter(Boolean))).sort().reverse();
  }, [inspections]);

  const weekOptions = useMemo(() => {
    const base = inspections.filter((i) => i.month_year === selectedMonth);
    return Array.from(new Set(base.map((i) => i.week).filter(Boolean))).sort();
  }, [inspections, selectedMonth]);

  // ── Fetch ──
  useEffect(() => {
    const fetchData = async () => {
      setLoading(true);
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData.session) { router.push('/'); return; }

      // NOTE: fetch ALL pages — inspections exceeds PostgREST's 1000-row default
      // limit; a truncated fetch silently drops the oldest records.
      const [inspData, masterData, impData] = await Promise.all([
        fetchAllRows<InspectionRecord>(
          supabase,
          'inspections',
          `*, equipment:equipment_id(location, facility, area, entity)`
        ),
        fetchAllRows<EquipmentMaster>(
          supabase,
          'equipment',
          `
            id, no_id, type, entity, facility, area, location, created_at, start_date,
            pic_1:pic_1_id(id, name, phone, image_profile, image_contact),
            pic_2:pic_2_id(id, name, phone, image_profile, image_contact)
          `
        ),
        fetchAllRows<ImprovementRecord>(supabase, 'improvements', '*'),
      ]);

      const { data: profileData } = await supabase
        .from('profiles')
        .select('role, entity, facility, pic:pic_id(entity, facility)')
        .eq('id', sessionData.session.user.id)
        .single();

      setInspections(inspData);
      setMasterlist(masterData);

      {
        const map = new Map<string, ImprovementRecord>();
        impData.forEach((imp) => map.set(imp.inspection_id, imp));
        setImprovementsMap(map);
      }

      if (profileData) {
        const userProfile = profileData;
        if (userProfile.role) setUserRole(userProfile.role);
        const assignedEntity = userProfile.entity || userProfile.pic?.entity;
        const assignedFacility = userProfile.facility || userProfile.pic?.facility;
        if (assignedEntity) setSelectedEntity(assignedEntity);
        if (assignedFacility) setSelectedFacility(assignedFacility);
      }

      setLastFetched(new Date());
      setLoading(false);
    };

    fetchData();
  }, [supabase, router, reloadTrigger]);

  // ── Apply filters to inspections ──
  const filteredInspections = useMemo(() => {
    return inspections.filter((item) => {
      const matchSearch =
        item.equipment_no_id.toLowerCase().includes(searchQuery.toLowerCase()) ||
        item.inspector_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        item.equipment_type.toLowerCase().includes(searchQuery.toLowerCase());

      const matchType     = selectedType     === 'All' || item.equipment_type === selectedType;
      // Entity and facility come from the joined equipment relation
      const entity   = item.equipment?.entity   ?? '';
      const facility = item.equipment?.facility ?? '';
      const matchEntity   = selectedEntity   === 'All' || entity   === selectedEntity;
      const matchFacility = selectedFacility === 'All' || facility === selectedFacility;

      const matchMonth = !selectedMonth || item.month_year === selectedMonth;
      const matchWeek  = !selectedWeek  || item.week === selectedWeek;

      return matchSearch && matchType && matchEntity && matchFacility && matchMonth && matchWeek;
    });
  }, [inspections, searchQuery, selectedType, selectedEntity, selectedFacility, selectedMonth, selectedWeek]);

  // ── Apply same entity/facility/type filter to masterlist for coverage numbers ──
  // Equipment that was added to the masterlist AFTER the selected period is excluded,
  // so new equipment never inflates the "uninspected" count of past periods.
  // With "All Weeks" active, the cut-off is the latest week that actually has inspection data,
  // so equipment added after the last inspected week is not counted as uninspected.
  const periodEndDate = useMemo(
    () => getPeriodEndDate(selectedMonth, selectedWeek, weekOptions),
    [selectedMonth, selectedWeek, weekOptions]
  );
  const coverageMasterlist = useMemo(() => {
    return masterlist.filter((e) => {
      const matchEntity   = selectedEntity   === 'All' || e.entity   === selectedEntity;
      const matchFacility = selectedFacility === 'All' || e.facility === selectedFacility;
      return matchEntity && matchFacility && equipmentExistsInPeriod(e, periodEndDate);
    });
  }, [masterlist, selectedEntity, selectedFacility, periodEndDate]);
  const filteredMasterlist = useMemo(() => {
    return selectedType === 'All'
      ? coverageMasterlist
      : coverageMasterlist.filter((e) => e.type === selectedType);
  }, [coverageMasterlist, selectedType]);

  const unsafeRows = useMemo(() => filteredInspections.filter(i => i.status !== 'PASS'), [filteredInspections]);
  const safeRows   = useMemo(() => filteredInspections.filter(i => i.status === 'PASS'),  [filteredInspections]);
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
  const safeCount   = safeRows.length;
  const unsafeCount = unsafeRows.length;
  const passRate    = totalInspections > 0 ? Math.round((safeCount / totalInspections) * 100) : 100;
  const healthScore = totalInspections > 0
    ? Math.round(((safeCount + resolvedCount + inProgressCount) / totalInspections) * 100)
    : 100;

  // Coverage KPI
  // Inspected scope matches the masterlist scope (type/entity/facility) PLUS the selected
  // period (month/week), so "inspected" only counts equipment that was inspected during the
  // selected week. This keeps the "not inspected" count accurate per week without mutating
  // or affecting any previously saved inspection/report data.
  const coverageInspections = useMemo(() => {
    return inspections.filter((item) => {
      const entity        = item.equipment?.entity   ?? '';
      const facility      = item.equipment?.facility ?? '';
      const matchEntity   = selectedEntity   === 'All' || entity   === selectedEntity;
      const matchFacility = selectedFacility === 'All' || facility === selectedFacility;
      const matchMonth    = !selectedMonth   || item.month_year === selectedMonth;
      const matchWeek     = !selectedWeek    || item.week === selectedWeek;
      return matchEntity && matchFacility && matchMonth && matchWeek;
    });
  }, [inspections, selectedEntity, selectedFacility, selectedMonth, selectedWeek]);
  const scopeInspections = useMemo(() => {
    return selectedType === 'All'
      ? coverageInspections
      : coverageInspections.filter((item) => item.equipment_type === selectedType);
  }, [coverageInspections, selectedType]);

  // Match by the real equipment primary key (robust vs no_id string/whitespace mismatches).
  const inspectedEquipmentIds = useMemo(
    () => new Set(scopeInspections.map(i => i.equipment_id)),
    [scopeInspections]
  );

  const totalMasterlistCount = filteredMasterlist.length;
  const inspectedMasterlist = useMemo(
    () => filteredMasterlist.filter((e) => inspectedEquipmentIds.has(e.id)),
    [filteredMasterlist, inspectedEquipmentIds]
  );
  const inspectedCount = inspectedMasterlist.length;
  const notInspectedCount = Math.max(0, totalMasterlistCount - inspectedCount);

  // ★ Uninspected equipment list from the masterlist
  const uninspectedRows = useMemo(() => {
    return filteredMasterlist
      .filter((e) => !inspectedEquipmentIds.has(e.id))
      .sort((a, b) => a.no_id.localeCompare(b.no_id));
  }, [filteredMasterlist, inspectedEquipmentIds]);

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
  // Reset week when month changes
  const [prevMonth, setPrevMonth] = useState(selectedMonth);
  if (prevMonth !== selectedMonth) {
    setPrevMonth(selectedMonth);
    setSelectedWeek('');
  }

  // ── Pagination slices ──
  const unsafeSlice = useMemo(() => unsafeRows.slice((unsafePage - 1) * PAGE_SIZE, unsafePage * PAGE_SIZE), [unsafeRows, unsafePage]);
  const safeSlice   = useMemo(() => safeRows.slice((safePage   - 1) * PAGE_SIZE, safePage   * PAGE_SIZE), [safeRows, safePage]);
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

  const periodText = selectedMonth
    ? `${formatMonthYear(selectedMonth)}${selectedWeek ? `, ${selectedWeek}` : ''}`
    : 'All Recorded Dates';

  const entityLabel = selectedEntity === 'All' ? 'All Entities' : selectedEntity;
  const facilityLabel = selectedFacility === 'All' ? 'All Facilities' : selectedFacility;

  // Data is only shown once the user picks a period filter (month/week).
  const hasPeriodFilter = selectedMonth !== '' || selectedWeek !== '';

  // ── Print A4 inspection results via the form checklist templates ──
  const equipmentById = useMemo(() => new Map(masterlist.map((e) => [e.id, e])), [masterlist]);

  const runPrint = async (records: InspectionRecord[]) => {
    if (records.length === 0) return;
    setPrinting(true);
    try {
      const { printInspectionRecords } = await import('@/app/lib/inspectionPrinting');
      await printInspectionRecords(supabase, inspections, records, equipmentById);
    } catch (err) {
      setAlertModal({
        isOpen: true,
        title: 'Print Error',
        message: err instanceof Error ? err.message : 'Failed to generate printable inspection results.',
        type: 'error',
      });
    } finally {
      setPrinting(false);
    }
  };

  const handlePrintFiltered = () => {
    if (filteredInspections.length === 0) return;
    runPrint(filteredInspections);
  };

  const handlePrintSingle = (item: InspectionRecord) => {
    runPrint([item]);
  };

  const handlePrintReport = async () => {
    if (filteredInspections.length === 0) return;
    setPrintingReport(true);
    try {
      const recordsWithCapa = filteredInspections.map((r) => {
        const imp = improvementsMap.get(r.id) || null;
        return {
          ...r,
          improvement: imp ? {
            id: imp.id,
            issue_description: imp.issue_description,
            action_plan: imp.action_plan,
            action_taken: imp.action_taken,
            pic_name: imp.pic_name,
            target_date: imp.target_date,
            completion_date: imp.completion_date,
            status: imp.status,
            before_photo_url: imp.before_photo_url,
            after_photo_url: imp.after_photo_url,
          } : null,
        };
      });

      await printResultReport({
        records: recordsWithCapa,
        entity: selectedEntity === 'All' ? 'All Entities' : selectedEntity,
        facility: selectedFacility === 'All' ? 'All Facilities' : selectedFacility,
        period: periodText,
        safeCount,
        unsafeCount,
        resolvedCount,
        inProgressCount,
        openCount,
        passRate,
        healthScore,
      });
    } catch (err) {
      setAlertModal({
        isOpen: true,
        title: 'Print Error',
        message: err instanceof Error ? err.message : 'Failed to generate printable result report.',
        type: 'error',
      });
    } finally {
      setPrintingReport(false);
    }
  };

  // ── Tools: Excel export + print uninspected masterlist / ID tags ──
  const exportRows = useMemo(() => filteredInspections.map((r) => {
    const eq = equipmentById.get(r.equipment_id);
    const imp = improvementsMap.get(r.id);
    const pass = r.status === 'PASS';
    return {
      no_id: r.equipment_no_id,
      type: r.equipment_type,
      entity: r.equipment?.entity ?? eq?.entity ?? '',
      facility: r.equipment?.facility ?? eq?.facility ?? '',
      area: r.equipment?.area ?? eq?.area ?? '',
      location: r.equipment?.location ?? eq?.location ?? '',
      inspection_date: r.inspection_date,
      week: r.week,
      month_year: r.month_year,
      inspector_name: r.inspector_name,
      result: pass ? (isRefillSkipped(r) ? 'PASS · REFILL' : 'PASS') : 'NEEDS ATTENTION',
      capa_status: imp?.status ?? '',
      remarks: r.remarks ?? '',
      action_taken: imp?.action_taken ?? r.action_taken ?? '',
      action_plan: imp?.action_plan ?? '',
      capa_pic: imp?.pic_name ?? '',
      target_date: imp?.target_date ?? '',
      completion_date: imp?.completion_date ?? '',
      photo_urls: (r.photo_url || '').split(',').map((p) => p.trim()).filter(Boolean),
    };
  }), [filteredInspections, equipmentById, improvementsMap]);

  const uninspectedExportRows = useMemo(() => uninspectedRows.map((e) => ({
    no_id: e.no_id,
    type: e.type,
    entity: e.entity ?? '',
    facility: e.facility ?? '',
    area: e.area ?? '',
    location: e.location ?? '',
    pic_1: e.pic_1?.name ?? '',
    pic_2: e.pic_2?.name ?? '',
  })), [uninspectedRows]);

  const coverageExportRows = useMemo(() => buildEquipmentTypeOptions(
    filteredMasterlist.map((e) => e.type),
    scopeInspections.map((i) => i.equipment_type),
    filteredInspections.map((i) => i.equipment_type),
  ).map((type) => {
    const typeMaster = filteredMasterlist.filter((e) => e.type === type);
    const inspectedIds = new Set(
      scopeInspections.filter((i) => i.equipment_type === type).map((i) => i.equipment_id)
    );
    const equipmentInspected = typeMaster.filter((e) => inspectedIds.has(e.id)).length;
    const typeInspections = filteredInspections.filter((i) => i.equipment_type === type);
    const pass = typeInspections.filter((i) => i.status === 'PASS').length;
    return {
      type,
      totalEquipment: typeMaster.length,
      equipmentInspected,
      notInspected: Math.max(0, typeMaster.length - equipmentInspected),
      inspections: typeInspections.length,
      pass,
      unsafe: typeInspections.length - pass,
    };
  }), [filteredMasterlist, scopeInspections, filteredInspections]);

  const reportFilters = useMemo(() => {
    const list: { label: string; value: string }[] = [];
    if (searchQuery.trim()) list.push({ label: 'Search', value: searchQuery.trim() });
    list.push({ label: 'Entity', value: entityLabel });
    list.push({ label: 'Facility', value: facilityLabel });
    list.push({ label: 'Type', value: selectedType === 'All' ? 'All Types' : selectedType });
    list.push({ label: 'Period', value: periodText });
    return list;
  }, [searchQuery, entityLabel, facilityLabel, selectedType, periodText]);

  const handleExport = async () => {
    if (exporting) return;
    if (filteredInspections.length === 0 && uninspectedRows.length === 0) return;
    setExporting(true);
    const session = exportProgress.start('Inspection report');
    try {
      const { exportInspectionReport } = await import('@/app/lib/opsExcel');
      await exportInspectionReport({
        rows: exportRows,
        uninspected: uninspectedExportRows,
        coverage: coverageExportRows,
        entityLabel,
        facilityLabel,
        periodLabel: periodText,
        filters: reportFilters,
        onProgress: session.onProgress,
        signal: session.signal,
      });
      exportProgress.complete();
    } catch (err) {
      if (isExportAbortError(err)) return;
      exportProgress.fail();
      setAlertModal({
        isOpen: true,
        title: 'Export Error',
        message: err instanceof Error ? err.message : 'Failed to generate the Excel export.',
        type: 'error',
      });
    } finally {
      setExporting(false);
    }
  };

  const handlePrintUninspectedMasterlist = async () => {
    if (printing || uninspectedRows.length === 0) return;
    setPrinting(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      let preparedBy = '';
      let preparedByTitle = 'Safety Officer / HSE Dept.';
      let signatureUrl: string | null = null;

      if (session?.user) {
        const { data: profile } = await supabase
          .from('profiles')
          .select('role, entity, facility, pic:pic_id(name, signature_url, entity, facility)')
          .eq('id', session.user.id)
          .single();
        if (profile) {
          preparedBy = profile.pic?.name || 'Prepared & Approved By';
          signatureUrl = profile.pic?.signature_url || null;
          const titleRole = profile.role === 'admin' ? 'Administrator / HSE Dept.' : 'Safety Inspector / HSE Dept.';
          const scope = [profile.entity || profile.pic?.entity, profile.facility || profile.pic?.facility].filter(Boolean).join(' · ');
          preparedByTitle = [titleRole, scope].filter(Boolean).join(' — ');
        }
      }

      const { printMasterlist } = await import('@/app/lib/printMasterlist');
      await printMasterlist({
        records: uninspectedRows,
        entity: entityLabel,
        facility: facilityLabel,
        preparedBy,
        preparedByTitle,
        signatureUrl,
        showExitLampColumn: false,
      });
    } catch (err) {
      setAlertModal({
        isOpen: true,
        title: 'Print Error',
        message: err instanceof Error ? err.message : 'Failed to generate printable masterlist.',
        type: 'error',
      });
    } finally {
      setPrinting(false);
    }
  };

  const handlePrintUninspectedTags = async () => {
    if (printing || uninspectedRows.length === 0) return;
    setPrinting(true);
    try {
      await printEquipmentTags(uninspectedRows);
    } catch (err) {
      setAlertModal({
        isOpen: true,
        title: 'Print Error',
        message: err instanceof Error ? err.message : 'Failed to load ID tag templates.',
        type: 'error',
      });
    } finally {
      setPrinting(false);
    }
  };

  const toolsBusy = printing || printingReport || exporting;
  const toolsMenuSections: ToolsMenuSection[] = [
    {
      title: 'Data',
      items: [
        {
          icon: 'export',
          label: exporting ? 'Exporting…' : `Export Excel${hasPeriodFilter ? ' (filtered)' : ''}`,
          hint: 'Download the inspection report, uninspected equipment and coverage summary',
          disabled: exporting || !hasPeriodFilter || (filteredInspections.length === 0 && uninspectedRows.length === 0),
          onClick: () => { void handleExport(); },
        },
      ],
    },
    {
      title: 'Print',
      items: [
        {
          icon: 'print',
          label: 'Result report',
          hint: 'Print the Inspection & CAPA Result Report (A4 portrait)',
          disabled: toolsBusy || !hasPeriodFilter || filteredInspections.length === 0,
          onClick: () => { void handlePrintReport(); },
        },
        {
          icon: 'checklist',
          label: 'Checklists (filtered)',
          hint: 'Print filled inspection checklists for the filtered results',
          disabled: toolsBusy || !hasPeriodFilter || filteredInspections.length === 0,
          onClick: handlePrintFiltered,
        },
        {
          icon: 'print',
          label: 'Uninspected masterlist',
          hint: 'Print the uninspected equipment masterlist (A4 landscape)',
          disabled: toolsBusy || !hasPeriodFilter || uninspectedRows.length === 0,
          onClick: () => { void handlePrintUninspectedMasterlist(); },
        },
        {
          icon: 'tag',
          label: 'Uninspected ID tags',
          hint: 'Print ID tags for uninspected equipment',
          disabled: toolsBusy || !hasPeriodFilter || uninspectedRows.length === 0,
          onClick: () => { void handlePrintUninspectedTags(); },
        },
      ],
    },
  ];

  // ─── Render ──────────────────────────────────────────────────────────────

  const renderTable = (rows: InspectionRecord[], tab: TabKey, page: number, setPage: (p: number) => void) => {
    const isUnsafe = tab === 'unsafe';
    return (
      <div>
        {loading ? (
          <div className="flex flex-col items-center justify-center gap-3 py-16 text-ink-500">
            <div className="h-7 w-7 animate-spin rounded-full border-2 border-ink-700 border-t-ember-500" />
            <p className="text-xs">Loading records…</p>
          </div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
            <span className={`inline-flex h-10 w-10 items-center justify-center rounded-lg border border-line bg-ink-850 ${isUnsafe ? 'staff-tone-emerald' : 'text-ink-500'}`}>
              <CheckIcon size={17} />
            </span>
            <p className="text-sm text-ink-400">
              {isUnsafe ? 'No unsafe conditions found for this period.' : 'No safe records match your filters.'}
            </p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="mobile-cards w-full min-w-[1040px] text-left">
                <thead>
                  <tr className="border-b border-line bg-ink-950/40">
                    <th className="th">Equipment ID</th>
                    <th className="th">Type</th>
                    <th className="th">Entity / Facility</th>
                    <th className="th">Date / Period</th>
                    <th className="th">Inspector</th>
                    <th className="th">Remarks</th>
                    {isUnsafe && <th className="th">Improvement Status</th>}
                    <th className="th text-right">Detail</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {rows.map((item) => {
                    const entity   = item.equipment?.entity   ?? '';
                    const facility = item.equipment?.facility ?? '';
                    const imp = improvementsMap.get(item.id);
                    const impStatus = imp?.status || 'OPEN';
                    const impLabel = impStatus === 'RESOLVED' ? 'Resolved' : impStatus === 'IN_PROGRESS' ? 'In progress' : 'Open';
                    return (
                      <tr
                        key={item.id}
                        onClick={() => setViewingRecord(item)}
                        className="cursor-pointer transition-colors hover:bg-ink-950/40"
                      >
                        <td data-label="Equipment ID" className={`td font-semibold ${isUnsafe ? 'staff-tone-rose' : 'staff-tone-emerald'}`}>
                          {item.equipment_no_id}
                        </td>
                        <td data-label="Type" className="td">
                          <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${getTypeBadgeColor(item.equipment_type)}`}>
                            {item.equipment_type}
                          </span>
                        </td>
                        <td data-label="Entity / Facility" className="td text-xs">
                          {entity && <div className="font-medium text-ink-200">{entity}</div>}
                          {facility && <div className="text-[11px] text-ink-500">{facility}</div>}
                          {!entity && !facility && <span className="italic text-ink-600">—</span>}
                        </td>
                        <td data-label="Date / Period" className="td text-xs text-ink-300">
                          <div>{item.inspection_date}</div>
                          <div className="text-[11px] text-ink-500">{item.week} ({item.month_year})</div>
                        </td>
                        <td data-label="Inspector" className="td text-xs text-ink-200">{item.inspector_name}</td>
                        <td data-label="Remarks" className="td text-xs text-ink-400">
                          {item.remarks ? (
                            <span className="block max-w-[180px] truncate" title={item.remarks}>{item.remarks}</span>
                          ) : (
                            <span className="italic text-ink-600">No remarks</span>
                          )}
                        </td>
                        {isUnsafe && (
                          <td data-label="CAPA Status" className="td text-xs">
                            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                              <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                                impStatus === 'RESOLVED'
                                  ? 'tone-emerald'
                                  : impStatus === 'IN_PROGRESS'
                                  ? 'tone-amber'
                                  : 'tone-rose'
                              }`}>
                                {impLabel}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setActiveImprovementInspection(item);
                                  setActiveExistingImprovement(imp || null);
                                }}
                                className="btn btn-ghost min-h-[28px] shrink-0 px-2 py-1 text-[11px]"
                              >
                                {imp ? 'Edit CAPA' : '+ Log fix'}
                              </button>
                            </div>
                          </td>
                        )}
                        <td data-label="Action" className="td text-right">
                          <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
                            {userRole === 'admin' && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setEditingRecord(item);
                                }}
                                className="btn btn-ghost min-h-[30px] gap-1.5 px-2.5 py-1 text-[11px] text-ink-300"
                                title="Edit this inspection log to correct human error (Admin only)"
                              >
                                <PencilIcon size={12} /> Edit
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); handlePrintSingle(item); }}
                              disabled={printing}
                              aria-label={`Print checklist for ${item.equipment_no_id}`}
                              className="icon-btn h-[30px] w-[30px]"
                              title="Print A4 checklist for this inspection"
                            >
                              <PrintIcon size={13} />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); setViewingRecord(item); }}
                              className="btn btn-ghost min-h-[30px] px-3 py-1 text-[11px] text-ink-200"
                            >
                              Details
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pagination
              total={isUnsafe ? unsafeRows.length : safeRows.length}
              page={page}
              pageSize={PAGE_SIZE}
              onChange={setPage}
            />
          </>
        )}
      </div>
    );
  };

  // ★ Uninspected equipment table
  const renderUninspectedTable = () => {
    return (
      <div>
        {loading ? (
          <div className="flex flex-col items-center justify-center gap-3 py-16 text-ink-500">
            <div className="h-7 w-7 animate-spin rounded-full border-2 border-ink-700 border-t-ember-500" />
            <p className="text-xs">Loading equipment…</p>
          </div>
        ) : uninspSlice.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-line bg-ink-850 staff-tone-emerald">
              <CheckIcon size={17} />
            </span>
            <p className="max-w-md text-sm text-ink-400">
              {notInspectedCount === 0
                ? 'All equipment in the masterlist has been inspected. No pending items.'
                : 'No uninspected equipment match your filters.'}
            </p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="mobile-cards w-full min-w-[760px] text-left">
                <thead>
                  <tr className="border-b border-line bg-ink-950/40">
                    <th className="th">Equipment ID</th>
                    <th className="th">Type</th>
                    <th className="th">Entity / Facility</th>
                    <th className="th">Area / Location</th>
                    <th className="th text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {uninspSlice.map((equip) => (
                    <tr key={equip.id} className="transition-colors hover:bg-ink-950/40">
                      <td data-label="Equipment ID" className="td font-semibold staff-tone-amber">{equip.no_id}</td>
                      <td data-label="Type" className="td">
                        <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${getTypeBadgeColor(equip.type)}`}>
                          {equip.type}
                        </span>
                      </td>
                      <td data-label="Entity / Facility" className="td text-xs">
                        {equip.entity && <div className="font-medium text-ink-200">{equip.entity}</div>}
                        {equip.facility && <div className="text-[11px] text-ink-500">{equip.facility}</div>}
                        {!equip.entity && !equip.facility && <span className="italic text-ink-600">—</span>}
                      </td>
                      <td data-label="Area / Location" className="td text-xs text-ink-300">
                        {[equip.area, equip.location].filter(Boolean).join(' · ') || (equip.area || '—')}
                      </td>
                      <td data-label="Status" className="td text-right">
                        <span className="inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium tone-amber">
                          <AlertTriangleIcon size={11} />
                          Not inspected
                        </span>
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

  // ★ Professional Inspection Result Report table
  const renderReport = () => {
    return (
      <div>
        {loading ? (
          <div className="flex flex-col items-center justify-center gap-3 py-16 text-ink-500">
            <div className="h-7 w-7 animate-spin rounded-full border-2 border-ink-700 border-t-ember-500" />
            <p className="text-xs">Loading report…</p>
          </div>
        ) : reportSlice.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-line bg-ink-850 text-ink-500">
              <SearchIcon size={17} />
            </span>
            <p className="text-sm text-ink-400">No inspection results match your filters.</p>
          </div>
        ) : (
          <>
            {/* ── Report masthead ── */}
            <div className="border-b border-line bg-ink-950/40 px-4 py-4 sm:px-5">
              <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex min-w-0 items-center gap-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/logoyj.jpeg"
                    alt=""
                    className="h-10 w-10 shrink-0 rounded-lg border border-line bg-white object-contain p-1 sm:h-11 sm:w-11"
                    draggable={false}
                  />
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold tracking-tight text-ink-100">Inspection Result Report</h3>
                    <p className="mt-0.5 text-xs text-ink-400">
                      <span className="font-medium text-ink-200">{entityLabel}</span>
                      <span className="mx-1.5 text-ink-600">·</span>
                      <span className="text-ink-300">{facilityLabel}</span>
                    </p>
                    <p className="mt-0.5 text-[11px] text-ink-500">
                      {periodText} <span className="mx-1 text-ink-600">·</span>{' '}
                      <span className="tabular-nums text-ink-300">{totalInspections}</span> inspection results
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <span className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium tabular-nums ${
                      healthScore >= 80 ? 'tone-emerald' : 'tone-amber'
                    }`}>
                      {healthScore >= 80 ? <CheckIcon size={12} /> : <AlertTriangleIcon size={12} />}
                      {healthScore}% health score
                    </span>
                    <span className="text-[11px] leading-tight text-ink-500">
                      {safeCount} pass · {resolvedCount} resolved · {inProgressCount} in progress · {openCount} open
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handlePrintReport}
                    disabled={printingReport || !hasPeriodFilter || filteredInspections.length === 0}
                    className="btn btn-ghost min-h-[34px] shrink-0 gap-1.5 px-3 py-1.5 text-xs"
                    title="Print professional result report (A4 landscape)"
                  >
                    <PrintIcon size={13} />
                    {printingReport ? 'Preparing…' : 'Print Report'}
                  </button>
                </div>
              </div>
            </div>

            {/* ── Report table with inspection photos & CAPA tracking ── */}
            <div className="w-full overflow-x-auto">
              {/* Desktop table — hidden on mobile, card layout below handles small screens */}
              <table className="mobile-cards w-full min-w-[1160px] table-fixed text-left">
                <thead className="hidden md:table-header-group">
                  <tr className="border-b border-line bg-ink-950/40">
                    <th className="th w-[136px]">Photo</th>
                    <th className="th w-[104px]">Equipment ID</th>
                    <th className="th w-[132px]">Type</th>
                    <th className="th w-[128px]">Entity / Facility</th>
                    <th className="th w-[112px]">Date / Period</th>
                    <th className="th w-[110px]">Inspector</th>
                    <th className="th w-[140px]">Status / CAPA</th>
                    <th className="th">Findings &amp; Corrective Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {reportSlice.map((item) => {
                    const entity   = item.equipment?.entity   ?? '';
                    const facility = item.equipment?.facility ?? '';
                    const photos = (item.photo_url || '').split(',').map((p) => p.trim()).filter(Boolean);
                    const isPass = item.status === 'PASS';
                    const improvement = improvementsMap.get(item.id);
                    const beforePhoto = photos.length > 0 ? photos[0] : (improvement?.before_photo_url || null);
                    const afterPhoto = improvement?.after_photo_url || null;
                    const capaStatus = improvement?.status || 'OPEN';
                    const capaLabel = capaStatus === 'RESOLVED' ? 'Resolved' : capaStatus === 'IN_PROGRESS' ? 'In progress' : 'Open';

                    return (
                      <tr
                        key={item.id}
                        onClick={() => setViewingRecord(item)}
                        className="cursor-pointer align-top transition-colors hover:bg-ink-950/40"
                      >
                        <td data-label="Photo" className="td align-top">
                          <div className="flex items-center gap-1.5">
                            {beforePhoto ? (
                              <div className="relative shrink-0">
                                <ProtectedImage
                                  src={beforePhoto}
                                  alt={`${item.equipment_no_id} inspection photo`}
                                  onPreview={() => setViewingRecord(item)}
                                  className="h-11 w-12 rounded-md border border-line object-cover"
                                />
                                {afterPhoto && (
                                  <span className="absolute -bottom-1 -left-1 rounded border px-1 text-[11px] font-medium leading-tight tone-rose">
                                    Before
                                  </span>
                                )}
                              </div>
                            ) : !afterPhoto ? (
                              <span className="inline-flex h-11 w-12 shrink-0 items-center justify-center rounded-md border border-line bg-ink-850 text-ink-600">
                                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                                  <rect x="3" y="3" width="18" height="18" rx="2" />
                                  <circle cx="9" cy="9" r="2" />
                                  <path d="m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21" />
                                </svg>
                              </span>
                            ) : null}

                            {afterPhoto && (
                              <div className="relative shrink-0">
                                <ProtectedImage
                                  src={afterPhoto}
                                  alt={`${item.equipment_no_id} fixed photo`}
                                  onPreview={() => setViewingRecord(item)}
                                  className="h-11 w-12 rounded-md border border-emerald-500/50 object-cover"
                                />
                                <span className="absolute -bottom-1 -right-1 rounded border px-1 text-[11px] font-medium leading-tight tone-emerald">
                                  Fixed
                                </span>
                              </div>
                            )}
                          </div>
                        </td>
                        <td data-label="Equipment ID" className={`td align-top font-semibold ${isPass ? 'staff-tone-emerald' : 'staff-tone-rose'}`}>
                          {item.equipment_no_id}
                        </td>
                        <td data-label="Type" className="td align-top">
                          <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${getTypeBadgeColor(item.equipment_type)}`}>
                            {item.equipment_type}
                          </span>
                        </td>
                        <td data-label="Entity / Facility" className="td text-xs align-top">
                          {entity && <div className="font-medium text-ink-200">{entity}</div>}
                          {facility && <div className="text-[11px] text-ink-500">{facility}</div>}
                          {!entity && !facility && <span className="italic text-ink-600">—</span>}
                        </td>
                        <td data-label="Date / Period" className="td text-xs text-ink-300 align-top">
                          <div>{item.inspection_date}</div>
                          <div className="text-[11px] text-ink-500">{item.week} ({item.month_year})</div>
                        </td>
                        <td data-label="Inspector" className="td text-xs text-ink-200 align-top">
                          {item.inspector_name}
                        </td>
                        <td data-label="Status / CAPA" className="td align-top">
                          {isPass ? (
                            <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-2 py-0.5 text-[11px] font-medium tone-emerald">
                              <CheckIcon size={11} />
                              {isRefillSkipped(item) ? 'PASS · Refill' : 'PASS'}
                            </span>
                          ) : (
                            <div className="flex min-w-0 flex-col items-start gap-1.5">
                              <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                                capaStatus === 'RESOLVED'
                                  ? 'tone-emerald'
                                  : capaStatus === 'IN_PROGRESS'
                                    ? 'tone-amber'
                                    : 'tone-rose'
                              }`}>
                                {capaStatus === 'RESOLVED'
                                  ? <CheckIcon size={11} />
                                  : capaStatus === 'IN_PROGRESS'
                                    ? <ClockIcon size={11} />
                                    : <AlertTriangleIcon size={11} />}
                                {capaLabel}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setActiveImprovementInspection(item);
                                  setActiveExistingImprovement(improvement || null);
                                }}
                                className="btn btn-ghost min-h-[28px] shrink-0 px-2 py-1 text-[11px]"
                              >
                                {improvement ? 'Edit CAPA' : '+ Log fix'}
                              </button>
                            </div>
                          )}
                        </td>
                        <td data-label="Findings & Actions" className="td whitespace-normal break-words text-xs align-top">
                          <div className="leading-snug">
                            {item.remarks ? (
                              <span className="text-ink-200">{item.remarks}</span>
                            ) : (
                              <span className="italic text-ink-600">No remarks</span>
                            )}
                          </div>
                          {improvement && (
                            <div className="mt-1.5 space-y-1 rounded-md border border-line bg-ink-950/40 px-2.5 py-2 text-[11px] leading-snug">
                              {(improvement.action_taken || improvement.action_plan) && (
                                <div className="break-words">
                                  <span className="text-ink-500">Action: </span>
                                  <span className="text-ink-200">{improvement.action_taken || improvement.action_plan}</span>
                                </div>
                              )}
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                                {improvement.pic_name && (
                                  <span className="text-ink-500">
                                    PIC: <span className="text-ink-300">{improvement.pic_name}</span>
                                  </span>
                                )}
                                {improvement.completion_date ? (
                                  <span className="staff-tone-emerald">Done: {improvement.completion_date}</span>
                                ) : improvement.target_date ? (
                                  <span className="staff-tone-amber">Target: {improvement.target_date}</span>
                                ) : null}
                              </div>
                            </div>
                          )}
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

  const reportTabs: { key: TabKey; label: string; shortLabel: string; count: number; tone: 'amber' | 'rose' | 'emerald' | 'sky' }[] = [
    { key: 'uninspected', label: 'Uninspected Equipment', shortLabel: 'Uninspected', count: notInspectedCount, tone: 'amber' },
    { key: 'unsafe', label: 'Unsafe Conditions', shortLabel: 'Unsafe', count: unsafeCount, tone: 'rose' },
    { key: 'safe', label: 'Safe Conditions', shortLabel: 'Safe', count: safeCount, tone: 'emerald' },
    { key: 'report', label: 'Result Report', shortLabel: 'Report', count: totalInspections, tone: 'sky' },
  ];

  return (
    <>
      <div className="staff-dashboard min-h-screen w-full bg-ink-950 p-3 text-ink-200 sm:p-4 md:p-6 lg:p-8">
        <div className="mx-auto w-full max-w-[1600px] min-w-0 space-y-4 sm:space-y-5">

          {/* ── Header ── */}
          <header className="panel min-w-0">
            <div className="flex flex-col gap-4 p-4 sm:p-5 md:px-6 lg:flex-row lg:items-center lg:justify-between lg:gap-6 lg:py-5">
              <div className="flex min-w-0 items-center gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/logoyj.jpeg"
                  alt=""
                  className="h-10 w-10 shrink-0 rounded-lg border border-line bg-ink-950 object-contain p-1 sm:h-11 sm:w-11"
                  draggable={false}
                />
                <div className="min-w-0">
                  <h1 className="text-xl font-semibold tracking-tight text-ink-100 sm:text-2xl">Inspection Reports</h1>
                  <p className="mt-0.5 text-xs leading-relaxed text-ink-500">
                    Safety results, corrective actions, and equipment coverage by period.
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <ToolsMenu id="reports-tools-menu" sections={toolsMenuSections} />
                <button
                  type="button"
                  onClick={() => { setLoading(true); setReloadTrigger((t) => t + 1); }}
                  disabled={loading}
                  className="btn btn-ghost min-h-[40px] gap-1.5 px-3 py-2 text-xs"
                  title={lastFetched ? `Last updated ${lastFetched.toLocaleTimeString()}` : 'Refresh data'}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={loading ? 'animate-spin' : ''}>
                    <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
                    <path d="M21 3v5h-5" />
                    <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
                    <path d="M3 21v-5h5" />
                  </svg>
                  Refresh
                </button>
                <button
                  type="button"
                  onClick={handlePrintFiltered}
                  disabled={printing || !hasPeriodFilter || filteredInspections.length === 0}
                  className="btn btn-primary min-h-[40px] gap-1.5 px-4 py-2 text-xs"
                  title="Print A4 inspection checklists for the selected period"
                >
                  <PrintIcon size={14} />
                  {printing ? 'Preparing…' : `Print checklists (${filteredInspections.length})`}
                </button>
              </div>
            </div>
          </header>

          {/* ── Filters ── */}
          <section className="panel min-w-0 overflow-hidden" aria-label="Report filters">
            <div className="space-y-3 p-4 sm:p-5">
              <div className="grid grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] gap-x-2.5 gap-y-3 md:grid-cols-2 xl:grid-cols-[minmax(220px,1.4fr)_repeat(5,minmax(0,1fr))]">
                <div className="order-1 col-span-2 min-w-0 xl:col-span-1">
                  <label htmlFor="reports-search" className="field-label">Search</label>
                  <div className="relative">
                    <SearchIcon size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-500" />
                    <input
                      id="reports-search"
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="ID, inspector, or type…"
                      autoComplete="off"
                      className="input min-w-0 w-full py-2 pl-9 pr-11 text-xs md:pr-9"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        aria-label="Clear search"
                        title="Clear search"
                        className="absolute right-1 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-md text-ink-500 transition-colors hover:bg-ink-800 hover:text-ink-100 md:h-8 md:w-8"
                      >
                        <XIcon size={13} />
                      </button>
                    )}
                  </div>
                </div>

                <FilterSelect
                  id="reports-filter-month"
                  label="Month"
                  value={selectedMonth}
                  onChange={setSelectedMonth}
                  className="order-2 md:order-6"
                >
                  <option value="">All Months</option>
                  {monthOptions.map((m) => (
                    <option key={m} value={m}>{formatMonthYear(m)}</option>
                  ))}
                </FilterSelect>

                <FilterToggle
                  expanded={showFilters}
                  onToggle={() => setShowFilters((v) => !v)}
                  controls="reports-mobile-filters"
                  activeCount={
                    (selectedEntity !== 'All' ? 1 : 0) +
                    (selectedFacility !== 'All' ? 1 : 0) +
                    (selectedType !== 'All' ? 1 : 0) +
                    (selectedWeek ? 1 : 0)
                  }
                  className="order-3 self-end"
                />

                <div
                  id="reports-mobile-filters"
                  className={`order-4 col-span-2 grid-cols-2 gap-x-2.5 gap-y-3 md:contents ${showFilters ? 'grid' : 'hidden'}`}
                >
                  <FilterSelect
                    id="reports-filter-entity"
                    label="Entity"
                    value={selectedEntity}
                    onChange={(v) => { setSelectedEntity(v); setSelectedFacility('All'); }}
                    className="md:order-2"
                  >
                    {uniqueEntities.map((e) => <option key={e} value={e}>{e === 'All' ? 'All Entities' : e}</option>)}
                  </FilterSelect>

                  <FilterSelect
                    id="reports-filter-facility"
                    label="Facility"
                    value={selectedFacility}
                    onChange={setSelectedFacility}
                    className="md:order-3"
                  >
                    {uniqueFacilities.map((f) => <option key={f} value={f}>{f === 'All' ? 'All Facilities' : f}</option>)}
                  </FilterSelect>

                  <FilterSelect
                    id="reports-filter-type"
                    label="Equipment Type"
                    value={selectedType}
                    onChange={setSelectedType}
                    className="md:order-4"
                  >
                    <option value="All">All Types</option>
                    {equipmentTypeFilterOptions.map((t) => <option key={t} value={t}>{t}</option>)}
                  </FilterSelect>

                  <FilterSelect
                    id="reports-filter-week"
                    label="Week"
                    value={selectedWeek}
                    onChange={setSelectedWeek}
                    disabled={!selectedMonth}
                    className="md:order-7"
                  >
                    <option value="">All Weeks</option>
                    {weekOptions.map((w) => (
                      <option key={w} value={w}>{w}</option>
                    ))}
                  </FilterSelect>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
                <button type="button" onClick={setThisMonth} className="btn btn-ghost min-h-[34px] px-3 py-1.5 text-xs">
                  This Month
                </button>
                {(selectedMonth || selectedWeek) && (
                  <button type="button" onClick={clearDates} className="btn btn-ghost min-h-[34px] gap-1.5 px-3 py-1.5 text-xs">
                    <XIcon size={12} /> Clear
                  </button>
                )}
                <span className="ml-auto text-[11px] tabular-nums text-ink-500" aria-live="polite">
                  {periodText}
                </span>
              </div>
            </div>
          </section>

          {!hasPeriodFilter ? (
            /* ── Period gate: one prompt covers metrics, coverage and results ── */
            <section className="panel min-w-0 overflow-hidden" aria-label="Select a period">
              <FilterRequired scope="report metrics, coverage, and results" />
            </section>
          ) : (
            <>
              {/* ── Metric ledger ── */}
              <MetricLedger label="Report summary">
                <MetricCell
                  label="Total inspections"
                  value={totalInspections}
                  sub="In selected filters"
                />
                <MetricCell
                  label="Needs attention"
                  value={openCount}
                  tone={openCount > 0 ? 'rose' : 'emerald'}
                  sub="Open CAPA · needs action"
                />
                <MetricCell
                  label="Resolved (CAPA)"
                  value={resolvedCount}
                  tone={resolvedCount > 0 ? 'emerald' : 'neutral'}
                  sub="Corrective actions completed"
                />
                <MetricCell
                  label="In progress (CAPA)"
                  value={inProgressCount}
                  tone={inProgressCount > 0 ? 'amber' : 'neutral'}
                  sub="Corrective actions ongoing"
                />
                <MetricCell
                  label="Safe"
                  value={safeCount}
                  tone={safeCount > 0 || totalInspections === 0 ? 'emerald' : 'neutral'}
                  sub="PASS results"
                />
                <MetricCell
                  label="Not inspected"
                  value={notInspectedCount}
                  tone={notInspectedCount > 0 ? 'amber' : 'emerald'}
                  sub={`of ${totalMasterlistCount} total equipment`}
                />
                <ScoreCell rate={healthScore} addressed={resolvedCount + inProgressCount} />
              </MetricLedger>

              {/* ── Coverage breakdown ── */}
              <TypeBreakdown
                inspections={coverageInspections}
                masterlist={coverageMasterlist}
                types={equipmentTypeFilterOptions}
                periodText={periodText}
                activeType={selectedType}
              />

              {/* ── Tabbed results ── */}
              <section className="panel min-w-0 overflow-hidden" aria-label="Inspection results">
                <div className="flex overflow-x-auto border-b border-line scrollbar-none" role="group" aria-label="Report view">
                  {reportTabs.map((tab) => {
                    const active = activeTab === tab.key;
                    return (
                      <button
                        key={tab.key}
                        type="button"
                        onClick={() => setActiveTab(tab.key)}
                        aria-pressed={active}
                        className={`-mb-px inline-flex min-h-[46px] flex-1 shrink-0 items-center justify-center gap-1 whitespace-nowrap border-b-2 px-1.5 py-3 text-xs font-medium transition-colors sm:flex-none sm:gap-2 sm:px-4 ${
                          active
                            ? 'border-ink-100 text-ink-100'
                            : 'border-transparent text-ink-500 hover:text-ink-200'
                        }`}
                      >
                        <span className="sm:hidden">{tab.shortLabel}</span>
                        <span className="hidden sm:inline">{tab.label}</span>
                        <span className={`inline-flex min-w-[20px] items-center justify-center rounded-md border px-1 py-0.5 text-[11px] font-medium tabular-nums sm:min-w-[24px] sm:px-1.5 ${
                          active ? `tone-${tab.tone}` : 'border-line bg-ink-850 text-ink-500'
                        }`}>
                          {tab.count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div key={activeTab} className="animate-rise">
                  {activeTab === 'uninspected'
                    ? renderUninspectedTable()
                    : activeTab === 'unsafe'
                      ? renderTable(unsafeSlice, 'unsafe', unsafePage, setUnsafePage)
                      : activeTab === 'safe'
                        ? renderTable(safeSlice, 'safe', safePage, setSafePage)
                        : renderReport()}
                </div>
              </section>
            </>
          )}
        </div>
      </div>

      <InspectionDetailModal
        inspection={viewingRecord}
        onClose={() => setViewingRecord(null)}
        onEdit={(item) => setEditingRecord(item)}
      />

      {editingRecord && (
        <div className="fixed inset-0 z-50 overflow-y-auto p-4 md:p-6 bg-ink-950/80 backdrop-blur-md flex justify-center items-start animate-rise">
          <div className="relative w-full max-w-4xl bg-ink-900 border border-line rounded-2xl shadow-2xl shadow-black/40 p-6 my-auto sm:my-8">
            <div className="flex items-center justify-between border-b border-line pb-4 mb-6">
              <h2 className="text-lg font-semibold text-ink-100">
                Edit Inspection Log (Admin Mode)
              </h2>
              <button
                onClick={() => setEditingRecord(null)}
                aria-label="Close"
                className="icon-btn"
              >
                <XIcon size={16} />
              </button>
            </div>

            <InspectionForm
              editRecord={editingRecord}
              onSuccess={() => {
                setEditingRecord(null);
                setReloadTrigger((t) => t + 1);
              }}
              onCancel={() => setEditingRecord(null)}
            />
          </div>
        </div>
      )}

      {activeImprovementInspection && (
        <ImprovementModal
          inspection={activeImprovementInspection}
          existingImprovement={activeExistingImprovement}
          onClose={() => {
            setActiveImprovementInspection(null);
            setActiveExistingImprovement(null);
          }}
          onSuccess={() => setReloadTrigger((prev) => prev + 1)}
        />
      )}

      <AlertModal state={alertModal} onClose={() => setAlertModal(null)} />
      <ExportProgressOverlay
        state={liveExport}
        onCancel={exportProgress.cancel}
        onDismiss={exportProgress.dismiss}
      />
    </>
  );
}
