'use client';

import { useEffect, useState, useRef } from 'react';
import { getSupabaseClient } from '@/app/lib/supabaseClient';
import { deleteStorageFiles } from '@/app/lib/storageHelpers';
import { convertFileToWebp } from '@/app/lib/imageConversion';
import { AlertTriangleIcon, ChevronLeftIcon, ChevronRightIcon, XIcon } from '@/app/components/ui/icons';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import * as XLSX from 'xlsx';
import { printMasterlist } from '@/app/lib/printMasterlist';
import { printEquipmentChecklists, printEquipmentTags } from '@/app/lib/equipmentPrint';
import { ToolsMenu, type ToolsMenuSection } from '@/app/components/dashboard/ToolsMenu';
import { FilterToggle } from '@/app/components/dashboard/Ledger';
import { ConfirmModal, AlertModal, ConfirmState, AlertState } from '@/app/components/ui/CustomModal';
import ImageModal from '@/app/components/ui/ImageModal';
import ProtectedImage from '@/app/components/ui/ProtectedImage';
import { isExportAbortError } from '@/app/lib/exportProgress';
import { ExportProgressOverlay, useExportProgress } from '@/app/components/ui/ExportProgress';

/* ---------- Icons (line style, inherit color) ---------- */
type IconProps = { size?: number; className?: string };
const Icon = ({ children, size = 16, className }: IconProps & { children: React.ReactNode }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    {children}
  </svg>
);
const PlusIcon = ({ size, className }: IconProps = {}) => <Icon size={size} className={className}><path d="M12 5v14M5 12h14" /></Icon>;
const UsersIcon = ({ size, className }: IconProps = {}) => <Icon size={size} className={className}><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13A4 4 0 0 1 16 11" /></Icon>;
const PrintIcon = ({ size, className }: IconProps = {}) => <Icon size={size} className={className}><path d="M6 9V2h12v7" /><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" /><rect x="6" y="14" width="12" height="8" rx="1" /></Icon>;
const SearchIcon = ({ size = 16, className }: IconProps = {}) => <Icon size={size} className={className}><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></Icon>;
const CameraIcon = ({ size = 20, className }: IconProps = {}) => <Icon size={size} className={className}><path d="M14.5 4h-5L8 6H4a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-4l-1.5-2Z" /><circle cx="12" cy="13" r="3.5" /></Icon>;
const TrashIcon = ({ size, className }: IconProps = {}) => <Icon size={size} className={className}><path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /></Icon>;
const EditIcon = ({ size, className }: IconProps = {}) => <Icon size={size} className={className}><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" /></Icon>;
const ChevronDown = ({ size = 14, className }: IconProps = {}) => <Icon size={size} className={className}><path d="m6 9 6 6 6-6" /></Icon>;
const GridIcon = ({ size, className }: IconProps = {}) => <Icon size={size} className={className}><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></Icon>;
const ListIcon = ({ size, className }: IconProps = {}) => <Icon size={size} className={className}><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" /></Icon>;
const TagIcon = ({ size, className }: IconProps = {}) => <Icon size={size} className={className}><path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8Z" /><circle cx="7.5" cy="7.5" r="1.5" /></Icon>;

/* ---------- Shared presentational helpers (theme-aware via .staff-dashboard CSS) ---------- */
const TYPE_TEXT_CLASS: Record<string, string> = {
    'Fire Extinguisher': 'staff-type-orange',
    'Fire Alarm': 'staff-type-rose',
    'Fire Hydrant': 'staff-type-sky',
    'Emergency Lamp': 'staff-type-emerald',
};

type ExpiryTone = 'rose' | 'amber';

function PicAvatar({ pic, className = 'h-5 w-5 text-[10px]' }: { pic?: Pic | null; className?: string }) {
    if (pic?.image_profile) {
        return (
            <ProtectedImage
                src={pic.image_profile}
                alt=""
                className={`shrink-0 rounded-full border border-line object-cover ${className}`}
            />
        );
    }
    if (pic?.name) {
        return (
            <span className={`flex shrink-0 items-center justify-center rounded-full border border-line bg-ink-800 font-semibold text-ink-300 ${className}`} aria-hidden="true">
                {pic.name.trim().charAt(0).toUpperCase() || '?'}
            </span>
        );
    }
    return (
        <span className={`flex shrink-0 items-center justify-center rounded-full border border-dashed border-line bg-ink-850 font-medium text-ink-500 ${className}`} aria-hidden="true">
            ?
        </span>
    );
}

function StatusText({ tone, children, className = '' }: { tone: ExpiryTone; children: React.ReactNode; className?: string }) {
    return (
        <span className={`inline-flex items-center gap-1.5 whitespace-nowrap text-[11px] font-medium leading-none ${tone === 'rose' ? 'staff-tone-rose' : 'staff-tone-amber'} ${className}`}>
            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${tone === 'rose' ? 'bg-rose-500' : 'bg-amber-500'}`} aria-hidden="true" />
            {children}
        </span>
    );
}

function MetricCell({ label, value, sub, tone = 'neutral' }: { label: string; value: React.ReactNode; sub?: string; tone?: 'neutral' | 'rose' | 'amber' | 'emerald' }) {
    const valueTone = tone === 'neutral' ? 'text-ink-100' : tone === 'rose' ? 'staff-tone-rose' : tone === 'amber' ? 'staff-tone-amber' : 'staff-tone-emerald';
    return (
        <div className="min-w-0 bg-ink-900 px-4 py-3.5 sm:px-5 sm:py-4">
            <p className="text-[11px] font-medium leading-tight text-ink-500">{label}</p>
            <p className={`mt-2 text-2xl font-semibold leading-none tracking-tight tabular-nums ${valueTone}`}>{value}</p>
            {sub && <p className="mt-1.5 text-[11px] leading-snug text-ink-500 break-words">{sub}</p>}
        </div>
    );
}

function FilterTag({ label, value, onRemove }: { label: string; value: string; onRemove: () => void }) {
    return (
        <span className="inline-flex min-h-[40px] max-w-full items-center gap-1 rounded-md border border-line bg-ink-850 py-0.5 pl-2 pr-0.5 text-[11px] leading-none sm:min-h-0">
            <span className="shrink-0 text-ink-500">{label}</span>
            <span className="min-w-0 max-w-[180px] truncate font-medium text-ink-200" title={value}>{value}</span>
            <button
                type="button"
                onClick={onRemove}
                aria-label={`Remove ${label.toLowerCase()} filter: ${value}`}
                title={`Remove ${label.toLowerCase()} filter`}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded text-ink-500 transition-colors hover:bg-ink-800 hover:text-ink-100 sm:h-6 sm:w-6"
            >
                <XIcon size={11} />
            </button>
        </span>
    );
}

const initialFormData = {
    no_id: '',
    type: 'Fire Alarm',
    entity: '',
    facility: '',
    area: '',
    location: '',
    zone: '',
    placement: '',
    extinguisher_type: '',
    weight_kg: '',
    start_date: '',
    expire_date: '',
    pic_1_id: '',
    pic_2_id: '',
    pic_1_photo: '',
    pic_2_photo: '',
};

type ViewMode = 'grid' | 'list';

type Pic = {
    id: string;
    name: string;
    phone?: string | null;
    image_profile?: string | null;
    image_contact?: string | null;
};

type Equipment = {
    id: string;
    no_id: string | null;
    type: string;
    entity?: string | null;
    facility?: string | null;
    area?: string | null;
    location?: string | null;
    zone?: string | null;
    placement?: string | null;
    extinguisher_type?: string | null;
    weight_kg?: string | null;
    start_date?: string | null;
    expire_date?: string | null;
    pic_1_id?: string | null;
    pic_2_id?: string | null;
    pic_1_photo?: string | null;
    pic_2_photo?: string | null;
    pic_1?: Pic | null;
    pic_2?: Pic | null;
};

// Used in the table view for the inline PIC <select> styling.
function buildEquipmentPhotoPath(id: string, slot: 'pic_1_photo' | 'pic_2_photo', ext: string): string {
    return `${id}/${slot}_${Date.now()}.${ext}`; // timestamp avoids stale CDN caching
}

// Distinct, non-empty, alphabetically sorted values for Excel dropdown lists.
function uniqueValues(values: Array<string | null | undefined>): string[] {
    return Array.from(new Set(values.map(value => (value || '').trim()).filter((value): value is string => value.length > 0)))
        .sort((a, b) => a.localeCompare(b));
}

export default function AdminDashboard() {
    const [equipment, setEquipment] = useState<Equipment[]>([]);
    const [pics, setPics] = useState<Pic[]>([]);
    const [loading, setLoading] = useState(true);
    const [reloadTrigger, setReloadTrigger] = useState(0);
    const [viewMode, setViewMode] = useState<ViewMode>('grid');

    // Modal States
    const [confirmModal, setConfirmModal] = useState<ConfirmState | null>(null);
    const [alertModal, setAlertModal] = useState<AlertState | null>(null);
    const [previewImage, setPreviewImage] = useState<{ url: string; title: string } | null>(null);

    // Filter state
    const [searchQuery, setSearchQuery] = useState('');
    const [filterEntity, setFilterEntity] = useState('');
    const [filterFacility, setFilterFacility] = useState('');
    const [filterType, setFilterType] = useState('');
    const [filterArea, setFilterArea] = useState('');
    const [showMobileFilters, setShowMobileFilters] = useState(false);
    const [currentPage, setCurrentPage] = useState(1);
    const [prevFilterSignature, setPrevFilterSignature] = useState(
        [searchQuery, filterEntity, filterFacility, filterType, filterArea].join('|')
    );
    const itemsPerPage = 10;

    // UI State for Side/Bottom Sheet
    const [isSheetOpen, setIsSheetOpen] = useState(false);
    const [editingItem, setEditingItem] = useState<Equipment | null>(null);
    const [formData, setFormData] = useState(initialFormData);
    const [isSaving, setIsSaving] = useState(false);
    const [isImporting, setIsImporting] = useState(false);
    const [exporting, setExporting] = useState(false);
    const exportProgress = useExportProgress();
    const liveExport = exportProgress.state;
    const [userRole, setUserRole] = useState<string>('inspector');

    // Photo upload state
    const [uploadingPhoto, setUploadingPhoto] = useState<{ id: string; slot: 'pic_1_photo' | 'pic_2_photo' } | null>(null);

    // Bulk selection state
    const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
    const [bulkPic1, setBulkPic1] = useState('');
    const [bulkPic2, setBulkPic2] = useState('');

    const fileInputRef = useRef<HTMLInputElement>(null);
    const inlinePhotoInputRef = useRef<HTMLInputElement>(null);
    const pendingUploadRef = useRef<{ id: string; slot: 'pic_1_photo' | 'pic_2_photo' } | null>(null);
    const searchInputRef = useRef<HTMLInputElement>(null);

    const supabase = getSupabaseClient();
    const router = useRouter();

    useEffect(() => {
        let cancelled = false;
        const load = async () => {
            const { data: { session } } = await supabase.auth.getSession();
            if (!session) {
                router.push('/');
                return;
            }

            setLoading(true);
            const { data, error } = await supabase
                .from('equipment')
                .select('*, pic_1:pic_1_id(id, name, phone, image_profile, image_contact), pic_2:pic_2_id(id, name, phone, image_profile, image_contact)')
                .order('no_id', { ascending: true });
            if (!cancelled && !error && data) setEquipment(data);

            const { data: picsData } = await supabase.from('pic').select('id, name, phone, image_profile, image_contact');
            if (!cancelled && picsData) setPics(picsData);

            const { data: { session: currentSession } } = await supabase.auth.getSession();
            if (!cancelled && currentSession?.user) {
                const { data: profile } = await supabase
                    .from('profiles')
                    .select('role, entity, facility, pic:pic_id(entity, facility)')
                    .eq('id', currentSession.user.id)
                    .single();

                if (profile) {
                    if ((profile as { role?: string }).role) setUserRole((profile as { role: string }).role);
                    const assignedEntity = profile.entity || (profile.pic as { entity?: string | null })?.entity;
                    const assignedFacility = profile.facility || (profile.pic as { facility?: string | null })?.facility;
                    if (assignedEntity) setFilterEntity(assignedEntity);
                    if (assignedFacility) setFilterFacility(assignedFacility);
                }
            }

            if (!cancelled) setLoading(false);
        };
        load();
        return () => { cancelled = true; };
    }, [supabase, router, reloadTrigger]);

    // --- Derived filter options ---
    const uniqueEntities = Array.from(new Set(equipment.map(e => e.entity).filter(Boolean))).sort();
    const uniqueFacilities = Array.from(new Set(equipment.map(e => e.facility).filter(Boolean))).sort();
    const uniqueTypes = Array.from(new Set(equipment.map(e => e.type).filter(Boolean))).sort();
    const uniqueAreas = Array.from(new Set(equipment.map(e => e.area).filter(Boolean))).sort();

    // --- Fire Extinguisher Expiry Monitoring ---
    const today = new Date(); today.setHours(0,0,0,0);
    const in30Days = new Date(today); in30Days.setDate(today.getDate() + 30);
    const expiringExtinguishers = equipment.filter(item => {
        if (item.type !== 'Fire Extinguisher' || !item.expire_date) return false;
        const exp = new Date(item.expire_date); exp.setHours(0,0,0,0);
        return exp <= in30Days;
    }).map(item => {
        const exp = new Date(item.expire_date!); exp.setHours(0,0,0,0);
        const daysLeft = Math.round((exp.getTime() - today.getTime()) / 86400000);
        return { ...item, daysLeft, expired: daysLeft < 0 };
    }).sort((a,b) => a.daysLeft - b.daysLeft);

    const getExpiryStatus = (item: Equipment): { label: string; tone: ExpiryTone } | null => {
        if (item.type !== 'Fire Extinguisher' || !item.expire_date) return null;
        const exp = new Date(item.expire_date); exp.setHours(0,0,0,0);
        const days = Math.round((exp.getTime() - today.getTime()) / 86400000);
        if (days < 0) return { label: `Expired ${Math.abs(days)}d ago`, tone: 'rose' };
        if (days === 0) return { label: 'Expires today', tone: 'rose' };
        if (days <= 7)  return { label: `Expires in ${days}d`, tone: 'rose' };
        if (days <= 30) return { label: `Expires in ${days}d`, tone: 'amber' };
        return null;
    };

    // --- Filtered data ---
    const filteredEquipment = equipment.filter(item => {
        const q = searchQuery.trim().toLowerCase();
        if (q) {
            const idMatch = item.no_id?.toLowerCase().includes(q);
            const pic1Match = item.pic_1?.name?.toLowerCase().includes(q);
            const pic2Match = item.pic_2?.name?.toLowerCase().includes(q);
            if (!idMatch && !pic1Match && !pic2Match) return false;
        }
        if (filterEntity && item.entity !== filterEntity) return false;
        if (filterFacility && item.facility !== filterFacility) return false;
        if (filterType && item.type !== filterType) return false;
        if (filterArea && item.area !== filterArea) return false;
        return true;
    });

    const totalPages = Math.max(1, Math.ceil(filteredEquipment.length / itemsPerPage));
    const safePage = Math.min(Math.max(1, currentPage), totalPages);
    const paginatedEquipment = filteredEquipment.slice((safePage - 1) * itemsPerPage, safePage * itemsPerPage);
    const rangeStart = filteredEquipment.length === 0 ? 0 : (safePage - 1) * itemsPerPage + 1;
    const rangeEnd = Math.min(safePage * itemsPerPage, filteredEquipment.length);

    const filterSignature = [searchQuery, filterEntity, filterFacility, filterType, filterArea].join('|');
    if (filterSignature !== prevFilterSignature) {
        setPrevFilterSignature(filterSignature);
        setCurrentPage(1);
    }

    // --- CRUD Actions ---

    const openCreateSheet = () => {
        setEditingItem(null);
        setFormData(initialFormData);
        setIsSheetOpen(true);
    };

    const openEditSheet = (item: Equipment) => {
        setEditingItem(item);
        setFormData({
            no_id: item.no_id || '',
            type: item.type || 'Fire Alarm',
            entity: item.entity || '',
            facility: item.facility || '',
            area: item.area || '',
            location: item.location || '',
            zone: item.zone || '',
            placement: item.placement || '',
            extinguisher_type: item.extinguisher_type || '',
            weight_kg: item.weight_kg || '',
            start_date: item.start_date || '',
            expire_date: item.expire_date || '',
            pic_1_id: item.pic_1_id || '',
            pic_2_id: item.pic_2_id || '',
            pic_1_photo: item.pic_1_photo || '',
            pic_2_photo: item.pic_2_photo || '',
        });
        setIsSheetOpen(true);
    };

    const closeSheet = () => {
        setIsSheetOpen(false);
    };

    const handleInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
        setFormData({ ...formData, [e.target.name]: e.target.value });
    };

    const handleSave = async (e: React.FormEvent) => {
        e.preventDefault();
        setIsSaving(true);

        const payload: Record<string, unknown> = { ...formData };
        if (!payload.zone) payload.zone = null;
        if (!payload.placement) payload.placement = null;
        if (!payload.extinguisher_type) payload.extinguisher_type = null;
        if (!payload.weight_kg) payload.weight_kg = null;
        if (!payload.start_date) payload.start_date = null;
        if (!payload.expire_date) payload.expire_date = null;
        if (!payload.pic_1_id) payload.pic_1_id = null;
        if (!payload.pic_2_id) payload.pic_2_id = null;
        if (!payload.pic_1_photo) payload.pic_1_photo = null;
        if (!payload.pic_2_photo) payload.pic_2_photo = null;

        payload.updated_at = new Date().toISOString();

        let error;
        if (editingItem?.id) {
            const { error: updateError } = await supabase.from('equipment').update(payload).eq('id', editingItem.id);
            error = updateError;
        } else {
            const { error: insertError } = await supabase.from('equipment').insert(payload);
            error = insertError;
        }

        setIsSaving(false);
        if (!error) {
            closeSheet();
            setReloadTrigger(t => t + 1);
        } else {
            setAlertModal({ isOpen: true, title: 'Save Error', message: error.message, type: 'error' });
        }
    };

    const handleDelete = async (id: string) => {
        // ★ Only admins may delete masterlist equipment. Staff-level deletes break
        // the equipment_id link, orphan inspections/improvements and make
        // already-inspected periods (e.g. 08/2026 Week 1) reappear as
        // "Not Inspected" / OPEN on guest + reports pages.
        if (userRole !== 'admin') {
            setAlertModal({ isOpen: true, title: 'Not Allowed', message: 'Only admin can delete equipment. Please contact your administrator.', type: 'error' });
            return;
        }
        setConfirmModal({
            isOpen: true,
            title: 'Delete Equipment',
            message: 'Are you sure you want to delete this equipment? All associated storage photos and inspection logs will also be removed.',
            variant: 'danger',
            onConfirm: async () => {
                // 1. Find equipment & its photos
                const targetEq = equipment.find(e => e.id === id);
                if (targetEq) {
                    await deleteStorageFiles(supabase, 'equipment_photos', [targetEq.pic_1_photo, targetEq.pic_2_photo]);
                    
                    // List any extra files stored in folder `{id}/` in equipment_photos
                    const { data: folderFiles } = await supabase.storage.from('equipment_photos').list(id);
                    if (folderFiles && folderFiles.length > 0) {
                        const folderPaths = folderFiles.map((f: { name: string }) => `${id}/${f.name}`);
                        await supabase.storage.from('equipment_photos').remove(folderPaths);
                    }
                }

                // 2. Find and delete photos from related inspection logs
                const { data: relatedInspections } = await supabase.from('inspections').select('id, photo_url').eq('equipment_id', id);
                if (relatedInspections && relatedInspections.length > 0) {
                    const inspUrls = relatedInspections.map((i: { photo_url: string | null }) => i.photo_url);
                    await deleteStorageFiles(supabase, 'inspection_photos', inspUrls);
                    // Cascade: remove CAPA/improvement rows linked to these inspections
                    // so no orphan improvements remain after the delete.
                    const inspIds = relatedInspections.map((i: { id: string }) => i.id).filter(Boolean);
                    if (inspIds.length > 0) {
                        await supabase.from('improvements').delete().in('inspection_id', inspIds);
                    }
                    await supabase.from('inspections').delete().eq('equipment_id', id);
                }

                // 3. Delete the equipment record
                const { error } = await supabase.from('equipment').delete().eq('id', id);
                if (!error) {
                    setReloadTrigger(t => t + 1);
                } else {
                    setAlertModal({ isOpen: true, title: 'Error', message: error.message, type: 'error' });
                }
            }
        });
    };

    // --- Photo Upload ---

    const uploadPhotoToStorage = async (file: File, id: string, slot: 'pic_1_photo' | 'pic_2_photo') => {
        const converted = await convertFileToWebp(file, { maxDim: 1280, quality: 0.85 });
        const path = buildEquipmentPhotoPath(id, slot, converted.ext);

        // Check for existing photo and delete it
        const { data: oldEq } = await supabase.from('equipment').select(slot).eq('id', id).single();
        if (oldEq && oldEq[slot]) {
            const oldUrl = oldEq[slot] as string;
            const oldFilename = oldUrl.split('/').pop();
            if (oldFilename) {
                await supabase.storage.from('equipment_photos').remove([`${id}/${oldFilename}`]);
            }
        }

        // Upload to Supabase Storage bucket named 'equipment_photos'
        const { error } = await supabase.storage
            .from('equipment_photos')
            .upload(path, converted.blob, { contentType: converted.contentType, upsert: true });

        if (error) {
            console.error('Error uploading photo:', error);
            setAlertModal({ isOpen: true, title: 'Upload Failed', message: 'Failed to upload photo.', type: 'error' });
            return null;
        }

        // Get public URL
        const { data: publicUrlData } = supabase.storage
            .from('equipment_photos')
            .getPublicUrl(path);

        const url = publicUrlData.publicUrl;

        // Update database record with photo URL
        const { error: dbError } = await supabase.from('equipment')
            .update({ [slot]: url, updated_at: new Date().toISOString() })
            .eq('id', id);

        if (dbError) {
            setAlertModal({ isOpen: true, title: 'DB Update Error', message: `DB update failed: ${dbError.message}`, type: 'error' });
            return;
        }

        setReloadTrigger(t => t + 1);
    };

    const handleInlinePicChange = async (id: string, field: 'pic_1_id' | 'pic_2_id', value: string) => {
        const val = value === '' ? null : value;
        const { error } = await supabase.from('equipment').update({ [field]: val, updated_at: new Date().toISOString() }).eq('id', id);
        if (!error) setReloadTrigger(t => t + 1);
        else setAlertModal({ isOpen: true, title: 'Error', message: `Failed to assign PIC: ${error.message}`, type: 'error' });
    };

    const handleInlinePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file || !pendingUploadRef.current) return;
        const { id, slot } = pendingUploadRef.current;
        setUploadingPhoto({ id, slot });
        await uploadPhotoToStorage(file, id, slot);
        setReloadTrigger(t => t + 1);
        setUploadingPhoto(null);
        pendingUploadRef.current = null;
        if (inlinePhotoInputRef.current) inlinePhotoInputRef.current.value = '';
    };

    const handleFormPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>, slot: 'pic_1_photo' | 'pic_2_photo') => {
        const file = e.target.files?.[0];
        if (!file) return;

        if (editingItem?.id) {
            setUploadingPhoto({ id: editingItem.id, slot });
            await uploadPhotoToStorage(file, editingItem.id, slot);
            setUploadingPhoto(null);
            // Refresh form data from latest equipment
            const { data } = await supabase.from('equipment').select('pic_1_photo, pic_2_photo').eq('id', editingItem.id).single();
            if (data) setFormData(prev => ({ ...prev, [slot]: data[slot] || '' }));
        } else {
            // Not yet saved — preview only via object URL
            const localUrl = URL.createObjectURL(file);
            setFormData(prev => ({ ...prev, [slot]: localUrl }));
        }
    };

    // --- Print Checklist ---

    const generatePrintHTML = async (items: Equipment[]) => {
        await printEquipmentChecklists(items);
    };

    // --- Print ID Tags ---

    const generatePrintTagHTML = async (items: Equipment[]) => {
        await printEquipmentTags(items);
    };

    const handlePrintTag = async (item: Equipment) => {
        try {
            await generatePrintTagHTML([item]);
        } catch {
            setAlertModal({ isOpen: true, title: 'Error', message: 'Failed to load ID tag template.', type: 'error' });
        }
    };

    const handlePrintTagsFiltered = async () => {
        if (filteredEquipment.length === 0) return;
        try {
            await generatePrintTagHTML(filteredEquipment);
        } catch {
            setAlertModal({ isOpen: true, title: 'Error', message: 'Failed to load ID tag templates.', type: 'error' });
        }
    };

    const handlePrintTagsAll = async () => {
        if (equipment.length === 0) return;
        try {
            await generatePrintTagHTML(equipment);
        } catch {
            setAlertModal({ isOpen: true, title: 'Error', message: 'Failed to load ID tag templates.', type: 'error' });
        }
    };

    const handlePrintTagsSelected = async () => {
        if (selectedIds.size === 0) return;
        const items = equipment.filter(e => selectedIds.has(e.id));
        try {
            await generatePrintTagHTML(items);
        } catch {
            setAlertModal({ isOpen: true, title: 'Error', message: 'Failed to load ID tag templates.', type: 'error' });
        }
    };

    const handlePrint = async (item: Equipment) => {
        try {
            await generatePrintHTML([item]);
        } catch {
            setAlertModal({ isOpen: true, title: 'Error', message: 'Failed to load checklist template.', type: 'error' });
        }
    };

    const handlePrintFiltered = async () => {
        if (filteredEquipment.length === 0) return;
        try {
            await generatePrintHTML(filteredEquipment);
        } catch {
            setAlertModal({ isOpen: true, title: 'Error', message: 'Failed to load checklist templates.', type: 'error' });
        }
    };

    // --- Excel Upload Functions ---

    // Builds a styled workbook (title banner, instructions, dropdown validations,
    // frozen header, autofilter) in the browser. Imported on demand to keep the
    // ExcelJS bundle out of the initial dashboard payload.
    const downloadTemplate = async () => {
        if (exporting) return;
        setExporting(true);
        const session = exportProgress.start('Equipment import template');
        try {
            const { exportEquipmentTemplate } = await import('@/app/lib/equipmentExcel');
            await exportEquipmentTemplate({
                pics: pics.map(p => p.name),
                entities: uniqueValues(equipment.map(e => e.entity)),
                facilities: uniqueValues(equipment.map(e => e.facility)),
                areas: uniqueValues(equipment.map(e => e.area)),
                extinguisherTypes: uniqueValues(equipment.map(e => e.extinguisher_type)),
                onProgress: session.onProgress,
                signal: session.signal,
            });
            exportProgress.complete();
        } catch (err) {
            if (isExportAbortError(err)) return;
            exportProgress.fail();
            setAlertModal({
                isOpen: true,
                title: 'Template Error',
                message: err instanceof Error ? err.message : 'Failed to generate the Excel template.',
                type: 'error',
            });
        } finally {
            setExporting(false);
        }
    };

    const handleExport = async () => {
        if (exporting) return;
        setExporting(true);
        const session = exportProgress.start('Equipment masterlist');
        try {
            const { exportEquipmentList } = await import('@/app/lib/equipmentExcel');
            const filters: Array<{ label: string; value: string }> = [];
            if (filterEntity) filters.push({ label: 'Entity', value: filterEntity });
            if (filterFacility) filters.push({ label: 'Facility', value: filterFacility });
            if (filterType) filters.push({ label: 'Type', value: filterType });
            if (filterArea) filters.push({ label: 'Area', value: filterArea });
            const query = searchQuery.trim();
            if (query) filters.push({ label: 'Search', value: query });

            await exportEquipmentList({
                rows: filteredEquipment.map(item => ({
                    no_id: item.no_id,
                    type: item.type,
                    entity: item.entity,
                    facility: item.facility,
                    area: item.area,
                    location: item.location,
                    zone: item.zone,
                    placement: item.placement,
                    extinguisher_type: item.extinguisher_type,
                    weight_kg: item.weight_kg,
                    start_date: item.start_date,
                    expire_date: item.expire_date,
                    pic_1: item.pic_1?.name || '',
                    pic_2: item.pic_2?.name || '',
                })),
                filters,
                totalRecords: equipment.length,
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

    const handlePrintMasterlist = async () => {
        if (filteredEquipment.length === 0) return;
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

            // If filtering for Emergency Lamp, also fetch Exit Lamp data from latest inspections
            let recordsToPrint = filteredEquipment;
            if (filterType === 'Emergency Lamp') {
                // Get all Emergency Lamp equipment IDs
                const emergencyLampIds = filteredEquipment
                    .filter(e => e.type === 'Emergency Lamp')
                    .map(e => e.id);

                if (emergencyLampIds.length > 0) {
                    // Fetch latest inspections for these Emergency Lamps
                    const { data: inspections } = await supabase
                        .from('inspections')
                        .select('equipment_id, answers, created_at')
                        .in('equipment_id', emergencyLampIds)
                        .order('created_at', { ascending: false });

                    // Get latest inspection per equipment
                    const latestInspections = new Map<string, { answers: Record<string, 'YES' | 'NO' | 'NA'> }>();
                    inspections?.forEach((insp: { equipment_id: string; answers?: Record<string, 'YES' | 'NO' | 'NA'> }) => {
                        if (!latestInspections.has(insp.equipment_id)) {
                            latestInspections.set(insp.equipment_id, { answers: insp.answers || {} });
                        }
                    });

                    // Add exit lamp status to Emergency Lamp equipment records
                    recordsToPrint = filteredEquipment.map(e => {
                        if (e.type === 'Emergency Lamp') {
                            const latestInsp = latestInspections.get(e.id);
                            const exitLampAnswer = latestInsp?.answers?.['el_2'];
                            return {
                                ...e,
                                // Add exit lamp status as a custom property
                                exit_lamp_status: exitLampAnswer === 'NA' ? 'Not Installed' :
                                                  exitLampAnswer === 'YES' ? 'Installed' :
                                                  exitLampAnswer === 'NO' ? 'Not Installed' : 'N/A'
                            };
                        }
                        return e;
                    });
                }
            }

            await printMasterlist({
                records: recordsToPrint,
                entity: filterEntity || 'All Entities',
                facility: filterFacility || 'All Facilities',
                preparedBy,
                preparedByTitle,
                signatureUrl,
                showExitLampColumn: filterType === 'Emergency Lamp',
            });
        } catch (err) {
            setAlertModal({ isOpen: true, title: 'Print Error', message: err instanceof Error ? err.message : 'Failed to generate printable masterlist.', type: 'error' });
        }
    };

    const toggleSelect = (id: string) => {
        const newSet = new Set(selectedIds);
        if (newSet.has(id)) newSet.delete(id);
        else newSet.add(id);
        setSelectedIds(newSet);
    };

    const selectAll = () => {
        if (selectedIds.size === paginatedEquipment.length && paginatedEquipment.length > 0) {
            setSelectedIds(new Set());
        } else {
            setSelectedIds(new Set(paginatedEquipment.map(e => e.id)));
        }
    };

    const handleBulkAssign = async (field: 'pic_1_id' | 'pic_2_id', picId: string) => {
        if (selectedIds.size === 0) return;
        setConfirmModal({
            isOpen: true,
            title: 'Bulk Assign PIC',
            message: `Are you sure you want to assign this PIC to ${selectedIds.size} items?`,
            variant: 'primary',
            onConfirm: async () => {
                const val = picId === '' ? null : picId;
                const ids = Array.from(selectedIds);

                const { error } = await supabase.from('equipment')
                    .update({ [field]: val, updated_at: new Date().toISOString() })
                    .in('id', ids);

                if (!error) {
                    setReloadTrigger(t => t + 1);
                    setSelectedIds(new Set());
                    if (field === 'pic_1_id') setBulkPic1('');
                    if (field === 'pic_2_id') setBulkPic2('');
                    setAlertModal({ isOpen: true, title: 'Success', message: 'Bulk assignment successful!', type: 'success' });
                } else {
                    setAlertModal({ isOpen: true, title: 'Error', message: `Failed to assign PIC: ${error.message}`, type: 'error' });
                }
            },
            onCancel: () => {
                if (field === 'pic_1_id') setBulkPic1('');
                if (field === 'pic_2_id') setBulkPic2('');
            }
        });
    };

    const triggerFileInput = () => {
        if (fileInputRef.current) fileInputRef.current.click();
    };

    const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;

        setIsImporting(true);
        const reader = new FileReader();

        reader.onload = async (evt) => {
            try {
                const bstr = evt.target?.result;
                const workbook = XLSX.read(bstr, { type: 'binary' });
                // Layout-tolerant reader: finds the header row on the first sheet
                // that carries the equipment columns (old row-1 template and the
                // styled template with title rows are both supported).
                const { extractEquipmentImportRows } = await import('@/app/lib/equipmentExcel');
                const importedRows = extractEquipmentImportRows(workbook);

                const formattedData = importedRows.map(row => {
                    const getPicId = (name: string) => {
                        const normalized = name.toLowerCase().trim();
                        if (!normalized) return null;
                        const found = pics.find(p => p.name.toLowerCase().trim() === normalized);
                        return found ? found.id : null;
                    };
                    const weight = row.weight_kg !== '' ? parseFloat(row.weight_kg.replace(',', '.')) : null;

                    return {
                        no_id: row.no_id || null,
                        type: row.type || null,
                        entity: row.entity || null,
                        facility: row.facility || null,
                        area: row.area || null,
                        location: row.location || null,
                        zone: row.zone || null,
                        placement: row.placement || null,
                        extinguisher_type: row.extinguisher_type || null,
                        weight_kg: weight !== null && Number.isFinite(weight) ? weight : null,
                        start_date: row.start_date || null,
                        expire_date: row.expire_date || null,
                        pic_1_id: getPicId(row.pic_1),
                        pic_2_id: getPicId(row.pic_2),
                        updated_at: new Date().toISOString(),
                    };
                }).filter(row => row.no_id && row.type);

                const skippedCount = importedRows.length - formattedData.length;
                if (formattedData.length > 0) {
                    const { error } = await supabase.from('equipment').insert(formattedData);
                    if (error) throw error;
                    const skippedNote = skippedCount > 0
                        ? ` ${skippedCount} row${skippedCount === 1 ? '' : 's'} skipped (ID and Type are required).`
                        : '';
                    setAlertModal({ isOpen: true, title: 'Import Complete', message: `Successfully imported ${formattedData.length} ${formattedData.length === 1 ? 'record' : 'records'}!${skippedNote}`, type: 'success' });
                    setReloadTrigger(t => t + 1);
                } else if (importedRows.length === 0) {
                    setAlertModal({ isOpen: true, title: 'Import Warning', message: 'No valid records found. Make sure the sheet has the ID and Type columns — download the Excel template for the correct layout.', type: 'info' });
                } else {
                    setAlertModal({ isOpen: true, title: 'Import Warning', message: `No valid records found. ${skippedCount} row${skippedCount === 1 ? '' : 's'} skipped because ID and Type are required.`, type: 'info' });
                }
            } catch (err: unknown) {
                setAlertModal({ isOpen: true, title: 'Import Error', message: `Error parsing Excel file: ${err instanceof Error ? err.message : String(err)}`, type: 'error' });
            } finally {
                setIsImporting(false);
                if (fileInputRef.current) fileInputRef.current.value = '';
            }
        };

        reader.readAsBinaryString(file);
    };

    useEffect(() => {
        if (!isSheetOpen) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') closeSheet();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [isSheetOpen]);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
            const target = e.target as HTMLElement | null;
            const tag = target?.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
            if (isSheetOpen || confirmModal?.isOpen || alertModal?.isOpen) return;
            e.preventDefault();
            searchInputRef.current?.focus();
            searchInputRef.current?.select();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [isSheetOpen, confirmModal?.isOpen, alertModal?.isOpen]);

    const activeFiltersCount = [filterEntity, filterFacility, filterType, filterArea].filter(Boolean).length;
    const hasActiveFilters = activeFiltersCount > 0 || searchQuery.trim().length > 0;
    const resetFilters = () => {
        setSearchQuery('');
        setFilterEntity('');
        setFilterFacility('');
        setFilterType('');
        setFilterArea('');
    };

    const expiredCount = expiringExtinguishers.filter(e => e.expired).length;
    const expiringSoonCount = expiringExtinguishers.length - expiredCount;
    const missingPicCount = equipment.filter(e => !e.pic_1_id || !e.pic_2_id).length;

    const toolsMenuSections: ToolsMenuSection[] = [
        {
            title: 'Data',
            items: [
                {
                    icon: 'export',
                    label: exporting ? 'Exporting…' : `Export Excel${hasActiveFilters ? ' (filtered)' : ''}`,
                    hint: 'Export the current view to an Excel workbook',
                    disabled: exporting,
                    onClick: () => { void handleExport(); },
                },
                {
                    icon: 'template',
                    label: 'Download template',
                    hint: 'Download the Excel import template',
                    disabled: exporting,
                    onClick: () => { void downloadTemplate(); },
                },
                {
                    icon: 'import',
                    label: isImporting ? 'Importing…' : 'Import Excel',
                    hint: 'Import equipment from an Excel file',
                    disabled: isImporting,
                    onClick: triggerFileInput,
                },
            ],
        },
        {
            title: 'Print',
            items: [
                {
                    icon: 'print',
                    label: 'Masterlist report',
                    hint: 'Print the filtered masterlist (A4 landscape)',
                    disabled: filteredEquipment.length === 0,
                    onClick: () => { void handlePrintMasterlist(); },
                },
                ...(filterType && filteredEquipment.length > 0
                    ? [
                        {
                            icon: 'checklist' as const,
                            label: 'Checklists (filtered)',
                            hint: 'Print inspection checklists for the filtered equipment',
                            onClick: () => { void handlePrintFiltered(); },
                        },
                        {
                            icon: 'tag' as const,
                            label: 'ID tags (filtered)',
                            hint: 'Print ID tags for the filtered equipment',
                            onClick: () => { void handlePrintTagsFiltered(); },
                        },
                    ]
                    : []),
                {
                    icon: 'tag',
                    label: 'All ID tags',
                    hint: 'Print ID tags for every equipment record',
                    disabled: equipment.length === 0,
                    onClick: () => { void handlePrintTagsAll(); },
                },
            ],
        },
    ];

    return (
        <div className="staff-dashboard min-h-screen w-full bg-ink-950 p-3 text-ink-200 sm:p-4 md:p-6 lg:p-8">
            <div className="mx-auto w-full max-w-[1600px] min-w-0 space-y-4 sm:space-y-5">

                {/* ── Header ── */}
                <header className="panel min-w-0 overflow-hidden">
                    <div className="flex flex-col gap-4 p-4 sm:p-5 lg:flex-row lg:items-center lg:justify-between lg:gap-6 md:px-6 lg:px-6 lg:py-5">
                        <div className="flex min-w-0 items-center gap-3">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                                src="/logoyj.jpeg"
                                alt=""
                                className="h-10 w-10 shrink-0 rounded-lg border border-line bg-ink-950 object-contain p-1 sm:h-11 sm:w-11"
                                draggable={false}
                            />
                            <div className="min-w-0">
                                <h1 className="text-xl font-semibold tracking-tight text-ink-100 sm:text-2xl">Fire Safety Masterlist</h1>
                                <p className="mt-0.5 text-xs leading-relaxed text-ink-500">
                                    Equipment records, PIC assignments, and inspection readiness.
                                </p>
                            </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                            <Link
                                href="/dashboard/pics"
                                className="btn btn-ghost min-h-[40px] flex-1 justify-center gap-1.5 px-3 py-2 text-xs lg:flex-none"
                            >
                                <UsersIcon size={14} /> Manage PICs
                            </Link>
                            <button
                                type="button"
                                onClick={openCreateSheet}
                                className="btn btn-primary min-h-[40px] flex-1 justify-center gap-1.5 px-4 py-2 text-xs lg:flex-none"
                            >
                                <PlusIcon size={14} /> Add equipment
                            </button>
                        </div>
                    </div>
                </header>

                {/* ── Expiry watch ── */}
                {expiringExtinguishers.length > 0 && (
                    <section className="panel min-w-0 overflow-hidden animate-rise" aria-label="Fire extinguisher expiry alerts">
                        <div className="flex flex-col gap-3 p-4 sm:p-5">
                            <div className="flex items-start gap-3">
                                <span className={`mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-rose-500/20 bg-rose-500/10 ${expiredCount > 0 ? 'staff-tone-rose' : 'staff-tone-amber'}`}>
                                    <AlertTriangleIcon size={16} />
                                </span>
                                <div className="min-w-0 flex-1">
                                    <p className="text-sm font-semibold leading-snug text-ink-100">
                                        {expiredCount > 0
                                            ? `${expiredCount} fire extinguisher${expiredCount === 1 ? '' : 's'} expired — replacement required`
                                            : `${expiringSoonCount} fire extinguisher${expiringSoonCount === 1 ? '' : 's'} expiring within 30 days`}
                                    </p>
                                    <p className="mt-0.5 text-xs leading-relaxed text-ink-500">
                                        {expiredCount > 0 && expiringSoonCount > 0 ? `${expiringSoonCount} more due within 30 days. ` : ''}
                                        Select an item to open its record.
                                    </p>
                                </div>
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                                {expiringExtinguishers.slice(0, 8).map(item => (
                                    <button
                                        key={item.id}
                                        type="button"
                                        onClick={() => openEditSheet(item)}
                                        title={`Open ${item.no_id} — ${item.location || 'Fire Extinguisher'}`}
                                        className="inline-flex min-h-[40px] max-w-full items-center gap-1.5 rounded-md border border-line bg-ink-850 px-2.5 py-1.5 text-xs transition-colors hover:border-line-strong hover:bg-ink-800 sm:min-h-[34px]"
                                    >
                                        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${item.expired ? 'bg-rose-500' : 'bg-amber-500'}`} aria-hidden="true" />
                                        <span className="font-mono text-[11px] font-semibold text-ink-100">{item.no_id}</span>
                                        <span className={`font-medium ${item.expired ? 'staff-tone-rose' : 'staff-tone-amber'}`}>
                                            {item.expired ? `expired ${Math.abs(item.daysLeft)}d ago` : item.daysLeft === 0 ? 'expires today' : `${item.daysLeft}d left`}
                                        </span>
                                    </button>
                                ))}
                                {expiringExtinguishers.length > 8 && (
                                    <span className="self-center px-1 text-[11px] text-ink-500">+{expiringExtinguishers.length - 8} more</span>
                                )}
                            </div>
                        </div>
                    </section>
                )}

                {/* ── KPI ledger ── */}
                <section className="panel min-w-0 overflow-hidden" aria-label="Masterlist summary">
                    <div className="grid grid-cols-2 gap-px bg-line lg:grid-cols-4">
                        <MetricCell
                            label="Total equipment"
                            value={filteredEquipment.length}
                            sub={hasActiveFilters ? `Filtered from ${equipment.length} records` : `${uniqueTypes.length} equipment type${uniqueTypes.length === 1 ? '' : 's'} tracked`}
                        />
                        <MetricCell
                            label="Expiry alerts"
                            value={expiringExtinguishers.length}
                            tone={expiredCount > 0 ? 'rose' : expiringSoonCount > 0 ? 'amber' : 'emerald'}
                            sub={
                                expiringExtinguishers.length === 0
                                    ? 'No extinguishers due within 30 days'
                                    : expiredCount > 0
                                        ? `${expiredCount} expired · ${expiringSoonCount} due ≤ 30 days`
                                        : `${expiringSoonCount} due within 30 days`
                            }
                        />
                        <MetricCell
                            label="Missing PIC"
                            value={missingPicCount}
                            tone={missingPicCount > 0 ? 'amber' : 'emerald'}
                            sub={missingPicCount > 0 ? 'PIC 1 or PIC 2 not assigned' : 'Every record has both PICs'}
                        />
                        <MetricCell
                            label="Entities"
                            value={uniqueEntities.length}
                            sub={`${uniqueFacilities.length} facilities · ${uniqueAreas.length} areas`}
                        />
                    </div>
                </section>

                {/* ── Masterlist ── */}
                <section className="@container panel min-w-0 overflow-hidden">
                    {/* Filters */}
                    <div className="space-y-3 p-4 sm:p-5">
                        <div className="grid grid-cols-2 gap-x-2.5 gap-y-3 xl:grid-cols-[minmax(220px,1.4fr)_repeat(4,minmax(0,1fr))]">
                            <div className="col-span-2 min-w-0 xl:col-span-1">
                                <label htmlFor="staff-search" className="field-label">Search</label>
                                <div className="relative">
                                    <SearchIcon size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-500" />
                                    <input
                                        ref={searchInputRef}
                                        id="staff-search"
                                        type="text"
                                        value={searchQuery}
                                        onChange={e => setSearchQuery(e.target.value)}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Escape' && searchQuery) {
                                                e.preventDefault();
                                                setSearchQuery('');
                                            }
                                        }}
                                        placeholder="ID or PIC name…"
                                        title="Press / to focus search"
                                        autoComplete="off"
                                        className="input min-w-0 w-full pl-9 pr-11 text-xs md:pr-9"
                                    />
                                    {searchQuery ? (
                                        <button
                                            type="button"
                                            onClick={() => { setSearchQuery(''); searchInputRef.current?.focus(); }}
                                            aria-label="Clear search"
                                            title="Clear search"
                                            className="absolute right-1 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-md text-ink-500 transition-colors hover:bg-ink-800 hover:text-ink-100 md:h-8 md:w-8"
                                        >
                                            <XIcon size={13} />
                                        </button>
                                    ) : (
                                        <kbd aria-hidden="true" className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 rounded border border-line bg-ink-850 px-1.5 py-0.5 font-sans text-[10px] font-medium leading-none text-ink-500 sm:inline-block">
                                            /
                                        </kbd>
                                    )}
                                </div>
                            </div>
                            <FilterToggle
                                expanded={showMobileFilters}
                                onToggle={() => setShowMobileFilters(v => !v)}
                                controls="staff-mobile-filters"
                                activeCount={activeFiltersCount}
                                className="col-span-2"
                            />
                            <div
                                id="staff-mobile-filters"
                                className={`col-span-2 gap-x-2.5 gap-y-3 md:contents ${showMobileFilters ? 'grid grid-cols-2' : 'hidden'}`}
                            >
                                {[
                                    { id: 'staff-filter-entity', label: 'Entity', all: 'All entities', value: filterEntity, set: setFilterEntity, options: uniqueEntities },
                                    { id: 'staff-filter-facility', label: 'Facility', all: 'All facilities', value: filterFacility, set: setFilterFacility, options: uniqueFacilities },
                                    { id: 'staff-filter-type', label: 'Type', all: 'All types', value: filterType, set: setFilterType, options: uniqueTypes },
                                    { id: 'staff-filter-area', label: 'Area', all: 'All areas', value: filterArea, set: setFilterArea, options: uniqueAreas },
                                ].map(f => (
                                    <div key={f.id} className="min-w-0">
                                        <label htmlFor={f.id} className="field-label">{f.label}</label>
                                        <div className="relative">
                                            <select
                                                id={f.id}
                                                value={f.value}
                                                onChange={e => f.set(e.target.value)}
                                                className="select min-w-0 w-full py-2 pr-8 text-xs"
                                            >
                                                <option value="">{f.all}</option>
                                                {f.options.map(o => <option key={o as string} value={o as string}>{o as string}</option>)}
                                            </select>
                                            <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-500">
                                                <ChevronDown />
                                            </span>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>

                        {hasActiveFilters && (
                            <div className="flex flex-wrap items-center gap-1.5 border-t border-line pt-3">
                                <span className="mr-0.5 text-[11px] font-medium text-ink-500">Active filters</span>
                                {searchQuery.trim() && (
                                    <FilterTag label="Search" value={searchQuery.trim()} onRemove={() => setSearchQuery('')} />
                                )}
                                {filterEntity && <FilterTag label="Entity" value={filterEntity} onRemove={() => setFilterEntity('')} />}
                                {filterFacility && <FilterTag label="Facility" value={filterFacility} onRemove={() => setFilterFacility('')} />}
                                {filterType && <FilterTag label="Type" value={filterType} onRemove={() => setFilterType('')} />}
                                {filterArea && <FilterTag label="Area" value={filterArea} onRemove={() => setFilterArea('')} />}
                                <button
                                    type="button"
                                    onClick={resetFilters}
                                    className="ml-0.5 inline-flex min-h-[40px] items-center rounded-md px-2 text-[11px] font-medium text-ink-400 underline decoration-ink-600 underline-offset-2 transition-colors hover:text-ink-100 hover:decoration-ink-400 sm:min-h-[28px]"
                                >
                                    Reset all
                                </button>
                            </div>
                        )}
                    </div>

                    {/* Results + tools */}
                    <div className="flex flex-col gap-3 border-t border-line px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
                        <p className="text-xs text-ink-500" aria-live="polite">
                            {filteredEquipment.length === 0 ? (
                                'No equipment to show'
                            ) : totalPages > 1 ? (
                                <>
                                    Showing <span className="font-medium tabular-nums text-ink-200">{rangeStart}–{rangeEnd}</span> of{' '}
                                    <span className="font-medium tabular-nums text-ink-200">{filteredEquipment.length}</span>
                                    {hasActiveFilters && <span> (of {equipment.length})</span>}
                                </>
                            ) : (
                                <>
                                    <span className="font-medium tabular-nums text-ink-200">{filteredEquipment.length}</span>{' '}
                                    equipment{hasActiveFilters ? ` of ${equipment.length}` : ''}
                                </>
                            )}
                        </p>

                        <div className="flex items-center justify-between gap-2 sm:justify-end">
                            <ToolsMenu id="staff-tools-menu" sections={toolsMenuSections} />

                            <div className="hidden shrink-0 rounded-lg border border-line bg-ink-950 p-0.5 md:flex" role="group" aria-label="View mode">
                                <button
                                    type="button"
                                    onClick={() => setViewMode('grid')}
                                    aria-pressed={viewMode === 'grid'}
                                    className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${viewMode === 'grid' ? 'staff-segment-active' : 'text-ink-500 hover:text-ink-100'}`}
                                >
                                    <GridIcon size={14} /> Grid
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setViewMode('list')}
                                    aria-pressed={viewMode === 'list'}
                                    className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${viewMode === 'list' ? 'staff-segment-active' : 'text-ink-500 hover:text-ink-100'}`}
                                >
                                    <ListIcon size={14} /> List
                                </button>
                            </div>
                        </div>
                    </div>

                    {/* Bulk actions */}
                    {selectedIds.size > 0 && (
                        <div className="flex animate-slide-down flex-col gap-3 border-t border-line bg-ink-850/60 px-4 py-3 sm:px-5 lg:flex-row lg:items-center lg:justify-between">
                            <div className="flex items-center gap-2 text-xs font-medium text-ink-200">
                                <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-md bg-ember-600 px-1.5 text-[11px] font-semibold tabular-nums text-white">
                                    {selectedIds.size}
                                </span>
                                selected
                                <button
                                    type="button"
                                    onClick={() => setSelectedIds(new Set())}
                                    className="ml-1 inline-flex min-h-[40px] items-center rounded-md px-2 text-xs font-medium text-ink-500 underline decoration-ink-700 underline-offset-2 transition-colors hover:text-ink-100 sm:min-h-[32px]"
                                >
                                    Clear
                                </button>
                            </div>
                            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                                <div className="flex min-w-0 items-center gap-1.5 sm:flex-none">
                                    <div className="relative min-w-0 flex-1 sm:w-44 sm:flex-none">
                                        <select
                                            value={bulkPic1}
                                            onChange={e => setBulkPic1(e.target.value)}
                                            aria-label="Assign PIC 1 to selected equipment"
                                            className="select min-h-[38px] w-full py-2 pr-8 text-xs"
                                        >
                                            <option value="">Assign PIC 1…</option>
                                            <option value="unassign">Unassigned</option>
                                            {pics.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                                        </select>
                                        <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-500"><ChevronDown /></span>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => handleBulkAssign('pic_1_id', bulkPic1 === 'unassign' ? '' : bulkPic1)}
                                        disabled={!bulkPic1}
                                        className="btn btn-ghost min-h-[38px] shrink-0 px-3 py-2 text-xs disabled:opacity-40"
                                    >
                                        Apply
                                    </button>
                                </div>
                                <div className="flex min-w-0 items-center gap-1.5 sm:flex-none">
                                    <div className="relative min-w-0 flex-1 sm:w-44 sm:flex-none">
                                        <select
                                            value={bulkPic2}
                                            onChange={e => setBulkPic2(e.target.value)}
                                            aria-label="Assign PIC 2 to selected equipment"
                                            className="select min-h-[38px] w-full py-2 pr-8 text-xs"
                                        >
                                            <option value="">Assign PIC 2…</option>
                                            <option value="unassign">Unassigned</option>
                                            {pics.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                                        </select>
                                        <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-500"><ChevronDown /></span>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => handleBulkAssign('pic_2_id', bulkPic2 === 'unassign' ? '' : bulkPic2)}
                                        disabled={!bulkPic2}
                                        className="btn btn-ghost min-h-[38px] shrink-0 px-3 py-2 text-xs disabled:opacity-40"
                                    >
                                        Apply
                                    </button>
                                </div>
                                <button
                                    type="button"
                                    onClick={handlePrintTagsSelected}
                                    disabled={selectedIds.size === 0}
                                    title="Print ID tags for selected items"
                                    className="btn btn-soft min-h-[38px] justify-center gap-1.5 px-3 py-2 text-xs"
                                >
                                    <TagIcon size={14} /> Print selected tags ({selectedIds.size})
                                </button>
                            </div>
                        </div>
                    )}

                    {/* Hidden inputs: Excel import + legacy inline photo */}
                    <input type="file" ref={fileInputRef} onChange={handleFileUpload} accept=".xlsx, .xls, .csv" className="hidden" />
                    <input type="file" ref={inlinePhotoInputRef} onChange={handleInlinePhotoUpload} accept="image/*" className="hidden" />

                    {/* Content */}
                    {loading ? (
                        <div className="flex flex-col items-center justify-center gap-3 border-t border-line py-20 text-ink-500">
                            <div className="h-7 w-7 animate-spin rounded-full border-2 border-ink-700 border-t-ember-500"></div>
                            <p className="text-sm">Loading masterlist…</p>
                        </div>
                    ) : filteredEquipment.length === 0 ? (
                        <div className="flex flex-col items-center justify-center gap-1.5 border-t border-line px-4 py-16 text-center">
                            <span className="mb-1.5 inline-flex h-10 w-10 items-center justify-center rounded-full border border-line bg-ink-850 text-ink-500">
                                <SearchIcon size={18} />
                            </span>
                            <p className="text-sm font-medium text-ink-200">
                                {hasActiveFilters ? 'No equipment matches these filters' : 'No equipment yet'}
                            </p>
                            <p className="max-w-sm text-xs leading-relaxed text-ink-500">
                                {hasActiveFilters
                                    ? 'Try removing a filter or searching for a different ID or PIC name.'
                                    : 'Add equipment manually, or import the Excel template to build the masterlist.'}
                            </p>
                            {hasActiveFilters ? (
                                <button type="button" onClick={resetFilters} className="btn btn-ghost mt-2 min-h-[36px] px-3.5 py-1.5 text-xs">
                                    Reset filters
                                </button>
                            ) : (
                                <button type="button" onClick={openCreateSheet} className="btn btn-primary mt-2 min-h-[36px] gap-1.5 px-3.5 py-1.5 text-xs">
                                    <PlusIcon size={14} /> Add equipment
                                </button>
                            )}
                        </div>
                    ) : viewMode === 'grid' ? (
                        <div className="grid grid-cols-1 gap-3 border-t border-line p-4 @lg:grid-cols-2 @4xl:grid-cols-3 @7xl:grid-cols-4 sm:gap-4 sm:p-5">
                            {paginatedEquipment.map((item) => {
                                const expiry = getExpiryStatus(item);
                                const typeClass = TYPE_TEXT_CLASS[item.type] ?? 'text-ink-300';
                                return (
                                    <article
                                        key={item.id}
                                        className="flex min-w-0 flex-col rounded-xl border border-line bg-ink-950/40 p-4 transition-colors hover:border-line-strong hover:bg-ink-850/60"
                                    >
                                        <div className="flex items-start justify-between gap-3">
                                            <div className="min-w-0">
                                                <span className="id-pill">{item.no_id || '—'}</span>
                                                <h3 className="mt-2 break-words text-sm font-semibold leading-snug text-ink-100" title={item.location || undefined}>
                                                    {item.location || 'No location set'}
                                                </h3>
                                            </div>
                                            <div className="flex shrink-0 flex-col items-end gap-1.5">
                                                <span className={`text-right text-xs font-medium leading-snug ${typeClass}`}>{item.type}</span>
                                                {expiry && <StatusText tone={expiry.tone}>{expiry.label}</StatusText>}
                                            </div>
                                        </div>

                                        <div className="mt-3 space-y-0.5">
                                            <p className="break-words text-xs font-medium leading-snug text-ink-300">{item.entity || 'No entity'}</p>
                                            <p className="break-words text-[11px] leading-snug text-ink-500">
                                                {[item.facility, item.area].filter(Boolean).join(' · ') || 'No facility or area'}
                                            </p>
                                        </div>

                                        <div className="mt-3 space-y-1.5 border-t border-line pt-3">
                                            {[
                                                { label: 'PIC 1', pic: item.pic_1 },
                                                { label: 'PIC 2', pic: item.pic_2 },
                                            ].map(({ label, pic }) => (
                                                <div key={label} className="flex min-w-0 items-center gap-2">
                                                    <span className="w-8 shrink-0 text-[10px] font-medium text-ink-500">{label}</span>
                                                    <PicAvatar pic={pic} />
                                                    {pic?.name ? (
                                                        <span className="min-w-0 flex-1 truncate text-xs text-ink-300" title={pic.name}>{pic.name}</span>
                                                    ) : (
                                                        <span className="min-w-0 flex-1 text-xs text-ink-500">Unassigned</span>
                                                    )}
                                                </div>
                                            ))}
                                        </div>

                                        <div className="mt-auto pt-4">
                                            <div className="flex items-center gap-1.5 border-t border-line pt-3">
                                                <button
                                                    type="button"
                                                    onClick={() => handlePrintTag(item)}
                                                    title="Print ID tag"
                                                    aria-label={`Print ID tag for ${item.no_id}`}
                                                    className="icon-btn h-9 w-9 shrink-0"
                                                >
                                                    <TagIcon size={15} />
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => handlePrint(item)}
                                                    title="Print checklist"
                                                    aria-label={`Print checklist for ${item.no_id}`}
                                                    className="icon-btn h-9 w-9 shrink-0"
                                                >
                                                    <PrintIcon size={15} />
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => openEditSheet(item)}
                                                    className="btn btn-soft min-h-[36px] flex-1 gap-1.5 px-3 py-2 text-xs"
                                                >
                                                    <EditIcon size={14} /> Edit
                                                </button>
                                                {userRole === 'admin' && (
                                                    <button
                                                        type="button"
                                                        onClick={() => handleDelete(item.id)}
                                                        title="Delete (Admin only)"
                                                        aria-label={`Delete ${item.no_id}`}
                                                        className="icon-btn-danger h-9 w-9 shrink-0"
                                                    >
                                                        <TrashIcon size={15} />
                                                    </button>
                                                )}
                                            </div>
                                        </div>
                                    </article>
                                );
                            })}
                        </div>
                    ) : (
                        <div className="overflow-x-auto border-t border-line">
                            <table className="w-full min-w-[1024px] text-sm">
                                <thead>
                                    <tr className="border-b border-line bg-ink-950/40">
                                        <th scope="col" className="th w-10 text-center">
                                            <input
                                                type="checkbox"
                                                onChange={selectAll}
                                                checked={selectedIds.size > 0 && selectedIds.size === paginatedEquipment.length}
                                                aria-label="Select all equipment on this page"
                                                className="h-4 w-4 cursor-pointer accent-ember-600"
                                            />
                                        </th>
                                        <th scope="col" className="th">ID</th>
                                        <th scope="col" className="th">Type</th>
                                        <th scope="col" className="th">Entity</th>
                                        <th scope="col" className="th">Facility</th>
                                        <th scope="col" className="th">Area</th>
                                        <th scope="col" className="th">Location</th>
                                        <th scope="col" className="th">PIC 1</th>
                                        <th scope="col" className="th">PIC 2</th>
                                        <th scope="col" className="th w-[136px] text-right">Actions</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-line">
                                    {paginatedEquipment.map((item) => {
                                        const expiry = getExpiryStatus(item);
                                        const typeClass = TYPE_TEXT_CLASS[item.type] ?? 'text-ink-300';
                                        const selected = selectedIds.has(item.id);
                                        return (
                                            <tr key={item.id} className={`transition-colors ${selected ? 'bg-ember-500/[0.06]' : 'hover:bg-ink-950/40'}`}>
                                                <td className="td text-center">
                                                    <input
                                                        type="checkbox"
                                                        checked={selected}
                                                        onChange={() => toggleSelect(item.id)}
                                                        aria-label={`Select ${item.no_id}`}
                                                        className="h-4 w-4 cursor-pointer accent-ember-600"
                                                    />
                                                </td>
                                                <td className="td">
                                                    <span className="id-pill">{item.no_id || '—'}</span>
                                                </td>
                                                <td className="td">
                                                    <div className="flex flex-col items-start gap-1">
                                                        <span className={`text-xs font-medium ${typeClass}`}>{item.type}</span>
                                                        {expiry && <StatusText tone={expiry.tone}>{expiry.label}</StatusText>}
                                                    </div>
                                                </td>
                                                <td className="td max-w-[190px] whitespace-normal break-words text-xs leading-snug text-ink-300">{item.entity || '—'}</td>
                                                <td className="td whitespace-normal break-words text-xs leading-snug text-ink-400">{item.facility || '—'}</td>
                                                <td className="td whitespace-normal break-words text-xs leading-snug text-ink-400">{item.area || '—'}</td>
                                                <td className="td max-w-[170px] whitespace-normal break-words text-xs font-medium leading-snug text-ink-200">{item.location || '—'}</td>
                                                <td className="td">
                                                    <div className="flex items-center gap-1.5">
                                                        <PicAvatar pic={item.pic_1} className="h-6 w-6 text-[10px]" />
                                                        <div className="relative">
                                                            <select
                                                                value={item.pic_1?.id || ''}
                                                                onChange={(e) => handleInlinePicChange(item.id, 'pic_1_id', e.target.value)}
                                                                aria-label={`PIC 1 for ${item.no_id}`}
                                                                className="select staff-inline-select text-xs"
                                                            >
                                                                <option value="">Unassigned</option>
                                                                {pics.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                                                            </select>
                                                            <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-ink-500"><ChevronDown /></span>
                                                        </div>
                                                    </div>
                                                </td>
                                                <td className="td">
                                                    <div className="flex items-center gap-1.5">
                                                        <PicAvatar pic={item.pic_2} className="h-6 w-6 text-[10px]" />
                                                        <div className="relative">
                                                            <select
                                                                value={item.pic_2?.id || ''}
                                                                onChange={(e) => handleInlinePicChange(item.id, 'pic_2_id', e.target.value)}
                                                                aria-label={`PIC 2 for ${item.no_id}`}
                                                                className="select staff-inline-select text-xs"
                                                            >
                                                                <option value="">Unassigned</option>
                                                                {pics.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                                                            </select>
                                                            <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-ink-500"><ChevronDown /></span>
                                                        </div>
                                                    </div>
                                                </td>
                                                <td className="td">
                                                    <div className="flex items-center justify-end gap-0.5">
                                                        <button
                                                            type="button"
                                                            onClick={() => handlePrintTag(item)}
                                                            title="Print ID tag"
                                                            aria-label={`Print ID tag for ${item.no_id}`}
                                                            className="icon-btn h-8 w-8"
                                                        >
                                                            <TagIcon size={14} />
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => handlePrint(item)}
                                                            title="Print checklist"
                                                            aria-label={`Print checklist for ${item.no_id}`}
                                                            className="icon-btn h-8 w-8"
                                                        >
                                                            <PrintIcon size={14} />
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => openEditSheet(item)}
                                                            title="Edit"
                                                            aria-label={`Edit ${item.no_id}`}
                                                            className="icon-btn h-8 w-8"
                                                        >
                                                            <EditIcon size={14} />
                                                        </button>
                                                        {userRole === 'admin' && (
                                                            <button
                                                                type="button"
                                                                onClick={() => handleDelete(item.id)}
                                                                title="Delete (Admin only)"
                                                                aria-label={`Delete ${item.no_id}`}
                                                                className="icon-btn-danger h-8 w-8"
                                                            >
                                                                <TrashIcon size={14} />
                                                            </button>
                                                        )}
                                                    </div>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    )}

                    {/* Pagination footer */}
                    {!loading && filteredEquipment.length > 0 && (
                        <div className="flex flex-col items-center justify-between gap-2 border-t border-line px-4 py-3 sm:flex-row sm:px-5">
                            <p className="text-[11px] tabular-nums text-ink-500">
                                Showing {rangeStart}–{rangeEnd} of {filteredEquipment.length}
                            </p>
                            <div className="flex items-center gap-1.5">
                                <button
                                    type="button"
                                    onClick={() => setCurrentPage(Math.max(1, safePage - 1))}
                                    disabled={safePage <= 1}
                                    aria-label="Previous page"
                                    title="Previous page"
                                    className="icon-btn h-9 w-9 disabled:cursor-not-allowed disabled:opacity-40"
                                >
                                    <ChevronLeftIcon size={16} />
                                </button>
                                <span className="min-w-[92px] px-1 text-center text-xs font-medium tabular-nums text-ink-400" aria-live="polite">
                                    Page {safePage} of {totalPages}
                                </span>
                                <button
                                    type="button"
                                    onClick={() => setCurrentPage(Math.min(totalPages, safePage + 1))}
                                    disabled={safePage >= totalPages}
                                    aria-label="Next page"
                                    title="Next page"
                                    className="icon-btn h-9 w-9 disabled:cursor-not-allowed disabled:opacity-40"
                                >
                                    <ChevronRightIcon size={16} />
                                </button>
                            </div>
                        </div>
                    )}
                </section>

                {/* ── Footer ── */}
                <footer className="px-2 pb-1 pt-3 text-center sm:pt-4">
                    <p className="text-xs text-ink-500">
                        © 2026 Dev : <a href="https://garyudo.my.id" target="_blank" rel="noopener noreferrer" className="staff-footer-link inline-flex min-h-[40px] items-center px-1 align-middle">Garyudo</a>
                    </p>
                </footer>
            </div>

            {/* --- Side/Bottom Sheet --- */}
            {isSheetOpen && (
                <>
                    <div
                        className="fixed inset-0 z-40 bg-black/55 backdrop-blur-sm"
                        onClick={closeSheet}
                        aria-hidden="true"
                    />
                    <div
                        className="fixed bottom-0 left-0 right-0 z-50 flex h-[92vh] animate-rise flex-col overflow-hidden rounded-t-2xl border border-line bg-ink-900 shadow-2xl shadow-black/30 md:bottom-0 md:left-auto md:right-0 md:top-0 md:h-full md:w-[480px] md:rounded-none md:border-y-0 md:border-r-0 md:border-l"
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="equipment-sheet-title"
                    >
                        {/* Sheet header */}
                        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-line px-4 py-4 sm:px-5">
                            <div className="min-w-0">
                                <p className="text-[11px] font-medium text-ink-500">
                                    {editingItem ? `Editing ${editingItem.no_id || 'equipment'}` : 'New equipment record'}
                                </p>
                                <h2 id="equipment-sheet-title" className="mt-0.5 text-lg font-semibold tracking-tight text-ink-100">
                                    {editingItem ? 'Edit Equipment' : 'Add Equipment'}
                                </h2>
                            </div>
                            <button type="button" onClick={closeSheet} aria-label="Close form" className="icon-btn h-9 w-9 shrink-0">
                                <XIcon size={18} />
                            </button>
                        </div>

                        {/* Sheet body */}
                        <div className="flex-1 overflow-y-auto px-4 py-5 sm:px-5">
                            <form id="equipment-form" onSubmit={handleSave} className="space-y-5">
                                {/* Identification */}
                                <div className="space-y-4">
                                    <h3 className="text-xs font-semibold text-ink-100">Identification</h3>
                                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                                        <div className="min-w-0">
                                            <label htmlFor="eq-no-id" className="field-label">Equipment ID *</label>
                                            <input id="eq-no-id" required type="text" name="no_id" value={formData.no_id} onChange={handleInputChange} className="input font-mono" placeholder="e.g. FA-001" />
                                        </div>
                                        <div className="min-w-0">
                                            <label htmlFor="eq-type" className="field-label">Equipment type *</label>
                                            <div className="relative">
                                                <select id="eq-type" required name="type" value={formData.type} onChange={handleInputChange} className="select pr-9">
                                                    <option value="Fire Alarm">Fire Alarm</option>
                                                    <option value="Fire Hydrant">Fire Hydrant</option>
                                                    <option value="Emergency Lamp">Emergency Lamp</option>
                                                    <option value="Fire Extinguisher">Fire Extinguisher</option>
                                                </select>
                                                <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-ink-500"><ChevronDown /></span>
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                {/* Location & placement */}
                                <div className="space-y-4 border-t border-line pt-5">
                                    <h3 className="text-xs font-semibold text-ink-100">Location &amp; placement</h3>
                                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                                        <div className="min-w-0">
                                            <label htmlFor="eq-entity" className="field-label">Entity *</label>
                                            <input id="eq-entity" required type="text" name="entity" value={formData.entity} onChange={handleInputChange} className="input" />
                                        </div>
                                        <div className="min-w-0">
                                            <label htmlFor="eq-facility" className="field-label">Facility *</label>
                                            <input id="eq-facility" required type="text" name="facility" value={formData.facility} onChange={handleInputChange} className="input" />
                                        </div>
                                        <div className="min-w-0">
                                            <label htmlFor="eq-area" className="field-label">Area *</label>
                                            <input id="eq-area" required type="text" name="area" value={formData.area} onChange={handleInputChange} className="input" />
                                        </div>
                                        <div className="min-w-0">
                                            <label htmlFor="eq-location" className="field-label">Location *</label>
                                            <input id="eq-location" required type="text" name="location" value={formData.location} onChange={handleInputChange} className="input" />
                                        </div>
                                    </div>

                                    {formData.type === 'Fire Alarm' && (
                                        <div>
                                            <label htmlFor="eq-zone" className="field-label">Zone</label>
                                            <input id="eq-zone" type="text" name="zone" value={formData.zone} onChange={handleInputChange} className="input" />
                                        </div>
                                    )}

                                    {formData.type === 'Fire Hydrant' && (
                                        <div>
                                            <label htmlFor="eq-placement" className="field-label">Placement</label>
                                            <input id="eq-placement" type="text" name="placement" value={formData.placement} onChange={handleInputChange} className="input" />
                                        </div>
                                    )}

                                    {formData.type === 'Fire Extinguisher' && (
                                        <div className="space-y-4 rounded-xl border border-line bg-ink-850/60 p-3.5">
                                            <div className="grid grid-cols-2 gap-3">
                                                <div className="min-w-0">
                                                    <label htmlFor="eq-ext-type" className="field-label">Extinguisher type</label>
                                                    <input id="eq-ext-type" type="text" name="extinguisher_type" value={formData.extinguisher_type} onChange={handleInputChange} className="input" placeholder="Powder, CO2…" />
                                                </div>
                                                <div className="min-w-0">
                                                    <label htmlFor="eq-weight" className="field-label">Weight (kg)</label>
                                                    <input id="eq-weight" type="number" step="0.1" name="weight_kg" value={formData.weight_kg} onChange={handleInputChange} className="input" />
                                                </div>
                                            </div>
                                            <div className="grid grid-cols-2 gap-3">
                                                <div className="min-w-0">
                                                    <label htmlFor="eq-start-date" className="field-label">Start date</label>
                                                    <input id="eq-start-date" type="date" name="start_date" value={formData.start_date} onChange={handleInputChange} className="input" />
                                                </div>
                                                <div className="min-w-0">
                                                    <label htmlFor="eq-expire-date" className="field-label">Expire date</label>
                                                    <input id="eq-expire-date" type="date" name="expire_date" value={formData.expire_date} onChange={handleInputChange} className="input" />
                                                </div>
                                            </div>
                                        </div>
                                    )}
                                </div>

                                {/* Personnel */}
                                <div className="space-y-4 border-t border-line pt-5">
                                    <h3 className="text-xs font-semibold text-ink-100">Assigned personnel</h3>
                                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                                        <div className="min-w-0">
                                            <label htmlFor="eq-pic1" className="field-label">Primary PIC</label>
                                            <div className="relative">
                                                <select id="eq-pic1" name="pic_1_id" value={formData.pic_1_id} onChange={handleInputChange} className="select pr-9">
                                                    <option value="">Unassigned</option>
                                                    {pics.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                                                </select>
                                                <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-ink-500"><ChevronDown /></span>
                                            </div>
                                        </div>
                                        <div className="min-w-0">
                                            <label htmlFor="eq-pic2" className="field-label">Secondary PIC</label>
                                            <div className="relative">
                                                <select id="eq-pic2" name="pic_2_id" value={formData.pic_2_id} onChange={handleInputChange} className="select pr-9">
                                                    <option value="">Unassigned</option>
                                                    {pics.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                                                </select>
                                                <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-ink-500"><ChevronDown /></span>
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                {/* Photos */}
                                <div className="space-y-3 border-t border-line pt-5">
                                    <div>
                                        <h3 className="text-xs font-semibold text-ink-100">Equipment photos</h3>
                                        {!editingItem && (
                                            <p className="mt-1 text-[11px] leading-relaxed text-ink-500">
                                                Save the equipment first to store uploaded photos. You can still pick a local preview now.
                                            </p>
                                        )}
                                    </div>
                                    <div className="grid grid-cols-2 gap-3">
                                        {([
                                            { slot: 'pic_1_photo' as const, label: 'Photo 1', value: formData.pic_1_photo },
                                            { slot: 'pic_2_photo' as const, label: 'Photo 2', value: formData.pic_2_photo },
                                        ]).map(({ slot, label, value }) => {
                                            const isUploading = uploadingPhoto?.slot === slot;
                                            const uploadsBusy = !!uploadingPhoto;
                                            return (
                                                <div key={slot} className="min-w-0">
                                                    <p className="mb-1.5 text-xs font-medium text-ink-400">{label}</p>
                                                    <div className="overflow-hidden rounded-xl border border-line bg-ink-850">
                                                        {value ? (
                                                            <ProtectedImage src={value} alt={label} className="h-28 w-full object-cover sm:h-32" />
                                                        ) : (
                                                            <div className="flex h-28 w-full flex-col items-center justify-center gap-1.5 text-ink-500 sm:h-32">
                                                                <CameraIcon size={20} />
                                                                <span className="text-[11px]">No photo</span>
                                                            </div>
                                                        )}
                                                        <label className={`flex min-h-[38px] items-center justify-center gap-1.5 border-t border-line px-2 py-2 text-[11px] font-medium transition-colors focus-within:ring-2 focus-within:ring-inset focus-within:ring-ember-500/50 ${
                                                            uploadsBusy
                                                                ? 'cursor-not-allowed text-ink-500'
                                                                : 'cursor-pointer text-ink-300 hover:bg-ink-800 hover:text-ink-100'
                                                        }`}>
                                                            <CameraIcon size={13} />
                                                            {isUploading ? 'Uploading…' : value ? 'Change photo' : 'Add photo'}
                                                            <input
                                                                type="file"
                                                                accept="image/*"
                                                                className="sr-only"
                                                                onChange={(e) => handleFormPhotoUpload(e, slot)}
                                                                disabled={uploadsBusy}
                                                            />
                                                        </label>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            </form>
                        </div>

                        {/* Sheet footer */}
                        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-line bg-ink-950 px-4 py-4 sm:px-5">
                            <button type="button" onClick={closeSheet} className="btn btn-ghost min-h-[42px] flex-1 px-4 py-2.5 text-sm sm:flex-none">
                                Cancel
                            </button>
                            <button type="submit" form="equipment-form" disabled={isSaving} className="btn btn-primary min-h-[42px] flex-[1.5] px-5 py-2.5 text-sm sm:flex-none disabled:opacity-50">
                                {isSaving ? 'Saving…' : 'Save Equipment'}
                            </button>
                        </div>
                    </div>
                </>
            )}

            {/* Modals */}
            <ConfirmModal state={confirmModal} onClose={() => setConfirmModal(null)} />
            <AlertModal state={alertModal} onClose={() => setAlertModal(null)} />
            <ImageModal
                imageUrl={previewImage?.url || null}
                title={previewImage?.title || 'Image Preview'}
                onClose={() => setPreviewImage(null)}
            />
            <ExportProgressOverlay
                state={liveExport}
                onCancel={exportProgress.cancel}
                onDismiss={exportProgress.dismiss}
            />
        </div>
    );
}
