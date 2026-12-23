'use client';

import React, { useEffect, useState, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { getSupabaseClient } from '@/app/lib/supabaseClient';
import { deleteStorageFiles } from '@/app/lib/storageHelpers';
import { getPeriodEndDate, equipmentExistsInPeriod } from '@/app/lib/equipmentPeriod';
import { fetchAllRows } from '@/app/lib/pagedFetch';
import { getIndoMonthYear } from '@/app/lib/dateUtils';
import { isRefillSkipped } from '@/app/lib/inspectionRefill';


import InspectionForm from '@/app/components/inspection/InspectionForm';
import InspectionDetailModal, { InspectionRecord } from '@/app/components/inspection/InspectionDetailModal';
import type { ImprovementRecord } from '@/app/components/inspection/ImprovementModal';
import { ConfirmModal, AlertModal, ConfirmState, AlertState } from '@/app/components/ui/CustomModal';
import ProtectedImage from '@/app/components/ui/ProtectedImage';
import {
  AlertTriangleIcon,
  CheckIcon,
  ClockIcon,
  PencilIcon,
  PlusIcon,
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
import { printEquipmentChecklists, printEquipmentTags } from '@/app/lib/equipmentPrint';
import { isExportAbortError } from '@/app/lib/exportProgress';
import { ExportProgressOverlay, useExportProgress } from '@/app/components/ui/ExportProgress';

interface PicPerson {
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
  pic_1?: PicPerson | null;
  pic_2?: PicPerson | null;
}

function getTypeBadgeColor(type: string): string {
  switch (type) {
    case 'Fire Alarm': return 'tone-ember';
    case 'Fire Hydrant': return 'tone-sky';
    case 'Fire Extinguisher': return 'tone-orange';
    case 'Emergency Lamp': return 'tone-amber';
    default: return 'border-line bg-ink-850 text-ink-300';
  }
}

function formatMonthYear(monthYear: string): string {
  const [mm, yyyy] = monthYear.split('/');
  const monthNum = parseInt(mm, 10);
  const year = parseInt(yyyy, 10);
  if (!mm || isNaN(monthNum) || isNaN(year)) return monthYear;
  return `${new Date(Date.UTC(year, monthNum - 1)).toLocaleString('en-US', { month: 'long' })} ${year}`;
}

// PIC cell: profile image icon + name (falls back to initial avatar)
function PicCell({ pic, accent }: { pic?: PicPerson | null; accent: string }) {
  if (!pic?.name) {
    return <span className="text-[11px] italic text-ink-600">—</span>;
  }
  return (
    <div className="flex min-w-0 items-center gap-2" title={pic.name}>
      {pic.image_profile ? (
        <ProtectedImage
          src={pic.image_profile}
          alt=""
          className="h-6 w-6 flex-shrink-0 rounded-full border border-line object-cover"
        />
      ) : (
        <span className={`flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full border border-line bg-ink-850 text-[10px] font-semibold ${accent}`}>
          {pic.name[0].toUpperCase()}
        </span>
      )}
      <span className="truncate text-xs text-ink-200">{pic.name}</span>
    </div>
  );
}

const PAGE_SIZE = 13;

export default function InspectionsPage() {
  const router = useRouter();
  const [inspections, setInspections] = useState<InspectionRecord[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedType, setSelectedType] = useState('All');
  const [selectedStatus, setSelectedStatus] = useState('All');
  const [selectedEntity, setSelectedEntity] = useState('All');
  const [selectedFacility, setSelectedFacility] = useState('All');
  const [selectedMonth, setSelectedMonth] = useState(''); // "MM/YYYY" from inspection data
  const [selectedWeek,  setSelectedWeek]  = useState(''); // "Week N" from inspection data
  const [showFilters, setShowFilters] = useState(false);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingRecord, setEditingRecord] = useState<InspectionRecord | null>(null);
  const [viewingRecord, setViewingRecord] = useState<InspectionRecord | null>(null);
  const [userRole, setUserRole] = useState<string>('inspector');

  const supabase = getSupabaseClient();
  const [reloadTrigger, setReloadTrigger] = useState(0);
  const [masterlist, setMasterlist] = useState<EquipmentMaster[]>([]);
  const [improvementsMap, setImprovementsMap] = useState<Map<string, ImprovementRecord>>(new Map());
  const [activeTab, setActiveTab] = useState<'logs' | 'uninspected'>('logs');
  const [uninspPage, setUninspPage] = useState(1);
  const [userPicId, setUserPicId] = useState<string | null>(null);

  useEffect(() => {
    const checkAuthAndFetch = async () => {
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData.session) {
        router.push('/');
        return;
      }

      // NOTE: fetch ALL pages — inspections exceeds PostgREST's 1000-row default
      // limit; a truncated fetch silently drops the oldest records.
      const [inspData, masterData, impData] = await Promise.all([
        fetchAllRows<InspectionRecord>(
          supabase,
          'inspections',
          `
            *,
            equipment:equipment_id(location, facility, area, entity)
          `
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
        .select('role, entity, facility, pic_id, pic:pic_id(id, name, entity, facility)')
        .eq('id', sessionData.session.user.id)
        .single();

      if (profileData) {
        const userProfile = profileData;
        if (userProfile.role) setUserRole(userProfile.role);
        setUserPicId(userProfile.pic_id ?? userProfile.pic?.id ?? null);
        // Non-admin (PIC / inspector) is auto-scoped to their assigned entity/facility.
        // Admin always sees the full masterlist across all entities/facilities.
        if (userProfile.role !== 'admin') {
          const assignedEntity = userProfile.entity || userProfile.pic?.entity;
          const assignedFacility = userProfile.facility || userProfile.pic?.facility;
          if (assignedEntity) setSelectedEntity(assignedEntity);
          if (assignedFacility) setSelectedFacility(assignedFacility);
        }
      }

      setInspections(inspData);
      setMasterlist(masterData);
      {
        const map = new Map<string, ImprovementRecord>();
        impData.forEach((imp) => map.set(imp.inspection_id, imp));
        setImprovementsMap(map);
      }
      setLoading(false);
    };

    checkAuthAndFetch();
  }, [supabase, router, reloadTrigger]);

  const [confirmModal, setConfirmModal] = useState<ConfirmState | null>(null);
  const [alertModal, setAlertModal] = useState<AlertState | null>(null);
  const [exporting, setExporting] = useState(false);
  const exportProgress = useExportProgress();
  const liveExport = exportProgress.state;
  const [printing, setPrinting] = useState(false);

  const handleDelete = async (id: string, noId: string) => {
    // ★ Only admins may delete inspection logs. Staff/inspector deletes previously
    // caused equipment to reappear as "Not Inspected" (and CAPA as OPEN) on the
    // guest + reports pages for already-inspected periods such as 08/2026 Week 1.
    if (userRole !== 'admin') {
      setAlertModal({ isOpen: true, title: 'Not Allowed', message: 'Only admin can delete inspection logs. Please contact your administrator.', type: 'error' });
      return;
    }
    setConfirmModal({
      isOpen: true,
      title: 'Delete Inspection Log',
      message: `Are you sure you want to delete inspection log for ${noId}?`,
      variant: 'danger',
      onConfirm: async () => {
        const targetItem = inspections.find((item) => item.id === id);
        if (targetItem?.photo_url) {
          await deleteStorageFiles(supabase, 'inspection_photos', [targetItem.photo_url]);
        }

        // Cascade: remove the linked CAPA/improvement as well so no orphan
        // improvement rows remain pointing at a deleted inspection.
        await supabase.from('improvements').delete().eq('inspection_id', id);

        const { error } = await supabase.from('inspections').delete().eq('id', id);
        if (!error) {
          setInspections((prev) => prev.filter((item) => item.id !== id));
          setImprovementsMap((prev) => {
            const next = new Map(prev);
            next.delete(id);
            return next;
          });
        } else {
          setAlertModal({ isOpen: true, title: 'Error', message: `Failed to delete: ${error.message}`, type: 'error' });
        }
      }
    });
  };

  // Period options derived from inspection data
  const monthOptions = useMemo(() => {
    return Array.from(new Set(inspections.map((i) => i.month_year).filter(Boolean))).sort().reverse();
  }, [inspections]);

  const weekOptions = useMemo(() => {
    const base = inspections.filter((i) => i.month_year === selectedMonth);
    return Array.from(new Set(base.map((i) => i.week).filter(Boolean))).sort();
  }, [inspections, selectedMonth]);

  // Entity / Facility options derived from the masterlist (admin full-access filter).
  const uniqueEntities = useMemo(() => {
    return ['All', ...Array.from(new Set(masterlist.map((e) => e.entity).filter(Boolean) as string[])).sort()];
  }, [masterlist]);

  const uniqueFacilities = useMemo(() => {
    const base = masterlist.filter((m) => selectedEntity === 'All' || m.entity === selectedEntity);
    return ['All', ...Array.from(new Set(base.map((m) => m.facility).filter(Boolean) as string[])).sort()];
  }, [masterlist, selectedEntity]);

  // Filtered Inspections
  const filteredInspections = useMemo(() => {
    return inspections.filter((item) => {
      const matchesSearch =
        item.equipment_no_id.toLowerCase().includes(searchQuery.toLowerCase()) ||
        item.inspector_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        item.equipment_type.toLowerCase().includes(searchQuery.toLowerCase());

      const matchesType = selectedType === 'All' || item.equipment_type === selectedType;
      const matchesStatus =
        selectedStatus === 'All' ||
        (selectedStatus === 'PASS' && item.status === 'PASS') ||
        (selectedStatus === 'NEEDS_ATTENTION' && item.status !== 'PASS');

      const entity = item.equipment?.entity || '';
      const facility = item.equipment?.facility || '';
      const matchesEntity = selectedEntity === 'All' || entity === selectedEntity;
      const matchesFacility = selectedFacility === 'All' || facility === selectedFacility;

      const matchesMonth = !selectedMonth || item.month_year === selectedMonth;
      const matchesWeek  = !selectedWeek  || item.week === selectedWeek;

      return matchesSearch && matchesType && matchesStatus && matchesEntity && matchesFacility && matchesMonth && matchesWeek;
    });
  }, [inspections, searchQuery, selectedType, selectedStatus, selectedEntity, selectedFacility, selectedMonth, selectedWeek]);

  // Metrics calculation
  const totalInspections = filteredInspections.length;
  const safeCount = filteredInspections.filter((i) => i.status === 'PASS').length;
  const unsafeRows = filteredInspections.filter((i) => i.status !== 'PASS');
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
  const healthScore = totalInspections > 0
    ? Math.round(((safeCount + resolvedCount + inProgressCount) / totalInspections) * 100)
    : 100;

  // Coverage vs masterlist (same scope as reports page: type/entity/facility + selected
  // month/week). "Inspected" only counts equipment inspected during the selected week, so
  // the "Not Inspected" KPI is accurate per week. Equipment added to the masterlist AFTER the
  // selected period is excluded via equipmentExistsInPeriod, so new equipment never inflates
  // the "uninspected" count of past periods. Previous inspections/reports are never mutated.
  const periodEndDate = useMemo(
    () => getPeriodEndDate(selectedMonth, selectedWeek, weekOptions),
    [selectedMonth, selectedWeek, weekOptions]
  );
  // Equipment assigned to the logged-in user as PIC 1 or PIC 2 (admin sees all).
  const isAdmin = userRole === 'admin';
  const userAssignedEquipmentIds = useMemo(() => {
    if (isAdmin || !userPicId) return null;
    return new Set(
      masterlist
        .filter((e) => e.pic_1?.id === userPicId || e.pic_2?.id === userPicId)
        .map((e) => e.id)
    );
  }, [masterlist, userPicId, isAdmin]);

  const filteredMasterlist = useMemo(() => {
    return masterlist.filter((e) => {
      const matchType = selectedType === 'All' || e.type === selectedType;
      const matchEntity = selectedEntity === 'All' || e.entity === selectedEntity;
      const matchFacility = selectedFacility === 'All' || e.facility === selectedFacility;
      const matchPic = !userAssignedEquipmentIds || userAssignedEquipmentIds.has(e.id);
      return matchType && matchEntity && matchFacility && matchPic && equipmentExistsInPeriod(e, periodEndDate);
    });
  }, [masterlist, selectedType, selectedEntity, selectedFacility, periodEndDate, userAssignedEquipmentIds]);

  const scopeInspections = useMemo(() => {
    return inspections.filter((item) => {
      const matchType = selectedType === 'All' || item.equipment_type === selectedType;
      const entity = item.equipment?.entity ?? '';
      const facility = item.equipment?.facility ?? '';
      const matchEntity = selectedEntity === 'All' || entity === selectedEntity;
      const matchFacility = selectedFacility === 'All' || facility === selectedFacility;
      const matchMonth = !selectedMonth || item.month_year === selectedMonth;
      const matchWeek  = !selectedWeek  || item.week === selectedWeek;
      return matchType && matchEntity && matchFacility && matchMonth && matchWeek;
    });
  }, [inspections, selectedType, selectedEntity, selectedFacility, selectedMonth, selectedWeek]);

  const inspectedEquipmentIds = useMemo(
    () => new Set(scopeInspections.map((i) => i.equipment_id)),
    [scopeInspections]
  );
  const totalMasterlistCount = filteredMasterlist.length;
  const inspectedCount = useMemo(
    () => filteredMasterlist.filter((e) => inspectedEquipmentIds.has(e.id)).length,
    [filteredMasterlist, inspectedEquipmentIds]
  );
  const notInspectedCount = Math.max(0, totalMasterlistCount - inspectedCount);

  // ★ Uninspected equipment list from the masterlist (with related PIC auto-integrated)
  const uninspectedRows = useMemo(() => {
    return filteredMasterlist
      .filter((e) => !inspectedEquipmentIds.has(e.id))
      .sort((a, b) => a.no_id.localeCompare(b.no_id));
  }, [filteredMasterlist, inspectedEquipmentIds]);

  const uninspSlice = useMemo(
    () => uninspectedRows.slice((uninspPage - 1) * PAGE_SIZE, uninspPage * PAGE_SIZE),
    [uninspectedRows, uninspPage]
  );

  // Data is only shown once the user picks a period filter (month/week).
  const hasPeriodFilter = selectedMonth !== '' || selectedWeek !== '';

  // Reset week when month changes
  const [prevMonth, setPrevMonth] = useState(selectedMonth);
  if (prevMonth !== selectedMonth) {
    setPrevMonth(selectedMonth);
    setSelectedWeek('');
  }

  const setThisMonth = () => {
    setSelectedMonth(getIndoMonthYear());
    setSelectedWeek('');
  };
  const clearPeriod = () => {
    setSelectedMonth('');
    setSelectedWeek('');
  };

  // Reset uninspected pagination when filters change
  const filterSignature = [searchQuery, selectedType, selectedEntity, selectedFacility, selectedMonth, selectedWeek].join('|');
  const [prevFilterSignature, setPrevFilterSignature] = useState(filterSignature);
  if (prevFilterSignature !== filterSignature) {
    setPrevFilterSignature(filterSignature);
    setUninspPage(1);
  }

  // ── Tools: Excel export + print checklists / ID tags ──
  const equipmentById = useMemo(
    () => new Map(masterlist.map((e) => [e.id, e])),
    [masterlist]
  );

  const exportRows = useMemo(() => filteredInspections.map((item) => {
    const eq = equipmentById.get(item.equipment_id);
    const imp = improvementsMap.get(item.id);
    const isPass = item.status === 'PASS';
    return {
      no_id: item.equipment_no_id,
      type: item.equipment_type,
      entity: item.equipment?.entity ?? eq?.entity ?? '',
      facility: item.equipment?.facility ?? eq?.facility ?? '',
      area: eq?.area ?? item.equipment?.area ?? '',
      location: eq?.location ?? item.equipment?.location ?? '',
      inspection_date: item.inspection_date,
      week: item.week,
      month_year: item.month_year,
      inspector_name: item.inspector_name,
      result: isPass ? (isRefillSkipped(item) ? 'PASS · REFILL' : 'PASS') : 'NEEDS ATTENTION',
      capa_status: imp?.status ?? '',
      remarks: item.remarks ?? '',
      action_taken: imp?.action_taken ?? item.action_taken ?? '',
      photo_urls: (item.photo_url || '').split(',').map((p) => p.trim()).filter(Boolean),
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

  const periodLabel = selectedMonth
    ? `${formatMonthYear(selectedMonth)}${selectedWeek ? ` · ${selectedWeek}` : ' · All Weeks'}`
    : 'All Months';

  const filterLabels = useMemo(() => {
    const list: { label: string; value: string }[] = [];
    if (searchQuery.trim()) list.push({ label: 'Search', value: searchQuery.trim() });
    list.push({ label: 'Entity', value: selectedEntity === 'All' ? 'All Entities' : selectedEntity });
    list.push({ label: 'Facility', value: selectedFacility === 'All' ? 'All Facilities' : selectedFacility });
    list.push({ label: 'Type', value: selectedType === 'All' ? 'All Types' : selectedType });
    if (selectedStatus !== 'All') list.push({ label: 'Status', value: selectedStatus === 'PASS' ? 'PASS' : 'Needs Attention' });
    list.push({ label: 'Period', value: periodLabel });
    return list;
  }, [searchQuery, selectedEntity, selectedFacility, selectedType, selectedStatus, periodLabel]);

  const handleExport = async () => {
    if (exporting) return;
    if (filteredInspections.length === 0 && uninspectedRows.length === 0) return;
    setExporting(true);
    const session = exportProgress.start('Inspection logs');
    try {
      const { exportInspectionLogs } = await import('@/app/lib/opsExcel');
      await exportInspectionLogs({
        rows: exportRows,
        uninspected: uninspectedExportRows,
        filters: filterLabels,
        totalRecords: inspections.length,
        totalMasterlist: filteredMasterlist.length,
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

  const handlePrintResults = async () => {
    if (printing || filteredInspections.length === 0) return;
    setPrinting(true);
    try {
      const { printInspectionRecords } = await import('@/app/lib/inspectionPrinting');
      await printInspectionRecords(supabase, inspections, filteredInspections, equipmentById);
    } catch (err) {
      setAlertModal({
        isOpen: true,
        title: 'Print Error',
        message: err instanceof Error ? err.message : 'Failed to load inspection result templates.',
        type: 'error',
      });
    } finally {
      setPrinting(false);
    }
  };

  const handlePrintUninspectedChecklists = async () => {
    if (printing || uninspectedRows.length === 0) return;
    setPrinting(true);
    try {
      await printEquipmentChecklists(uninspectedRows);
    } catch (err) {
      setAlertModal({
        isOpen: true,
        title: 'Print Error',
        message: err instanceof Error ? err.message : 'Failed to load checklist templates.',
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

  const toolsMenuSections: ToolsMenuSection[] = [
    {
      title: 'Data',
      items: [
        {
          icon: 'export',
          label: exporting ? 'Exporting…' : `Export Excel${hasPeriodFilter ? ' (filtered)' : ''}`,
          hint: 'Download inspection logs, uninspected equipment and a summary sheet',
          disabled: exporting || !hasPeriodFilter || (filteredInspections.length === 0 && uninspectedRows.length === 0),
          onClick: () => { void handleExport(); },
        },
      ],
    },
    {
      title: 'Print',
      items: [
        {
          icon: 'checklist',
          label: 'Inspection results',
          hint: 'Print filled checklists for the filtered inspection results',
          disabled: printing || !hasPeriodFilter || filteredInspections.length === 0,
          onClick: () => { void handlePrintResults(); },
        },
        {
          icon: 'checklist',
          label: 'Blank checklists (uninspected)',
          hint: 'Print blank inspection checklists for uninspected equipment',
          disabled: printing || !hasPeriodFilter || uninspectedRows.length === 0,
          onClick: () => { void handlePrintUninspectedChecklists(); },
        },
        {
          icon: 'tag',
          label: 'Uninspected ID tags',
          hint: 'Print ID tags for uninspected equipment',
          disabled: printing || !hasPeriodFilter || uninspectedRows.length === 0,
          onClick: () => { void handlePrintUninspectedTags(); },
        },
      ],
    },
  ];

  const inspectionTabs: { key: 'logs' | 'uninspected'; label: string; shortLabel: string; count: number; tone: 'ember' | 'amber' }[] = [
    { key: 'logs', label: 'Inspection Logs', shortLabel: 'Logs', count: totalInspections, tone: 'ember' },
    { key: 'uninspected', label: 'Uninspected Equipment', shortLabel: 'Uninspected', count: notInspectedCount, tone: 'amber' },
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
                  <h1 className="text-xl font-semibold tracking-tight text-ink-100 sm:text-2xl">Equipment Inspection Logs</h1>
                  <p className="mt-0.5 text-xs leading-relaxed text-ink-500">
                    Record inspections, track corrective actions, and review pending equipment by period.
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <ToolsMenu id="inspections-tools-menu" sections={toolsMenuSections} />
                <button
                  type="button"
                  onClick={() => setShowCreateModal(true)}
                  className="btn btn-primary min-h-[40px] gap-1.5 px-4 py-2 text-xs"
                >
                  <PlusIcon size={14} /> New Inspection
                </button>
              </div>
            </div>
          </header>

          {/* ── Filters ── */}
          <section className="panel min-w-0 overflow-hidden" aria-label="Inspection filters">
            <div className="space-y-3 p-4 sm:p-5">
              <div className={`grid grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] gap-x-2.5 gap-y-3 md:grid-cols-4 ${isAdmin ? '2xl:grid-cols-8' : 'xl:grid-cols-6'}`}>
                <div className="order-1 col-span-2 min-w-0">
                  <label htmlFor="inspections-search" className="field-label">Search</label>
                  <div className="relative">
                    <SearchIcon size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-500" />
                    <input
                      id="inspections-search"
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
                  id="inspections-filter-month"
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
                  controls="inspections-mobile-filters"
                  activeCount={
                    (isAdmin && selectedEntity !== 'All' ? 1 : 0) +
                    (isAdmin && selectedFacility !== 'All' ? 1 : 0) +
                    (selectedType !== 'All' ? 1 : 0) +
                    (selectedStatus !== 'All' ? 1 : 0) +
                    (selectedWeek ? 1 : 0)
                  }
                  className="order-3 self-end"
                />

                <div
                  id="inspections-mobile-filters"
                  className={`order-4 col-span-2 grid-cols-2 gap-x-2.5 gap-y-3 md:contents ${showFilters ? 'grid' : 'hidden'}`}
                >
                  {isAdmin && (
                    <>
                      <FilterSelect
                        id="inspections-filter-entity"
                        label="Entity"
                        value={selectedEntity}
                        onChange={(v) => { setSelectedEntity(v); if (v !== selectedEntity) setSelectedFacility('All'); }}
                        className="md:order-2"
                      >
                        {uniqueEntities.map((e) => (
                          <option key={e} value={e}>{e === 'All' ? 'All Entities' : e}</option>
                        ))}
                      </FilterSelect>
                      <FilterSelect
                        id="inspections-filter-facility"
                        label="Facility"
                        value={selectedFacility}
                        onChange={setSelectedFacility}
                        className="md:order-3"
                      >
                        {uniqueFacilities.map((f) => (
                          <option key={f} value={f}>{f === 'All' ? 'All Facilities' : f}</option>
                        ))}
                      </FilterSelect>
                    </>
                  )}

                  <FilterSelect
                    id="inspections-filter-type"
                    label="Equipment Type"
                    value={selectedType}
                    onChange={setSelectedType}
                    className="md:order-4"
                  >
                    <option value="All">All Types</option>
                    <option value="Fire Extinguisher">Fire Extinguisher</option>
                    <option value="Fire Alarm">Fire Alarm</option>
                    <option value="Fire Hydrant">Fire Hydrant</option>
                    <option value="Emergency Lamp">Emergency Lamp</option>
                  </FilterSelect>

                  <FilterSelect
                    id="inspections-filter-status"
                    label="Status"
                    value={selectedStatus}
                    onChange={setSelectedStatus}
                    className="md:order-5"
                  >
                    <option value="All">All Statuses</option>
                    <option value="PASS">Pass Only</option>
                    <option value="NEEDS_ATTENTION">Needs Attention</option>
                  </FilterSelect>

                  <FilterSelect
                    id="inspections-filter-week"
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
                {hasPeriodFilter && (
                  <button type="button" onClick={clearPeriod} className="btn btn-ghost min-h-[34px] gap-1.5 px-3 py-1.5 text-xs">
                    <XIcon size={12} /> Clear
                  </button>
                )}
                <span className="ml-auto text-[11px] tabular-nums text-ink-500" aria-live="polite">
                  {periodLabel}
                </span>
              </div>
            </div>
          </section>

          {!hasPeriodFilter ? (
            /* ── Period gate: one prompt covers metrics, tabs and logs ── */
            <section className="panel min-w-0 overflow-hidden" aria-label="Select a period">
              <FilterRequired scope="inspection metrics, coverage, and logs" />
            </section>
          ) : (
            <>
              {/* ── Metric ledger ── */}
              <MetricLedger label="Inspection summary">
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

              {/* ── Tabbed logs ── */}
                            <section className="panel min-w-0 overflow-hidden" aria-label="Inspection logs">
                {/* Tab bar */}
                <div className="flex overflow-x-auto border-b border-line scrollbar-none" role="group" aria-label="Inspection view">
                  {inspectionTabs.map((tab) => {
                    const active = activeTab === tab.key;
                    return (
                      <button
                        key={tab.key}
                        type="button"
                        onClick={() => setActiveTab(tab.key)}
                        aria-pressed={active}
                        className={`-mb-px inline-flex min-h-[46px] flex-1 shrink-0 items-center justify-center gap-1 whitespace-nowrap border-b-2 px-2 py-3 text-xs font-medium transition-colors sm:flex-none sm:gap-2 sm:px-4 ${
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
                  {activeTab === 'logs' ? (
                    <div className="overflow-x-auto">
                      <table className="mobile-cards w-full min-w-[980px] text-left">
                        <thead>
                          <tr className="border-b border-line bg-ink-950/40">
                            <th className="th">Equipment ID</th>
                            <th className="th">Type</th>
                            <th className="th">Entity / Facility</th>
                            <th className="th">Date / Period</th>
                            <th className="th">Inspector</th>
                            <th className="th">Status</th>
                            <th className="th text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                          {loading ? (
                            <tr>
                              <td colSpan={7} className="px-4 py-14 text-center">
                                <div className="mb-2 inline-block h-6 w-6 animate-spin rounded-full border-2 border-ink-700 border-t-ember-500" />
                                <p className="text-xs text-ink-500">Loading inspection logs…</p>
                              </td>
                            </tr>
                          ) : filteredInspections.length === 0 ? (
                            <tr>
                              <td colSpan={7} className="px-4 py-14 text-center">
                                <p className="text-sm text-ink-400">No inspection records match your filters.</p>
                              </td>
                            </tr>
                          ) : (
                            filteredInspections.map((item) => {
                              const entity = item.equipment?.entity || '';
                              const facility = item.equipment?.facility || '';
                              const isPass = item.status === 'PASS';
                              const improvement = improvementsMap.get(item.id);
                              const capaStatus = improvement?.status || 'OPEN';
                              const capaLabel = capaStatus === 'RESOLVED' ? 'Resolved' : capaStatus === 'IN_PROGRESS' ? 'In progress' : 'Open';
                              return (
                                <tr key={item.id} className="transition-colors hover:bg-ink-950/40">
                                  <td data-label="Equipment ID" className="td font-semibold text-ink-100">{item.equipment_no_id}</td>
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
                                  <td data-label="Status" className="td">
                                    {!isPass && improvement ? (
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
                                    ) : (
                                      <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                                        isPass ? 'tone-emerald' : 'tone-rose'
                                      }`}>
                                        {isPass ? <CheckIcon size={11} /> : <AlertTriangleIcon size={11} />}
                                        {isPass ? (isRefillSkipped(item) ? 'PASS · Refill' : 'PASS') : 'Needs attention'}
                                      </span>
                                    )}
                                  </td>
                                  <td data-label="Actions" className="td text-right">
                                    <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
                                      {userRole === 'admin' && (
                                        <button
                                          type="button"
                                          onClick={() => setEditingRecord(item)}
                                          className="btn btn-ghost min-h-[30px] gap-1.5 px-2.5 py-1 text-[11px] text-ink-300"
                                          title="Edit this inspection log (Admin only)"
                                        >
                                          <PencilIcon size={12} /> Edit
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => setViewingRecord(item)}
                                        className="btn btn-ghost min-h-[30px] px-3 py-1 text-[11px] text-ink-200"
                                      >
                                        View Detail
                                      </button>
                                      {userRole === 'admin' && (
                                        <button
                                          type="button"
                                          onClick={() => handleDelete(item.id, item.equipment_no_id)}
                                          className="btn btn-danger-soft min-h-[30px] px-2.5 py-1 text-[11px]"
                                          title="Delete inspection (Admin only)"
                                        >
                                          Delete
                                        </button>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <>
                      {!isAdmin && userPicId && (
                        <div className="flex items-start gap-2.5 border-b border-line bg-ink-850/60 px-4 py-3 text-[11px] leading-relaxed text-ink-400 sm:px-5">
                          <AlertTriangleIcon size={14} className="mt-0.5 shrink-0 staff-tone-amber" />
                          <p>
                            Showing only equipment assigned to you as{' '}
                            <span className="font-medium text-ink-200">PIC 1 / PIC 2</span>. These are the items left uninspected for you in this period.
                          </p>
                        </div>
                      )}
                      <div className="overflow-x-auto">
                        <table className="mobile-cards w-full min-w-[960px] text-left">
                          <thead>
                            <tr className="border-b border-line bg-ink-950/40">
                              <th className="th">Equipment ID</th>
                              <th className="th">Type</th>
                              <th className="th">Entity / Facility</th>
                              <th className="th">Area / Location</th>
                              <th className="th">PIC 1</th>
                              <th className="th">PIC 2</th>
                              <th className="th text-right">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-line">
                            {loading ? (
                              <tr>
                                <td colSpan={7} className="px-4 py-14 text-center">
                                  <div className="mb-2 inline-block h-6 w-6 animate-spin rounded-full border-2 border-ink-700 border-t-ember-500" />
                                  <p className="text-xs text-ink-500">Loading equipment…</p>
                                </td>
                              </tr>
                            ) : uninspSlice.length === 0 ? (
                              <tr>
                                <td colSpan={7} className="px-4 py-14 text-center">
                                  <p className="mx-auto max-w-md text-sm text-ink-400">
                                    {notInspectedCount === 0
                                      ? 'All equipment in the masterlist has been inspected. No pending items.'
                                      : 'No uninspected equipment match your filters.'}
                                  </p>
                                </td>
                              </tr>
                            ) : (
                              uninspSlice.map((equip) => (
                                <tr key={equip.id} className="transition-colors hover:bg-ink-950/40">
                                  <td data-label="Equipment ID" className="td font-semibold staff-tone-amber">
                                    <span className="block truncate">{equip.no_id}</span>
                                  </td>
                                  <td data-label="Type" className="td">
                                    <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${getTypeBadgeColor(equip.type)}`}>
                                      {equip.type}
                                    </span>
                                  </td>
                                  <td data-label="Entity / Facility" className="td text-xs">
                                    {equip.entity && <div className="truncate font-medium text-ink-200">{equip.entity}</div>}
                                    {equip.facility && <div className="truncate text-[11px] text-ink-500">{equip.facility}</div>}
                                    {!equip.entity && !equip.facility && <span className="italic text-ink-600">—</span>}
                                  </td>
                                  <td data-label="Area / Location" className="td text-xs text-ink-300">
                                    <span className="block truncate">
                                      {[equip.area, equip.location].filter(Boolean).join(' · ') || (equip.area || '—')}
                                    </span>
                                  </td>
                                  <td data-label="PIC 1" className="td">
                                    <PicCell pic={equip.pic_1} accent="staff-tone-amber" />
                                  </td>
                                  <td data-label="PIC 2" className="td">
                                    <PicCell pic={equip.pic_2} accent="staff-tone-amber" />
                                  </td>
                                  <td data-label="Status" className="td text-right">
                                    <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border px-2 py-0.5 text-[11px] font-medium tone-amber">
                                      <AlertTriangleIcon size={11} />
                                      Not inspected
                                    </span>
                                  </td>
                                </tr>
                              ))
                            )}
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
              </section>
            </>
          )}
        </div>
      </div>

      {/* Modal for Creating or Editing Inspection */}
      {(showCreateModal || editingRecord) && (
        <div className="fixed inset-0 z-50 overflow-y-auto p-4 md:p-6 bg-ink-950/80 backdrop-blur-md flex justify-center items-start animate-rise">
          <div className="relative w-full max-w-4xl bg-ink-900 border border-line rounded-2xl shadow-2xl shadow-black/40 p-6 my-auto sm:my-8">
            <div className="flex items-center justify-between border-b border-line pb-4 mb-6">
              <h2 className="text-lg font-semibold text-ink-100">
                {editingRecord ? 'Edit Inspection Log (Admin Mode)' : 'Perform Live Equipment Inspection'}
              </h2>
              <button
                onClick={() => {
                  setShowCreateModal(false);
                  setEditingRecord(null);
                }}
                aria-label="Close"
                className="icon-btn"
              >
                <XIcon size={16} />
              </button>
            </div>

            <InspectionForm
              editRecord={editingRecord}
              onSuccess={() => {
                setShowCreateModal(false);
                setEditingRecord(null);
                setLoading(true);
                setReloadTrigger((t) => t + 1);
              }}
              onCancel={() => {
                setShowCreateModal(false);
                setEditingRecord(null);
              }}
            />
          </div>
        </div>
      )}

      {/* Modal for Viewing Inspection Detail */}
      <InspectionDetailModal
        inspection={viewingRecord}
        onClose={() => setViewingRecord(null)}
        onEdit={(item) => setEditingRecord(item)}
      />

      <ConfirmModal state={confirmModal} onClose={() => setConfirmModal(null)} />
      <AlertModal state={alertModal} onClose={() => setAlertModal(null)} />
      <ExportProgressOverlay
        state={liveExport}
        onCancel={exportProgress.cancel}
        onDismiss={exportProgress.dismiss}
      />
    </>
  );
}
