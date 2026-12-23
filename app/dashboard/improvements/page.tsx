'use client';

import React, { useEffect, useState, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { getSupabaseClient } from '@/app/lib/supabaseClient';
import ImprovementModal, { ImprovementRecord } from '@/app/components/inspection/ImprovementModal';
import { InspectionRecord } from '@/app/components/inspection/InspectionDetailModal';
import InspectionDetailModal from '@/app/components/inspection/InspectionDetailModal';
import ProtectedImage from '@/app/components/ui/ProtectedImage';
import ImageModal from '@/app/components/ui/ImageModal';
import { AlertModal, AlertState } from '@/app/components/ui/CustomModal';
import { fetchAllRows } from '@/app/lib/pagedFetch';
import { ToolsMenu, type ToolsMenuSection } from '@/app/components/dashboard/ToolsMenu';
import { FilterSelect, FilterToggle, MetricCell } from '@/app/components/dashboard/Ledger';
import { SearchIcon, XIcon } from '@/app/components/ui/icons';
import { isExportAbortError } from '@/app/lib/exportProgress';
import { ExportProgressOverlay, useExportProgress } from '@/app/components/ui/ExportProgress';

function getTypeBadgeColor(type: string): string {
  switch (type) {
    case 'Fire Alarm': return 'tone-ember';
    case 'Fire Hydrant': return 'tone-sky';
    case 'Fire Extinguisher': return 'tone-orange';
    case 'Emergency Lamp': return 'tone-amber';
    default: return 'bg-white/[0.04] text-ink-300 border-line';
  }
}

function getStatusBadge(status?: string) {
  switch (status) {
    case 'RESOLVED':
      return <span className="text-[11px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded border tone-emerald">RESOLVED (Fixed)</span>;
    case 'IN_PROGRESS':
      return <span className="text-[11px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded border tone-amber">IN_PROGRESS (Repairing)</span>;
    default:
      return <span className="text-[11px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded border tone-rose">OPEN (Needs Action)</span>;
  }
}

interface CombinedUnsafeRecord {
  inspection: InspectionRecord;
  improvement: ImprovementRecord | null;
}

export default function ImprovementsPage() {
  const router = useRouter();
  const supabase = getSupabaseClient();

  const [records, setRecords] = useState<CombinedUnsafeRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [reloadTrigger, setReloadTrigger] = useState(0);

  // Filter states
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedStatus, setSelectedStatus] = useState('ALL');
  const [selectedType, setSelectedType] = useState('ALL');
  const [selectedEntity, setSelectedEntity] = useState('ALL');
  const [selectedFacility, setSelectedFacility] = useState('ALL');
  const [showFilters, setShowFilters] = useState(false);

  // Modal states
  const [activeImprovementInspection, setActiveImprovementInspection] = useState<InspectionRecord | null>(null);
  const [activeExistingImprovement, setActiveExistingImprovement] = useState<ImprovementRecord | null>(null);
  const [viewingInspection, setViewingInspection] = useState<InspectionRecord | null>(null);
  const [previewImage, setPreviewImage] = useState<{ url: string; title: string } | null>(null);
  const [alertModal, setAlertModal] = useState<AlertState | null>(null);
  const [exporting, setExporting] = useState(false);
  const exportProgress = useExportProgress();
  const liveExport = exportProgress.state;
  const [printing, setPrinting] = useState(false);

  useEffect(() => {
    const fetchData = async () => {
      setLoading(true);

      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData.session) {
        router.push('/');
        return;
      }

      // Fetch inspections marked NEEDS_ATTENTION OR inspections with an existing improvement.
      // NOTE: fetch ALL pages — inspections exceeds PostgREST's 1000-row default
      // limit; a truncated fetch silently drops the oldest records.
      let inspData: InspectionRecord[];
      let impData: ImprovementRecord[];
      try {
        [inspData, impData] = await Promise.all([
          fetchAllRows<InspectionRecord>(
            supabase,
            'inspections',
            `
              *,
              equipment:equipment_id(location, facility, area, entity)
            `
          ),
          fetchAllRows<ImprovementRecord>(supabase, 'improvements', '*'),
        ]);
      } catch (err) {
        setAlertModal({ isOpen: true, title: 'Error', message: err instanceof Error ? err.message : 'Failed to fetch data.', type: 'error' });
        setLoading(false);
        return;
      }

      // Fetch the logged-in user's assigned entity/facility for auto-filtering
      const { data: profileData } = await supabase
        .from('profiles')
        .select('role, entity, facility, pic:pic_id(entity, facility)')
        .eq('id', sessionData.session.user.id)
        .single();

      if (profileData) {
        const assignedEntity = profileData.entity || profileData.pic?.entity;
        const assignedFacility = profileData.facility || profileData.pic?.facility;
        if (assignedEntity) setSelectedEntity(assignedEntity);
        if (assignedFacility) setSelectedFacility(assignedFacility);
      }

      const impMap = new Map<string, ImprovementRecord>();
      impData.forEach((imp) => {
        impMap.set(imp.inspection_id, imp);
      });

      const combined: CombinedUnsafeRecord[] = [];
      inspData.forEach((insp) => {
        const imp = impMap.get(insp.id) || null;
        // Include if inspection needs attention OR if there is an improvement record
        if (insp.status === 'NEEDS_ATTENTION' || imp !== null) {
          combined.push({
            inspection: insp,
            improvement: imp,
          });
        }
      });

      setRecords(combined);
      setLoading(false);
    };

    fetchData();
  }, [supabase, router, reloadTrigger]);

  // Unique options for dropdowns
  const uniqueEntities = useMemo(() => {
    const set = new Set<string>();
    records.forEach((r) => {
      const ent = r.inspection.equipment?.entity;
      if (ent) set.add(ent);
    });
    return ['ALL', ...Array.from(set).sort()];
  }, [records]);

  const uniqueFacilities = useMemo(() => {
    const set = new Set<string>();
    records.forEach((r) => {
      const fac = r.inspection.equipment?.facility;
      if (fac) set.add(fac);
    });
    return ['ALL', ...Array.from(set).sort()];
  }, [records]);

  const uniqueTypes = useMemo(() => {
    const set = new Set<string>();
    records.forEach((r) => {
      if (r.inspection.equipment_type) set.add(r.inspection.equipment_type);
    });
    return ['ALL', ...Array.from(set).sort()];
  }, [records]);

  // Filtered records
  const filteredRecords = useMemo(() => {
    return records.filter((r) => {
      const impStatus = r.improvement?.status || 'OPEN';
      const matchesStatus = selectedStatus === 'ALL' || impStatus === selectedStatus;
      const matchesType = selectedType === 'ALL' || r.inspection.equipment_type === selectedType;
      const matchesEntity = selectedEntity === 'ALL' || r.inspection.equipment?.entity === selectedEntity;
      const matchesFacility = selectedFacility === 'ALL' || r.inspection.equipment?.facility === selectedFacility;

      const q = searchQuery.toLowerCase();
      const matchesSearch =
        !q ||
        r.inspection.equipment_no_id.toLowerCase().includes(q) ||
        r.inspection.equipment_type.toLowerCase().includes(q) ||
        (r.inspection.inspector_name && r.inspection.inspector_name.toLowerCase().includes(q)) ||
        (r.improvement?.pic_name && r.improvement.pic_name.toLowerCase().includes(q)) ||
        (r.improvement?.action_taken && r.improvement.action_taken.toLowerCase().includes(q)) ||
        (r.inspection.remarks && r.inspection.remarks.toLowerCase().includes(q));

      return matchesStatus && matchesType && matchesEntity && matchesFacility && matchesSearch;
    });
  }, [records, selectedStatus, selectedType, selectedEntity, selectedFacility, searchQuery]);

  // Calculated KPIs
  const totalUnsafe = records.length;
  const openCount = records.filter((r) => (!r.improvement || r.improvement.status === 'OPEN')).length;
  const inProgressCount = records.filter((r) => r.improvement?.status === 'IN_PROGRESS').length;
  const resolvedCount = records.filter((r) => r.improvement?.status === 'RESOLVED').length;
  const resolutionRate = totalUnsafe > 0 ? Math.round((resolvedCount / totalUnsafe) * 100) : 0;

  const handleOpenModal = (inspection: InspectionRecord, existing: ImprovementRecord | null) => {
    setActiveImprovementInspection(inspection);
    setActiveExistingImprovement(existing);
  };

  // ── Tools: CAPA register Excel export + result report print ──
  const entityLabel = selectedEntity === 'ALL' ? 'All Entities' : selectedEntity;
  const facilityLabel = selectedFacility === 'ALL' ? 'All Facilities' : selectedFacility;

  const exportRows = useMemo(() => {
    const now = new Date();
    const todayStart = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    const daysOverdue = (target?: string | null, status?: string | null): number | null => {
      if (!target || (status || 'OPEN') === 'RESOLVED') return null;
      const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(target.trim());
      if (!m) return null;
      const due = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
      const days = Math.floor((todayStart - due) / 86_400_000);
      return days > 0 ? days : null;
    };
    return filteredRecords.map(({ inspection, improvement }) => ({
      no_id: inspection.equipment_no_id,
      type: inspection.equipment_type,
      entity: inspection.equipment?.entity ?? '',
      facility: inspection.equipment?.facility ?? '',
      area: inspection.equipment?.area ?? '',
      location: inspection.equipment?.location ?? '',
      inspection_date: inspection.inspection_date,
      inspector_name: inspection.inspector_name,
      capa_status: improvement?.status || 'OPEN',
      issue: improvement?.issue_description || inspection.remarks || '',
      action_plan: improvement?.action_plan ?? '',
      action_taken: improvement?.action_taken ?? inspection.action_taken ?? '',
      pic_name: improvement?.pic_name ?? '',
      target_date: improvement?.target_date ?? '',
      completion_date: improvement?.completion_date ?? '',
      days_overdue: daysOverdue(improvement?.target_date, improvement?.status),
    }));
  }, [filteredRecords]);

  const capaFilters = useMemo(() => {
    const list: { label: string; value: string }[] = [];
    if (searchQuery.trim()) list.push({ label: 'Search', value: searchQuery.trim() });
    list.push({ label: 'Status', value: selectedStatus === 'ALL' ? 'All Statuses' : selectedStatus });
    list.push({ label: 'Entity', value: entityLabel });
    list.push({ label: 'Facility', value: facilityLabel });
    list.push({ label: 'Type', value: selectedType === 'ALL' ? 'All Types' : selectedType });
    return list;
  }, [searchQuery, selectedStatus, entityLabel, facilityLabel, selectedType]);

  const handleExport = async () => {
    if (exporting || filteredRecords.length === 0) return;
    setExporting(true);
    const session = exportProgress.start('CAPA register');
    try {
      const { exportImprovementsRegister } = await import('@/app/lib/opsExcel');
      await exportImprovementsRegister({
        rows: exportRows,
        filters: capaFilters,
        totalRecords: records.length,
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

  const handlePrintReport = async () => {
    if (printing || filteredRecords.length === 0) return;
    setPrinting(true);
    try {
      const { printResultReport } = await import('@/app/lib/printResultReport');
      const filteredResolved = filteredRecords.filter((r) => r.improvement?.status === 'RESOLVED').length;
      const filteredInProgress = filteredRecords.filter((r) => r.improvement?.status === 'IN_PROGRESS').length;
      const filteredOpen = filteredRecords.length - filteredResolved - filteredInProgress;
      const resolutionRate = filteredRecords.length > 0
        ? Math.round((filteredResolved / filteredRecords.length) * 100)
        : 0;

      await printResultReport({
        records: filteredRecords.map(({ inspection, improvement }) => ({
          ...inspection,
          improvement: improvement ? {
            id: improvement.id,
            issue_description: improvement.issue_description,
            action_plan: improvement.action_plan,
            action_taken: improvement.action_taken,
            pic_name: improvement.pic_name,
            target_date: improvement.target_date,
            completion_date: improvement.completion_date,
            status: improvement.status,
            before_photo_url: improvement.before_photo_url,
            after_photo_url: improvement.after_photo_url,
          } : null,
        })),
        entity: entityLabel,
        facility: facilityLabel,
        period: 'All Recorded Dates',
        safeCount: 0,
        unsafeCount: filteredRecords.length,
        resolvedCount: filteredResolved,
        inProgressCount: filteredInProgress,
        openCount: filteredOpen,
        passRate: 0,
        healthScore: resolutionRate,
      });
    } catch (err) {
      setAlertModal({
        isOpen: true,
        title: 'Print Error',
        message: err instanceof Error ? err.message : 'Failed to generate printable result report.',
        type: 'error',
      });
    } finally {
      setPrinting(false);
    }
  };

  const toolsMenuSections: ToolsMenuSection[] = [
    {
      title: 'Data',
      items: [
        {
          icon: 'export',
          label: exporting ? 'Exporting…' : 'Export Excel (CAPA register)',
          hint: 'Download the filtered CAPA register and summary sheet',
          disabled: exporting || filteredRecords.length === 0,
          onClick: () => { void handleExport(); },
        },
      ],
    },
    {
      title: 'Print',
      items: [
        {
          icon: 'print',
          label: 'CAPA result report',
          hint: 'Print the filtered unsafe conditions as an Inspection & CAPA Result Report',
          disabled: printing || filteredRecords.length === 0,
          onClick: () => { void handlePrintReport(); },
        },
      ],
    },
  ];

  return (
    <div className="staff-dashboard min-h-screen w-full bg-ink-950 p-3 text-ink-200 sm:p-4 md:p-6 lg:p-8">
      <div className="mx-auto w-full max-w-[1600px] min-w-0 space-y-4 sm:space-y-5">
      {/* Header */}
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
              <h1 className="text-xl font-semibold tracking-tight text-ink-100 sm:text-2xl">Unsafe Condition Improvements</h1>
              <p className="mt-0.5 text-xs leading-relaxed text-ink-500">
                Track corrective action plans, target resolution dates, and proof of fix for unsafe equipment inspections.
              </p>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <ToolsMenu id="improvements-tools-menu" sections={toolsMenuSections} />
          </div>
        </div>
      </header>

      {/* KPI ledger */}
      <section className="panel min-w-0 overflow-hidden" aria-label="Improvement summary">
        <div className="grid grid-cols-2 gap-px bg-line md:grid-cols-5">
          <MetricCell label="Total Unsafe" value={totalUnsafe} sub="Unsafe inspection logs" />
          <MetricCell
            label="Open"
            value={openCount}
            tone={openCount > 0 ? 'rose' : 'emerald'}
            sub="Action needed"
          />
          <MetricCell
            label="In Progress"
            value={inProgressCount}
            tone={inProgressCount > 0 ? 'amber' : 'neutral'}
            sub="Being fixed"
          />
          <MetricCell
            label="Resolved"
            value={resolvedCount}
            tone={resolvedCount > 0 ? 'emerald' : 'neutral'}
            sub="Fixed & verified"
          />
          <div className="col-span-2 min-w-0 bg-ink-900 md:col-span-1">
            <MetricCell
              label="Resolution Rate"
              value={`${resolutionRate}%`}
              tone={resolutionRate >= 80 ? 'emerald' : resolutionRate >= 50 ? 'amber' : 'rose'}
              sub="Of all unsafe cases"
            />
          </div>
        </div>
      </section>

      {/* Filters & Search */}
      <section className="panel min-w-0 overflow-hidden" aria-label="Improvement filters">
        <div className="space-y-3 p-4 sm:p-5">
          <div className="grid grid-cols-2 gap-x-2.5 gap-y-3 md:grid-cols-4 xl:grid-cols-7">
            <div className="order-1 col-span-2 min-w-0">
              <label htmlFor="improvements-search" className="field-label">Search</label>
              <div className="relative">
                <SearchIcon size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-500" />
                <input
                  id="improvements-search"
                  type="text"
                  placeholder="Search Equipment / PIC…"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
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

            <FilterToggle
              expanded={showFilters}
              onToggle={() => setShowFilters((v) => !v)}
              controls="improvements-mobile-filters"
              activeCount={
                (selectedStatus !== 'ALL' ? 1 : 0) +
                (selectedEntity !== 'ALL' ? 1 : 0) +
                (selectedFacility !== 'ALL' ? 1 : 0) +
                (selectedType !== 'ALL' ? 1 : 0)
              }
              className="order-2 col-span-2 md:hidden"
            />

            <div
              id="improvements-mobile-filters"
              className={`order-3 col-span-2 grid-cols-2 gap-x-2.5 gap-y-3 md:contents ${showFilters ? 'grid' : 'hidden'}`}
            >
              <div className="col-span-2 min-w-0 md:order-2 md:col-span-2">
                <span className="field-label">Status</span>
                <div className="flex gap-1 rounded-lg border border-line bg-ink-950 p-1" role="group" aria-label="Filter by status">
                  {['ALL', 'OPEN', 'IN_PROGRESS', 'RESOLVED'].map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setSelectedStatus(st)}
                      aria-pressed={selectedStatus === st}
                      className={`min-h-[40px] flex-1 rounded-md px-2 text-[11px] font-semibold transition-colors sm:min-h-[36px] sm:text-xs ${
                        selectedStatus === st
                          ? 'staff-segment-active bg-ink-750 text-ink-100'
                          : 'text-ink-400 hover:text-ink-200'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>

              <FilterSelect
                id="improvements-filter-entity"
                label="Entity"
                value={selectedEntity}
                onChange={(v) => { setSelectedEntity(v); setSelectedFacility('ALL'); }}
                className="md:order-3"
              >
                {uniqueEntities.map((f) => (
                  <option key={f} value={f}>{f === 'ALL' ? 'All Entities' : f}</option>
                ))}
              </FilterSelect>

              <FilterSelect
                id="improvements-filter-facility"
                label="Facility"
                value={selectedFacility}
                onChange={setSelectedFacility}
                className="md:order-4"
              >
                {uniqueFacilities.map((f) => (
                  <option key={f} value={f}>{f === 'ALL' ? 'All Facilities' : f}</option>
                ))}
              </FilterSelect>

              <FilterSelect
                id="improvements-filter-type"
                label="Equipment Type"
                value={selectedType}
                onChange={setSelectedType}
                className="md:order-5"
              >
                {uniqueTypes.map((t) => (
                  <option key={t} value={t}>{t === 'ALL' ? 'All Types' : t}</option>
                ))}
              </FilterSelect>
            </div>
          </div>
        </div>
      </section>

      {/* Main Records List */}
      {loading ? (
        <div className="panel flex flex-col items-center justify-center gap-3 py-20 text-ink-500">
          <div className="h-7 w-7 animate-spin rounded-full border-2 border-ink-700 border-t-ember-500"></div>
          <p className="text-sm">Loading improvement records…</p>
        </div>
      ) : filteredRecords.length === 0 ? (
        <div className="panel flex flex-col items-center justify-center gap-2 p-10 text-center sm:p-12">
          <span className="inline-flex h-12 w-12 items-center justify-center rounded-full tone-emerald">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
              <polyline points="22 4 12 14.01 9 11.01" />
            </svg>
          </span>
          <h3 className="text-base font-bold text-ink-100">No Unsafe Condition Logs Found</h3>
          <p className="text-xs text-ink-400 max-w-sm">
            {records.length === 0
              ? 'Great news! All inspected equipment is in good condition with zero reported unsafe items.'
              : 'No records match your selected filter criteria.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:gap-4 lg:grid-cols-2">
          {filteredRecords.map(({ inspection, improvement }) => {
            const impStatus = improvement?.status || 'OPEN';
            const isResolved = impStatus === 'RESOLVED';
            const isOverdue =
              !isResolved &&
              improvement?.target_date &&
              new Date(improvement.target_date) < new Date();
            const beforePhoto = inspection.photo_url
              ? inspection.photo_url.split(',').map((p) => p.trim()).filter(Boolean)[0] || null
              : null;

            return (
              <div
                key={inspection.id}
                className={`panel p-4 sm:p-5 flex min-w-0 flex-col justify-between gap-4 border transition-all ${
                  isResolved
                    ? 'border-emerald-900/30 hover:border-emerald-700/50'
                    : isOverdue
                    ? 'border-rose-800/60 bg-rose-950/10'
                    : 'border-line hover:border-ink-700'
                }`}
              >
                {/* Card Header */}
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[15px] font-bold font-mono text-ink-100 sm:text-sm">
                        {inspection.equipment_no_id}
                      </span>
                      <span className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${getTypeBadgeColor(inspection.equipment_type)}`}>
                        {inspection.equipment_type}
                      </span>
                      {getStatusBadge(impStatus)}
                      {isOverdue && (
                        <span className="text-[11px] font-bold uppercase tracking-wider px-2 py-0.5 rounded border bg-rose-950 text-rose-300 border-rose-800">
                          OVERDUE
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-ink-400">
                      {[inspection.equipment?.facility, inspection.equipment?.area, inspection.equipment?.location]
                        .filter(Boolean)
                        .join(' · ') || 'Location N/A'}
                    </p>
                  </div>

                  <button
                    onClick={() => setViewingInspection(inspection)}
                    className="btn btn-ghost min-h-[36px] shrink-0 gap-1.5 px-3 py-1.5 text-xs"
                  >
                    View Log
                  </button>
                </div>

                {/* Issue Description / Inspector Remarks */}
                <div className="p-3 sm:p-3.5 rounded-lg bg-ink-950/60 border border-line text-xs space-y-1">
                  <span className="font-semibold text-rose-400 block uppercase tracking-wider text-[11px]">
                    Unsafe Condition Issue
                  </span>
                  <p className="text-[13px] text-ink-200 whitespace-pre-line leading-relaxed">
                    {improvement?.issue_description || inspection.remarks || 'Checklist item failed inspection.'}
                  </p>
                </div>

                {/* Before / After Photo Comparison */}
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="min-w-0">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-500 block mb-1">
                      Before Fix (Inspection)
                    </span>
                    {beforePhoto ? (
                      <div
                        className="relative aspect-video rounded-lg overflow-hidden border border-line bg-black cursor-pointer group"
                        onClick={() => setPreviewImage({ url: beforePhoto, title: `Before Fix: ${inspection.equipment_no_id}` })}
                      >
                        <ProtectedImage
                          src={beforePhoto}
                          alt="Before Fix"
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                        />
                      </div>
                    ) : (
                      <div className="h-24 rounded-lg border border-dashed border-line flex items-center justify-center text-[11px] text-ink-500">
                        No Before Photo
                      </div>
                    )}
                  </div>

                  <div className="min-w-0">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-500 block mb-1">
                      After Fix (Proof)
                    </span>
                    {improvement?.after_photo_url ? (
                      <div
                        className="relative aspect-video rounded-lg overflow-hidden border border-emerald-900/60 bg-black cursor-pointer group"
                        onClick={() => setPreviewImage({ url: improvement.after_photo_url!, title: `After Fix: ${inspection.equipment_no_id}` })}
                      >
                        <ProtectedImage
                          src={improvement.after_photo_url}
                          alt="After Fix"
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                        />
                      </div>
                    ) : (
                      <div className="h-24 rounded-lg border border-dashed border-line flex items-center justify-center text-[11px] text-ink-500 italic">
                        Proof pending
                      </div>
                    )}
                  </div>
                </div>

                {/* Improvement Progress & PIC details */}
                <div className="pt-3 border-t border-line flex flex-col gap-3 text-xs sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 space-y-0.5">
                    <span className="text-ink-400 block text-xs">
                      PIC: <strong className="text-ink-200">{improvement?.pic_name || 'Unassigned'}</strong>
                    </span>
                    {improvement?.target_date && (
                      <span className="text-ink-400 block text-xs">
                        Target Date: <strong className="text-ink-200">{improvement.target_date}</strong>
                      </span>
                    )}
                    {improvement?.action_taken && (
                      <span className="text-emerald-400 block text-xs font-medium break-words">
                        Fix: {improvement.action_taken}
                      </span>
                    )}
                  </div>

                  <button
                    onClick={() => handleOpenModal(inspection, improvement)}
                    className={`btn btn-sm w-full shrink-0 justify-center gap-1.5 sm:w-auto ${isResolved ? 'btn-ghost' : 'btn-primary'}`}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
                    </svg>
                    {isResolved ? 'Edit Resolution Details' : improvement ? 'Update Progress' : 'Log Corrective Action'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Improvement Modal */}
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

      {/* Inspection Detail Modal */}
      {viewingInspection && (
        <InspectionDetailModal
          inspection={viewingInspection}
          onClose={() => setViewingInspection(null)}
        />
      )}

      {/* Image Preview Modal */}
      {previewImage && (
        <ImageModal
          imageUrl={previewImage.url}
          title={previewImage.title}
          onClose={() => setPreviewImage(null)}
        />
      )}

      {/* Alert Modal */}
      <AlertModal state={alertModal} onClose={() => setAlertModal(null)} />
      <ExportProgressOverlay
        state={liveExport}
        onCancel={exportProgress.cancel}
        onDismiss={exportProgress.dismiss}
      />
      </div>
    </div>
  );
}
