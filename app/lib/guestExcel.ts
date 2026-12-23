import * as ExcelJS from 'exceljs';
import {
  COLORS,
  FONT_NAME,
  addKpiStrip,
  applyColumnWidths,
  applyPrintSetup,
  argb,
  boxBorder,
  colLetter,
  createWorkbook,
  downloadWorkbook,
  formatDateShort,
  formatTimestamp,
  line,
  mergeRow,
  solid,
  stripLabelFont,
  stripTextFont,
  styleTableHeader,
  writeBanner,
  writeInfoStrip,
  writeSectionBar,
} from './equipmentExcel';
import {
  EMPTY_PHOTO_ASSETS,
  collectPhotoUrls,
  createPhotoResolver,
  loadPhotoAssets,
  placePhoto,
  rowPhotoUrls,
  type ExcelPhotoAsset,
  type ExcelPhotoAssetMap,
  type PhotoBox,
  type PhotoPlacement,
  type PhotoResolver,
} from './excelPhotos';
import {
  exportRecordsDetail,
  reportExportPhotos,
  reportExportStage,
  throwIfExportAborted,
  type ExportProgressOptions,
} from './exportProgress';

/**
 * ExcelJS workbooks for the public guest inspection report page.
 *
 * Shares the banner, metadata strip, KPI strip, table header, print setup and
 * download helpers from `equipmentExcel.ts` so the guest workbook matches the
 * staff exports. Inspection tabs embed downscaled JPEG copies of inspection
 * photos (first photo as a table thumbnail, every photo on "Photo Evidence").
 *
 * Dynamically imported from the export click handler so ExcelJS stays out of
 * the initial page bundle.
 */

/* ------------------------------------------------------------------ */
/*  Public types                                                       */
/* ------------------------------------------------------------------ */

export type GuestExportTab = 'uninspected' | 'unsafe' | 'safe' | 'report';
export type InspectionExportTab = Exclude<GuestExportTab, 'uninspected'>;

export type GuestExportFilter = { label: string; value: string };

export type GuestEquipmentExportRow = {
  no_id: string;
  type: string;
  entity: string;
  facility: string;
  area: string;
  location: string;
  pic_1: string;
  pic_2: string;
};

export type GuestInspectionExportRow = {
  id: string;
  equipment_no_id: string;
  equipment_type: string;
  entity: string;
  facility: string;
  area: string;
  location: string;
  inspection_date: string;
  week: string;
  month_year: string;
  pic_1: string;
  pic_2: string;
  inspector_name: string;
  is_pass: boolean;
  is_refill?: boolean;
  capa_status: string;
  remarks: string;
  action_taken: string;
  photo_urls: readonly string[];
};

/** A photo that has been fetched and converted to JPEG (or failed to load). */
export type GuestPhotoAsset = ExcelPhotoAsset;

export type GuestPhotoAssetMap = ExcelPhotoAssetMap;

export type GuestExcelExportOptions = {
  tab: GuestExportTab;
  rows: readonly GuestEquipmentExportRow[] | readonly GuestInspectionExportRow[];
  filters?: readonly GuestExportFilter[];
  periodLabel: string;
  totalMasterlist?: number;
  generatedAt?: Date;
  filename?: string;
  photoAssets?: GuestPhotoAssetMap;
  onPhotoProgress?: (completed: number, total: number) => void;
} & ExportProgressOptions;

/* ------------------------------------------------------------------ */
/*  Constants                                                          */
/* ------------------------------------------------------------------ */

const HEADER_ROW = 5;
const FIRST_DATA_ROW = HEADER_ROW + 1;

const AMBER = 'B45309';
const EMERALD = '047857';

const EQUIPMENT_TYPE_ORDER = ['Fire Extinguisher', 'Fire Alarm', 'Fire Hydrant', 'Emergency Lamp'];

const TAB_LABELS: Record<GuestExportTab, string> = {
  uninspected: 'Uninspected Equipment',
  unsafe: 'Needs Attention',
  safe: 'Safe Conditions',
  report: 'Inspection Report',
};

const TAB_TITLES: Record<GuestExportTab, string> = {
  uninspected: 'UNINSPECTED EQUIPMENT  —  PENDING INSPECTION',
  unsafe: 'NEEDS ATTENTION  —  UNSAFE CONDITIONS',
  safe: 'SAFE CONDITIONS  —  PASSED INSPECTIONS',
  report: 'INSPECTION REPORT  —  ALL INSPECTION RESULTS',
};

const TAB_COLORS: Record<GuestExportTab, string> = {
  uninspected: AMBER,
  unsafe: COLORS.ember,
  safe: EMERALD,
  report: COLORS.inkSoft,
};

const SUMMARY_WIDTHS: readonly number[] = [27, 13, 12, 15, 12, 13, 13, 13];
const SUMMARY_LAST_COL = SUMMARY_WIDTHS.length;

const THUMBNAIL_BOX: PhotoBox = { width: 104, height: 68 };
const EVIDENCE_BOX: PhotoBox = { width: 190, height: 128 };
const THUMBNAIL_MIN_ROW_HEIGHT = 60; // points; fits a 68px thumbnail with padding
const EVIDENCE_ROW_HEIGHT = 104; // points; fits a 128px photo with padding

export const collectGuestPhotoUrls = collectPhotoUrls;
export const loadGuestPhotoAssets = loadPhotoAssets;


/* ------------------------------------------------------------------ */
/*  Small helpers                                                      */
/* ------------------------------------------------------------------ */

type Tone = 'success' | 'warn' | 'danger';
type KpiTone = 'default' | 'success' | 'warn' | 'danger' | 'soft';

function textOrNull(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text ? text : null;
}

function normalizeCapa(status: string | null | undefined): string {
  return String(status ?? '').trim().toUpperCase().replace(/\s+/g, '_');
}

function capaLabel(status: string | null | undefined): string {
  const normalized = normalizeCapa(status);
  return normalized === 'IN_PROGRESS' ? 'IN PROGRESS' : normalized;
}

function capaTone(status: string | null | undefined): Tone | null {
  const normalized = normalizeCapa(status);
  if (normalized === 'RESOLVED') return 'success';
  if (normalized === 'IN_PROGRESS') return 'warn';
  if (normalized === 'OPEN') return 'danger';
  return null;
}

function isOpenCapa(status: string | null | undefined): boolean {
  const normalized = normalizeCapa(status);
  return normalized === '' || normalized === 'OPEN';
}

function resultLabel(row: { is_pass: boolean; is_refill?: boolean }): string {
  if (!row.is_pass) return 'NEEDS ATTENTION';
  return row.is_refill ? 'PASS (REFILL)' : 'PASS';
}

function toUtcDate(value: unknown): Date | null {
  const text = String(value ?? '').trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date;
}

function dateCellValue(value: unknown): ExcelJS.CellValue {
  const date = toUtcDate(value);
  return date ?? textOrNull(value);
}

function prefixedStrip(label: string, value: string): ExcelJS.CellRichTextValue {
  return {
    richText: [
      { text: `${label}   `, font: stripLabelFont() },
      { text: value, font: stripTextFont() },
    ],
  };
}

function scopeText(filters?: readonly GuestExportFilter[]): string {
  const active = (filters ?? [])
    .map((filter) => ({ label: String(filter.label ?? '').trim(), value: String(filter.value ?? '').trim() }))
    .filter((filter) => filter.value !== '');
  return active.length > 0
    ? active.map((filter) => `${filter.label}: ${filter.value}`).join('   •   ')
    : 'All records';
}

function countText(count: number, noun = 'record'): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

function uniqueInOrder(values: readonly string[], preferred: readonly string[] = []): string[] {
  const present = new Set(values.filter(Boolean));
  const ordered: string[] = [];
  preferred.forEach((value) => {
    if (present.has(value)) {
      ordered.push(value);
      present.delete(value);
    }
  });
  return [...ordered, ...Array.from(present).sort((a, b) => a.localeCompare(b))];
}

function kpiColor(tone: KpiTone | undefined): string {
  switch (tone) {
    case 'success':
      return COLORS.successText;
    case 'warn':
      return COLORS.warnText;
    case 'danger':
      return COLORS.dangerText;
    case 'soft':
      return COLORS.muted;
    default:
      return COLORS.text;
  }
}

function toneStyle(tone: Tone): { fill: string; text: string } {
  switch (tone) {
    case 'success':
      return { fill: COLORS.successBg, text: COLORS.successText };
    case 'warn':
      return { fill: COLORS.warnBg, text: COLORS.warnText };
    case 'danger':
      return { fill: COLORS.dangerBg, text: COLORS.dangerText };
    default:
      return { fill: COLORS.zebra, text: COLORS.text };
  }
}

/* Photo loading/embedding helpers live in `excelPhotos.ts` (shared with staff exports). */

/* ------------------------------------------------------------------ */
/*  Shared worksheet building blocks                                   */
/* ------------------------------------------------------------------ */

type SheetKpi = { from: number; to: number; label: string; value: string; tone?: KpiTone };

function writeKpiRow(ws: ExcelJS.Worksheet, row: number, kpis: readonly SheetKpi[]): void {
  addKpiStrip(
    ws,
    row,
    kpis.map((kpi) => ({
      from: kpi.from,
      to: kpi.to,
      label: kpi.label,
      value: kpi.value,
      valueColor: kpiColor(kpi.tone),
    })),
  );
}

function finishSummarySheet(ws: ExcelJS.Worksheet, timestamp: Date): void {
  ws.views = [{ state: 'normal' }];
  applyPrintSetup(ws, {
    headerLeft: 'Guest Inspection Report',
    headerRight: `Summary  •  ${formatDateShort(timestamp)}`,
    footerLeft: 'Fire Safety System Hub  •  Guest inspection report  •  Summary',
  });
}

function writeSummaryHeader(ws: ExcelJS.Worksheet, row: number, labels: readonly string[]): void {
  labels.forEach((label, index) => {
    const cell = ws.getCell(row, index + 1);
    cell.value = label || null;
    cell.font = { name: FONT_NAME, size: 9.5, bold: true, color: { argb: argb(COLORS.text) } };
    cell.fill = solid(COLORS.headerSoft);
    cell.alignment = {
      vertical: 'middle',
      horizontal: index === 0 ? 'left' : 'center',
      indent: index === 0 ? 1 : 0,
      wrapText: true,
    };
    cell.border = {
      top: line('thin', COLORS.border),
      bottom: line('medium', COLORS.ember),
      left: line('thin', COLORS.border),
      right: line('thin', COLORS.border),
    };
  });
  ws.getRow(row).height = 28;
}

function writeSummaryRow(
  ws: ExcelJS.Worksheet,
  row: number,
  values: readonly (string | number | null)[],
  opts: { total?: boolean; striped?: boolean; numFmts?: readonly (string | undefined)[] } = {},
): void {
  const bg = opts.total ? COLORS.accentSoft : opts.striped ? COLORS.zebra : COLORS.white;
  for (let col = 1; col <= SUMMARY_LAST_COL; col++) {
    const raw = values[col - 1];
    const cell = ws.getCell(row, col);
    cell.value = raw ?? null;
    cell.font = {
      name: FONT_NAME,
      size: 10,
      bold: !!opts.total || col === 1,
      color: { argb: argb(col === 1 || opts.total ? COLORS.text : COLORS.textSoft) },
    };
    cell.fill = solid(bg);
    cell.alignment = { vertical: 'middle', horizontal: col === 1 ? 'left' : 'right', indent: 1 };
    cell.border = opts.total
      ? { ...boxBorder(COLORS.border), top: line('medium', COLORS.ember) }
      : {
          bottom: line('thin', COLORS.borderSoft),
          left: line('thin', COLORS.borderSoft),
          right: line('thin', COLORS.borderSoft),
        };
    const fmt = opts.numFmts?.[col - 1];
    if (fmt && typeof raw === 'number') cell.numFmt = fmt;
  }
  ws.getRow(row).height = 21;
}

function writeSummaryNotes(
  ws: ExcelJS.Worksheet,
  startRow: number,
  notes: ReadonlyArray<readonly [string, string]>,
): number {
  let row = startRow;
  const approxChars = 88;
  notes.forEach(([label, description], index) => {
    const bg = index % 2 === 0 ? COLORS.white : COLORS.zebra;
    const labelCell = ws.getCell(row, 1);
    labelCell.value = label;
    labelCell.font = { name: FONT_NAME, size: 9.5, bold: true, color: { argb: argb(COLORS.text) } };
    labelCell.fill = solid(bg);
    labelCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1, wrapText: true };
    labelCell.border = { bottom: line('thin', COLORS.borderSoft) };
    mergeRow(ws, row, 2, SUMMARY_LAST_COL, description, {
      fill: bg,
      font: { name: FONT_NAME, size: 9.5, color: { argb: argb(COLORS.textSoft) } },
      alignment: { vertical: 'middle', horizontal: 'left', indent: 1, wrapText: true },
      border: { bottom: line('thin', COLORS.borderSoft) },
    });
    ws.getRow(row).height = Math.max(22, Math.ceil(description.length / approxChars) * 13 + 8);
    row += 1;
  });
  return row;
}

/* ------------------------------------------------------------------ */
/*  Generic data sheet writer (table + optional photo column)          */
/* ------------------------------------------------------------------ */

type DataColumn<T> = {
  header: string;
  width: number;
  value: (row: T, index: number) => ExcelJS.CellValue;
  align?: 'left' | 'center' | 'right';
  bold?: boolean;
  wrap?: boolean;
  numFmt?: string;
  tone?: (row: T) => Tone | null;
};

type DataPhotoColumn<T> = {
  column: number;
  box: PhotoBox;
  minRowHeight: number;
  url: (row: T) => string | null;
  emptyText: string;
  unavailableText: string;
  resolve: PhotoResolver;
};

type DataSheetConfig<T> = {
  workbook: ExcelJS.Workbook;
  sheetName: string;
  tabColor: string;
  title: string;
  scopeLine: string;
  kpis: readonly SheetKpi[];
  columns: readonly DataColumn<T>[];
  rows: readonly T[];
  emptyMessage: string;
  headerLeft: string;
  headerRight: string;
  footerLeft: string;
  photo?: DataPhotoColumn<T>;
  styleCell?: (cell: ExcelJS.Cell, row: T, columnIndex: number) => void;
};

function writeDataSheet<T>(config: DataSheetConfig<T>): ExcelJS.Worksheet {
  const { columns, rows, photo } = config;
  const LAST = columns.length;
  const ws = config.workbook.addWorksheet(config.sheetName, {
    properties: { tabColor: { argb: argb(config.tabColor) } },
  });
  applyColumnWidths(
    ws,
    columns.map((col) => col.width),
  );
  writeBanner(ws, LAST, config.title);
  writeInfoStrip(ws, 3, LAST, prefixedStrip('EXPORT', config.scopeLine));
  writeKpiRow(ws, 4, config.kpis);

  ws.getRow(HEADER_ROW).height = 32;
  columns.forEach((col, index) => {
    const cell = ws.getCell(HEADER_ROW, index + 1);
    cell.value = col.header;
    styleTableHeader(cell, 'medium', COLORS.ember);
  });

  if (rows.length === 0) {
    mergeRow(ws, FIRST_DATA_ROW, 1, LAST, config.emptyMessage, {
      height: 30,
      fill: COLORS.zebra,
      font: { name: FONT_NAME, size: 10, italic: true, color: { argb: argb(COLORS.muted) } },
      alignment: { vertical: 'middle', horizontal: 'center' },
      border: { bottom: line('thin', COLORS.borderSoft) },
    });
  } else {
    const rowBorder = boxBorder(COLORS.borderSoft);
    const whiteFill = solid(COLORS.white);
    const zebraFill = solid(COLORS.zebra);
    rows.forEach((row, rowIndex) => {
      const r = FIRST_DATA_ROW + rowIndex;
      const fill = rowIndex % 2 === 1 ? zebraFill : whiteFill;
      let lines = 1;
      columns.forEach((col, colIndex) => {
        const cell = ws.getCell(r, colIndex + 1);
        const value = col.value(row, rowIndex);
        cell.value = value;
        cell.fill = fill;
        cell.border = rowBorder;
        cell.font = {
          name: FONT_NAME,
          size: 10,
          bold: !!col.bold,
          color: { argb: argb(COLORS.text) },
        };
        cell.alignment = {
          vertical: col.wrap ? 'top' : 'middle',
          horizontal: col.align ?? 'left',
          wrapText: !!col.wrap,
        };
        if (col.numFmt && (typeof value === 'number' || value instanceof Date)) {
          cell.numFmt = col.numFmt;
        }
        const tone = col.tone?.(row) ?? null;
        if (tone) {
          const style = toneStyle(tone);
          cell.fill = solid(style.fill);
          cell.font = { name: FONT_NAME, size: 10, bold: true, color: { argb: argb(style.text) } };
        }
        config.styleCell?.(cell, row, colIndex);
        if (col.wrap && typeof value === 'string' && !tone) {
          const approxChars = Math.max(8, Math.floor(col.width * 1.05));
          lines = Math.max(lines, Math.min(6, Math.ceil(value.length / approxChars)));
        }
      });

      let height = Math.max(20, lines * 13 + 7);
      let placement: PhotoPlacement | null = null;
      if (photo) {
        const photoCell = ws.getCell(r, photo.column);
        const url = photo.url(row);
        placement = url ? photo.resolve(url, photo.box) : null;
        if (placement) {
          height = Math.max(height, photo.minRowHeight);
          photoCell.alignment = { vertical: 'middle', horizontal: 'center' };
        } else {
          photoCell.value = url ? photo.unavailableText : photo.emptyText;
          photoCell.font = { name: FONT_NAME, size: 9, italic: true, color: { argb: argb(COLORS.muted) } };
          photoCell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
        }
      }

      ws.getRow(r).height = height;
      if (photo && placement) {
        placePhoto(ws, placement, photo.column, r, columns[photo.column - 1].width, height);
      }
    });

    const lastRow = FIRST_DATA_ROW + rows.length - 1;
    ws.autoFilter = `A${HEADER_ROW}:${colLetter(LAST)}${lastRow}`;
  }

  ws.views = [{ state: 'frozen', xSplit: 2, ySplit: HEADER_ROW, topLeftCell: `C${FIRST_DATA_ROW}` }];
  applyPrintSetup(ws, {
    printTitlesRow: `${HEADER_ROW}:${HEADER_ROW}`,
    headerLeft: config.headerLeft,
    headerRight: config.headerRight,
    footerLeft: config.footerLeft,
  });
  return ws;
}

/* ------------------------------------------------------------------ */
/*  Shared breakdown stats                                             */
/* ------------------------------------------------------------------ */

type UninspectedBreakdown = {
  label: string;
  total: number;
  missingPic1: number;
  missingPic2: number;
  bothAssigned: number;
};

type UninspectedStats = {
  total: number;
  missingPic1: number;
  missingPic2: number;
  bothAssigned: number;
  byType: UninspectedBreakdown[];
  byEntity: UninspectedBreakdown[];
  totals: UninspectedBreakdown;
};

function summarizeUninspected(rows: readonly GuestEquipmentExportRow[]): UninspectedStats {
  const byType = new Map<string, UninspectedBreakdown>();
  const byEntity = new Map<string, UninspectedBreakdown>();
  const add = (map: Map<string, UninspectedBreakdown>, label: string, row: GuestEquipmentExportRow) => {
    const entry = map.get(label) ?? { label, total: 0, missingPic1: 0, missingPic2: 0, bothAssigned: 0 };
    entry.total += 1;
    const hasPic1 = !!textOrNull(row.pic_1);
    const hasPic2 = !!textOrNull(row.pic_2);
    if (!hasPic1) entry.missingPic1 += 1;
    if (!hasPic2) entry.missingPic2 += 1;
    if (hasPic1 && hasPic2) entry.bothAssigned += 1;
    map.set(label, entry);
  };

  rows.forEach((row) => {
    add(byType, textOrNull(row.type) ?? 'Unspecified', row);
    add(byEntity, textOrNull(row.entity) ?? '—', row);
  });

  const typeOrder = uniqueInOrder(Array.from(byType.keys()), EQUIPMENT_TYPE_ORDER);
  const entities = Array.from(byEntity.values()).sort(
    (a, b) => b.total - a.total || a.label.localeCompare(b.label),
  );
  const missingPic1 = rows.filter((row) => !textOrNull(row.pic_1)).length;
  const missingPic2 = rows.filter((row) => !textOrNull(row.pic_2)).length;
  const bothAssigned = rows.filter((row) => textOrNull(row.pic_1) && textOrNull(row.pic_2)).length;

  return {
    total: rows.length,
    missingPic1,
    missingPic2,
    bothAssigned,
    byType: typeOrder.map((label) => byType.get(label)!),
    byEntity: entities,
    totals: { label: 'TOTAL', total: rows.length, missingPic1, missingPic2, bothAssigned },
  };
}

type InspectionBreakdown = {
  label: string;
  total: number;
  pass: number;
  attention: number;
  photos: number;
  openCapa: number;
};

type InspectionStats = {
  total: number;
  pass: number;
  attention: number;
  photos: number;
  openCapa: number;
  inProgress: number;
  resolved: number;
  withPhotos: number;
  refillPasses: number;
  byType: InspectionBreakdown[];
  byEntity: InspectionBreakdown[];
  totals: InspectionBreakdown;
};

function summarizeInspections(rows: readonly GuestInspectionExportRow[]): InspectionStats {
  const byType = new Map<string, InspectionBreakdown>();
  const byEntity = new Map<string, InspectionBreakdown>();
  let pass = 0;
  let attention = 0;
  let photos = 0;
  let openCapa = 0;
  let inProgress = 0;
  let resolved = 0;
  let withPhotos = 0;
  let refillPasses = 0;

  const add = (map: Map<string, InspectionBreakdown>, label: string, row: GuestInspectionExportRow, photoCount: number) => {
    const entry = map.get(label) ?? { label, total: 0, pass: 0, attention: 0, photos: 0, openCapa: 0 };
    entry.total += 1;
    if (row.is_pass) entry.pass += 1;
    else {
      entry.attention += 1;
      if (isOpenCapa(row.capa_status)) entry.openCapa += 1;
    }
    entry.photos += photoCount;
    map.set(label, entry);
  };

  rows.forEach((row) => {
    const photoCount = rowPhotoUrls(row).length;
    if (row.is_pass) {
      pass += 1;
      if (row.is_refill) refillPasses += 1;
    } else {
      attention += 1;
      const capa = normalizeCapa(row.capa_status);
      if (isOpenCapa(capa)) openCapa += 1;
      else if (capa === 'IN_PROGRESS') inProgress += 1;
      else if (capa === 'RESOLVED') resolved += 1;
    }
    photos += photoCount;
    if (photoCount > 0) withPhotos += 1;
    add(byType, textOrNull(row.equipment_type) ?? 'Unspecified', row, photoCount);
    add(byEntity, textOrNull(row.entity) ?? '—', row, photoCount);
  });

  const typeOrder = uniqueInOrder(Array.from(byType.keys()), EQUIPMENT_TYPE_ORDER);
  const entities = Array.from(byEntity.values()).sort(
    (a, b) => b.total - a.total || a.label.localeCompare(b.label),
  );

  return {
    total: rows.length,
    pass,
    attention,
    photos,
    openCapa,
    inProgress,
    resolved,
    withPhotos,
    refillPasses,
    byType: typeOrder.map((label) => byType.get(label)!),
    byEntity: entities,
    totals: { label: 'TOTAL', total: rows.length, pass, attention, photos, openCapa },
  };
}

/* ------------------------------------------------------------------ */
/*  Summary sheet                                                      */
/* ------------------------------------------------------------------ */

function uninspectedBreakdownValues(item: UninspectedBreakdown, grandTotal: number): Array<string | number> {
  const total = item.total;
  return [
    item.label,
    total,
    item.missingPic1,
    item.missingPic2,
    total > 0 ? (total - item.missingPic1) / total : 0,
    total > 0 ? (total - item.missingPic2) / total : 0,
    grandTotal > 0 ? total / grandTotal : 0,
    item.bothAssigned,
  ];
}

function writeUninspectedBreakdown(
  ws: ExcelJS.Worksheet,
  startRow: number,
  sectionTitle: string,
  firstHeader: string,
  items: readonly UninspectedBreakdown[],
  totals: UninspectedBreakdown,
  emptyMessage: string,
): number {
  let row = startRow;
  writeSectionBar(ws, row, 1, SUMMARY_LAST_COL, sectionTitle);
  row += 1;
  writeSummaryHeader(ws, row, [
    firstHeader,
    'Uninspected',
    'Missing PIC 1',
    'Missing PIC 2',
    'PIC 1 Coverage',
    'PIC 2 Coverage',
    'Share of Total',
    'Both PICs Set',
  ]);
  row += 1;
  if (items.length === 0) {
    mergeRow(ws, row, 1, SUMMARY_LAST_COL, emptyMessage, {
      height: 22,
      fill: COLORS.zebra,
      font: { name: FONT_NAME, size: 9.5, italic: true, color: { argb: argb(COLORS.muted) } },
      alignment: { vertical: 'middle', horizontal: 'center' },
      border: { bottom: line('thin', COLORS.borderSoft) },
    });
    row += 1;
  } else {
    const grandTotal = totals.total;
    items.forEach((item, index) => {
      writeSummaryRow(ws, row, uninspectedBreakdownValues(item, grandTotal), {
        striped: index % 2 === 1,
        numFmts: [undefined, undefined, undefined, undefined, '0%', '0%', '0%', undefined],
      });
      row += 1;
    });
  }
  writeSummaryRow(ws, row, uninspectedBreakdownValues(totals, totals.total), {
    total: true,
    numFmts: [undefined, undefined, undefined, undefined, '0%', '0%', '0%', undefined],
  });
  return row + 1;
}

function writeUninspectedSummarySheet(
  workbook: ExcelJS.Workbook,
  options: GuestExcelExportOptions,
  rows: readonly GuestEquipmentExportRow[],
  timestamp: Date,
): void {
  const stats = summarizeUninspected(rows);
  const ws = workbook.addWorksheet('Summary', {
    properties: { tabColor: { argb: argb(COLORS.inkSoft) } },
  });
  applyColumnWidths(ws, SUMMARY_WIDTHS);

  const scopeLine = `Generated ${formatTimestamp(timestamp)}   •   Period: ${options.periodLabel}   •   ${scopeText(options.filters)}   •   ${countText(rows.length, 'item')}`;
  writeBanner(ws, SUMMARY_LAST_COL, 'INSPECTION REPORT SUMMARY');
  writeInfoStrip(ws, 3, SUMMARY_LAST_COL, prefixedStrip('REPORT', scopeLine));
  writeKpiRow(ws, 4, [
    { from: 1, to: 2, label: 'UNINSPECTED', value: String(stats.total), tone: stats.total > 0 ? 'warn' : 'success' },
    { from: 3, to: 4, label: 'MISSING PIC 1', value: String(stats.missingPic1), tone: stats.missingPic1 > 0 ? 'warn' : 'soft' },
    { from: 5, to: 6, label: 'MISSING PIC 2', value: String(stats.missingPic2), tone: stats.missingPic2 > 0 ? 'warn' : 'soft' },
    {
      from: 7,
      to: 8,
      label: 'EQUIPMENT IN SCOPE',
      value: String(options.totalMasterlist ?? stats.total),
      tone: 'default',
    },
  ]);

  let row = 5;
  row = writeUninspectedBreakdown(
    ws,
    row,
    'BY EQUIPMENT TYPE  —  PENDING INSPECTIONS',
    'Equipment Type',
    stats.byType,
    stats.totals,
    'No equipment to summarise.',
  );
  row += 1;
  row = writeUninspectedBreakdown(
    ws,
    row,
    'BY ENTITY  —  PENDING INSPECTIONS',
    'Entity',
    stats.byEntity,
    stats.totals,
    'No entity data to summarise.',
  );
  row += 1;

  writeSectionBar(ws, row, 1, SUMMARY_LAST_COL, 'HOW TO READ THIS SUMMARY');
  row += 1;
  writeSummaryNotes(ws, row, [
    [
      'Export scope',
      `Active view: Uninspected Equipment. Period: ${options.periodLabel}; ${scopeText(options.filters)}. Includes every filtered record (${countText(rows.length, 'item')}), not only the rows visible on one page.`,
    ],
    ['Uninspected', 'Masterlist equipment in scope that has no inspection record for the selected period.'],
    [
      'PIC 1 / PIC 2',
      'Coverage is the share of uninspected equipment with a PIC assigned. Both PICs Set counts items that have both PIC 1 and PIC 2 assigned.',
    ],
    ['Data sheet', 'The "Uninspected Equipment" sheet lists every filtered item with full equipment and PIC details.'],
  ]);

  finishSummarySheet(ws, timestamp);
}

function inspectionBreakdownValues(item: InspectionBreakdown, grandTotal: number): Array<string | number> {
  return [
    item.label,
    item.total,
    item.pass,
    item.attention,
    item.total > 0 ? item.pass / item.total : 0,
    grandTotal > 0 ? item.total / grandTotal : 0,
    item.photos,
    item.openCapa,
  ];
}

function writeInspectionBreakdown(
  ws: ExcelJS.Worksheet,
  startRow: number,
  sectionTitle: string,
  firstHeader: string,
  items: readonly InspectionBreakdown[],
  totals: InspectionBreakdown,
  emptyMessage: string,
): number {
  let row = startRow;
  const numFmts = [undefined, undefined, undefined, undefined, '0%', '0%', undefined, undefined];
  writeSectionBar(ws, row, 1, SUMMARY_LAST_COL, sectionTitle);
  row += 1;
  writeSummaryHeader(ws, row, [
    firstHeader,
    'Inspections',
    'PASS',
    'Needs Attention',
    'Pass Rate',
    'Share of Total',
    'Photos',
    'Open CAPA',
  ]);
  row += 1;
  if (items.length === 0) {
    mergeRow(ws, row, 1, SUMMARY_LAST_COL, emptyMessage, {
      height: 22,
      fill: COLORS.zebra,
      font: { name: FONT_NAME, size: 9.5, italic: true, color: { argb: argb(COLORS.muted) } },
      alignment: { vertical: 'middle', horizontal: 'center' },
      border: { bottom: line('thin', COLORS.borderSoft) },
    });
    row += 1;
  } else {
    const grandTotal = totals.total;
    items.forEach((item, index) => {
      writeSummaryRow(ws, row, inspectionBreakdownValues(item, grandTotal), {
        striped: index % 2 === 1,
        numFmts,
      });
      row += 1;
    });
  }
  writeSummaryRow(ws, row, inspectionBreakdownValues(totals, totals.total), { total: true, numFmts });
  return row + 1;
}

function inspectionSummaryKpis(tab: InspectionExportTab, stats: InspectionStats): SheetKpi[] {
  if (tab === 'unsafe') {
    return [
      { from: 1, to: 2, label: 'NEEDS ATTENTION', value: String(stats.total), tone: stats.total > 0 ? 'danger' : 'success' },
      { from: 3, to: 4, label: 'OPEN / NO CAPA', value: String(stats.openCapa), tone: stats.openCapa > 0 ? 'danger' : 'soft' },
      { from: 5, to: 6, label: 'IN PROGRESS', value: String(stats.inProgress), tone: stats.inProgress > 0 ? 'warn' : 'soft' },
      { from: 7, to: 8, label: 'RESOLVED', value: String(stats.resolved), tone: stats.resolved > 0 ? 'success' : 'soft' },
    ];
  }
  if (tab === 'safe') {
    return [
      { from: 1, to: 2, label: 'SAFE CONDITIONS', value: String(stats.total), tone: stats.total > 0 ? 'success' : 'soft' },
      { from: 3, to: 4, label: 'REFILL PASS', value: String(stats.refillPasses), tone: 'default' },
      { from: 5, to: 6, label: 'WITH PHOTOS', value: String(stats.withPhotos), tone: 'default' },
      { from: 7, to: 8, label: 'TOTAL PHOTOS', value: String(stats.photos), tone: 'default' },
    ];
  }
  return [
    { from: 1, to: 2, label: 'TOTAL INSPECTIONS', value: String(stats.total), tone: 'default' },
    { from: 3, to: 4, label: 'PASS', value: String(stats.pass), tone: stats.pass > 0 ? 'success' : 'soft' },
    { from: 5, to: 6, label: 'NEEDS ATTENTION', value: String(stats.attention), tone: stats.attention > 0 ? 'danger' : 'soft' },
    { from: 7, to: 8, label: 'TOTAL PHOTOS', value: String(stats.photos), tone: 'default' },
  ];
}

function writeInspectionSummarySheet(
  workbook: ExcelJS.Workbook,
  options: GuestExcelExportOptions,
  tab: InspectionExportTab,
  rows: readonly GuestInspectionExportRow[],
  timestamp: Date,
): void {
  const stats = summarizeInspections(rows);
  const label = TAB_LABELS[tab];
  const ws = workbook.addWorksheet('Summary', {
    properties: { tabColor: { argb: argb(COLORS.inkSoft) } },
  });
  applyColumnWidths(ws, SUMMARY_WIDTHS);

  const scopeLine = `Generated ${formatTimestamp(timestamp)}   •   Period: ${options.periodLabel}   •   ${scopeText(options.filters)}   •   ${countText(rows.length)}`;
  writeBanner(ws, SUMMARY_LAST_COL, 'INSPECTION REPORT SUMMARY');
  writeInfoStrip(ws, 3, SUMMARY_LAST_COL, prefixedStrip('REPORT', scopeLine));
  writeKpiRow(ws, 4, inspectionSummaryKpis(tab, stats));

  let row = 5;
  row = writeInspectionBreakdown(
    ws,
    row,
    `BY EQUIPMENT TYPE  —  ${label.toUpperCase()}`,
    'Equipment Type',
    stats.byType,
    stats.totals,
    'No inspection records to summarise.',
  );
  row += 1;
  row = writeInspectionBreakdown(
    ws,
    row,
    'BY ENTITY',
    'Entity',
    stats.byEntity,
    stats.totals,
    'No entity data to summarise.',
  );
  row += 1;

  writeSectionBar(ws, row, 1, SUMMARY_LAST_COL, 'HOW TO READ THIS SUMMARY');
  row += 1;
  const photosNote =
    stats.photos > 0
      ? `Photo column shows the first attached photo for each record. The "Photo Evidence" sheet lists all ${countText(stats.photos, 'attached photo')}. Photos are embedded as JPEG copies of the original uploads.`
      : 'No inspection photos are attached to the records in this view.';
  writeSummaryNotes(ws, row, [
    [
      'Export scope',
      `Active view: ${label}. Period: ${options.periodLabel}; ${scopeText(options.filters)}. Includes every filtered record (${countText(rows.length)}), not only the rows visible on one page.`,
    ],
    [
      'Result',
      'PASS means the inspection checklist passed. PASS (REFILL) marks a pass where the unit was not due for refill. NEEDS ATTENTION means at least one check failed.',
    ],
    [
      'CAPA Status',
      'OPEN needs action, IN PROGRESS is being fixed, RESOLVED is verified as fixed. Blank means no CAPA (improvement) record has been raised yet. Open CAPA counts needs-attention records with status OPEN or no CAPA record.',
    ],
    ['Photos', photosNote],
    ['Data sheet', `The "${label}" sheet lists every filtered record with full inspection details, including remarks, action taken and the first photo.`],
  ]);

  finishSummarySheet(ws, timestamp);
}

/* ------------------------------------------------------------------ */
/*  Data sheets                                                        */
/* ------------------------------------------------------------------ */

const UNINSPECTED_DATA_COLUMNS: readonly DataColumn<GuestEquipmentExportRow>[] = [
  { header: 'No.', width: 6, value: (_row, index) => index + 1, align: 'center' },
  { header: 'Equipment ID', width: 16, value: (row) => textOrNull(row.no_id), bold: true },
  { header: 'Type', width: 19, value: (row) => textOrNull(row.type) },
  { header: 'Entity', width: 22, value: (row) => textOrNull(row.entity), wrap: true },
  { header: 'Facility', width: 18, value: (row) => textOrNull(row.facility), wrap: true },
  { header: 'Area', width: 16, value: (row) => textOrNull(row.area), wrap: true },
  { header: 'Location', width: 24, value: (row) => textOrNull(row.location), wrap: true },
  { header: 'PIC 1', width: 18, value: (row) => textOrNull(row.pic_1) },
  { header: 'PIC 2', width: 18, value: (row) => textOrNull(row.pic_2) },
  {
    header: 'Status',
    width: 15,
    value: () => 'Not inspected',
    align: 'center',
    bold: true,
    tone: () => 'warn',
  },
];

function writeUninspectedDataSheet(
  workbook: ExcelJS.Workbook,
  options: GuestExcelExportOptions,
  rows: readonly GuestEquipmentExportRow[],
  timestamp: Date,
): void {
  const stats = summarizeUninspected(rows);
  const scopeLine = `Exported ${formatTimestamp(timestamp)}   •   Period: ${options.periodLabel}   •   ${scopeText(options.filters)}   •   ${countText(rows.length, 'item')}`;
  writeDataSheet<GuestEquipmentExportRow>({
    workbook,
    sheetName: TAB_LABELS.uninspected,
    tabColor: TAB_COLORS.uninspected,
    title: TAB_TITLES.uninspected,
    scopeLine,
    kpis: [
      { from: 1, to: 3, label: 'UNINSPECTED ITEMS', value: String(rows.length), tone: rows.length > 0 ? 'warn' : 'success' },
      { from: 4, to: 6, label: 'MISSING PIC 1', value: String(stats.missingPic1), tone: stats.missingPic1 > 0 ? 'warn' : 'soft' },
      { from: 7, to: 10, label: 'MISSING PIC 2', value: String(stats.missingPic2), tone: stats.missingPic2 > 0 ? 'warn' : 'soft' },
    ],
    columns: UNINSPECTED_DATA_COLUMNS,
    rows,
    emptyMessage: 'All equipment in scope has been inspected. No pending items.',
    headerLeft: 'Guest Inspection Report',
    headerRight: `Uninspected Equipment  •  ${formatDateShort(timestamp)}`,
    footerLeft: 'Fire Safety System Hub  •  Guest inspection report  •  Uninspected equipment',
  });
}

const INSPECTION_PHOTO_COL = 18;

const INSPECTION_DATA_COLUMNS: readonly DataColumn<GuestInspectionExportRow>[] = [
  { header: 'No.', width: 6, value: (_row, index) => index + 1, align: 'center' },
  { header: 'Equipment ID', width: 16, value: (row) => textOrNull(row.equipment_no_id), bold: true },
  { header: 'Type', width: 19, value: (row) => textOrNull(row.equipment_type) },
  { header: 'Entity', width: 22, value: (row) => textOrNull(row.entity), wrap: true },
  { header: 'Facility', width: 18, value: (row) => textOrNull(row.facility), wrap: true },
  { header: 'Area', width: 16, value: (row) => textOrNull(row.area), wrap: true },
  { header: 'Location', width: 22, value: (row) => textOrNull(row.location), wrap: true },
  {
    header: 'Inspection Date',
    width: 13,
    value: (row) => dateCellValue(row.inspection_date),
    align: 'center',
    numFmt: 'yyyy-mm-dd',
  },
  { header: 'Week', width: 9, value: (row) => textOrNull(row.week), align: 'center' },
  { header: 'Month / Year', width: 11, value: (row) => textOrNull(row.month_year), align: 'center' },
  { header: 'PIC 1', width: 17, value: (row) => textOrNull(row.pic_1) },
  { header: 'PIC 2', width: 17, value: (row) => textOrNull(row.pic_2) },
  { header: 'Inspector', width: 19, value: (row) => textOrNull(row.inspector_name) },
  {
    header: 'Result',
    width: 18,
    value: (row) => resultLabel(row),
    bold: true,
    tone: (row) => (row.is_pass ? 'success' : 'danger'),
  },
  {
    header: 'CAPA Status',
    width: 13,
    value: (row) => textOrNull(capaLabel(row.capa_status)),
    align: 'center',
    bold: true,
    tone: (row) => capaTone(row.capa_status),
  },
  { header: 'Remarks', width: 30, value: (row) => textOrNull(row.remarks), wrap: true },
  { header: 'Action Taken', width: 28, value: (row) => textOrNull(row.action_taken), wrap: true },
  { header: 'Photo', width: 19, value: () => null, align: 'center' },
];

function writeInspectionDataSheet(
  workbook: ExcelJS.Workbook,
  options: GuestExcelExportOptions,
  tab: InspectionExportTab,
  rows: readonly GuestInspectionExportRow[],
  timestamp: Date,
  photoAssets: GuestPhotoAssetMap,
  resolvePhoto: PhotoResolver,
): void {
  const stats = summarizeInspections(rows);
  const totalPhotos = rows.reduce((sum, row) => sum + rowPhotoUrls(row).length, 0);
  const loadedPhotos = rows.reduce(
    (sum, row) => sum + rowPhotoUrls(row).filter((url) => !!photoAssets.get(url)?.dataUrl).length,
    0,
  );
  const missingPhotos = totalPhotos - loadedPhotos;
  const photoKpiValue =
    totalPhotos === 0
      ? '0'
      : missingPhotos > 0
        ? `${loadedPhotos} of ${totalPhotos}`
        : String(loadedPhotos);
  const scopeLine = `Exported ${formatTimestamp(timestamp)}   •   Period: ${options.periodLabel}   •   ${scopeText(options.filters)}   •   ${countText(rows.length)}`;

  writeDataSheet<GuestInspectionExportRow>({
    workbook,
    sheetName: TAB_LABELS[tab],
    tabColor: TAB_COLORS[tab],
    title: TAB_TITLES[tab],
    scopeLine,
    kpis: [
      { from: 1, to: 4, label: 'RECORDS', value: String(rows.length), tone: 'default' },
      { from: 5, to: 8, label: 'PASS', value: String(stats.pass), tone: stats.pass > 0 ? 'success' : 'soft' },
      { from: 9, to: 12, label: 'NEEDS ATTENTION', value: String(stats.attention), tone: stats.attention > 0 ? 'danger' : 'soft' },
      { from: 13, to: 18, label: 'PHOTOS EMBEDDED', value: photoKpiValue, tone: missingPhotos > 0 ? 'warn' : 'default' },
    ],
    columns: INSPECTION_DATA_COLUMNS,
    rows,
    emptyMessage: 'No inspection records match the current filters.',
    headerLeft: 'Guest Inspection Report',
    headerRight: `${TAB_LABELS[tab]}  •  ${formatDateShort(timestamp)}`,
    footerLeft: `Fire Safety System Hub  •  Guest inspection report  •  ${TAB_LABELS[tab]}`,
    photo: {
      column: INSPECTION_PHOTO_COL,
      box: THUMBNAIL_BOX,
      minRowHeight: THUMBNAIL_MIN_ROW_HEIGHT,
      url: (row) => rowPhotoUrls(row)[0] ?? null,
      emptyText: 'No photo',
      unavailableText: 'Photo unavailable',
      resolve: resolvePhoto,
    },
  });
}

/* ------------------------------------------------------------------ */
/*  Photo Evidence sheet                                               */
/* ------------------------------------------------------------------ */

const EVIDENCE_PHOTO_COL = 12;

type EvidenceRow = {
  no: number;
  equipment_no_id: string;
  equipment_type: string;
  inspection_date: string;
  week: string;
  result: string;
  is_pass: boolean;
  capa_status: string;
  inspector_name: string;
  entity: string;
  facility: string;
  photoIndex: number;
  photoCount: number;
  url: string;
};

const EVIDENCE_COLUMNS: readonly DataColumn<EvidenceRow>[] = [
  { header: 'No.', width: 6, value: (row) => row.no, align: 'center' },
  { header: 'Equipment ID', width: 16, value: (row) => textOrNull(row.equipment_no_id), bold: true },
  { header: 'Type', width: 19, value: (row) => textOrNull(row.equipment_type) },
  {
    header: 'Inspection Date',
    width: 13,
    value: (row) => dateCellValue(row.inspection_date),
    align: 'center',
    numFmt: 'yyyy-mm-dd',
  },
  { header: 'Week', width: 9, value: (row) => textOrNull(row.week), align: 'center' },
  {
    header: 'Result',
    width: 18,
    value: (row) => row.result,
    bold: true,
    tone: (row) => (row.is_pass ? 'success' : 'danger'),
  },
  {
    header: 'CAPA Status',
    width: 13,
    value: (row) => textOrNull(capaLabel(row.capa_status)),
    align: 'center',
    bold: true,
    tone: (row) => capaTone(row.capa_status),
  },
  { header: 'Inspector', width: 19, value: (row) => textOrNull(row.inspector_name) },
  { header: 'Entity', width: 22, value: (row) => textOrNull(row.entity), wrap: true },
  { header: 'Facility', width: 18, value: (row) => textOrNull(row.facility), wrap: true },
  {
    header: 'Photo #',
    width: 10,
    value: (row) => (row.photoCount > 1 ? `${row.photoIndex} of ${row.photoCount}` : '1'),
    align: 'center',
  },
  { header: 'Photo', width: 29, value: () => null },
];

function buildEvidenceRows(rows: readonly GuestInspectionExportRow[]): EvidenceRow[] {
  const evidence: EvidenceRow[] = [];
  rows.forEach((row) => {
    const urls = rowPhotoUrls(row);
    urls.forEach((url, index) => {
      evidence.push({
        no: evidence.length + 1,
        equipment_no_id: row.equipment_no_id,
        equipment_type: row.equipment_type,
        inspection_date: row.inspection_date,
        week: row.week,
        result: resultLabel(row),
        is_pass: row.is_pass,
        capa_status: row.capa_status,
        inspector_name: row.inspector_name,
        entity: row.entity,
        facility: row.facility,
        photoIndex: index + 1,
        photoCount: urls.length,
        url,
      });
    });
  });
  return evidence;
}

function writePhotoEvidenceSheet(
  workbook: ExcelJS.Workbook,
  options: GuestExcelExportOptions,
  rows: readonly GuestInspectionExportRow[],
  timestamp: Date,
  photoAssets: GuestPhotoAssetMap,
  resolvePhoto: PhotoResolver,
): void {
  const evidenceRows = buildEvidenceRows(rows);
  const inspectionsWithPhotos = rows.filter((row) => rowPhotoUrls(row).length > 0).length;
  const loadedCount = evidenceRows.filter((row) => !!photoAssets.get(row.url)?.dataUrl).length;
  const unavailableCount = evidenceRows.length - loadedCount;
  const scopeLine = `Exported ${formatTimestamp(timestamp)}   •   ${countText(evidenceRows.length, 'photo')} from ${countText(inspectionsWithPhotos, 'inspection')}   •   ${loadedCount} embedded, ${unavailableCount} unavailable   •   Period: ${options.periodLabel}`;

  writeDataSheet<EvidenceRow>({
    workbook,
    sheetName: 'Photo Evidence',
    tabColor: COLORS.inkSoft,
    title: 'PHOTO EVIDENCE  —  INSPECTION PHOTOS',
    scopeLine,
    kpis: [
      { from: 1, to: 3, label: 'PHOTOS', value: String(evidenceRows.length), tone: 'default' },
      {
        from: 4,
        to: 6,
        label: 'EMBEDDED',
        value: String(loadedCount),
        tone: loadedCount > 0 ? (unavailableCount > 0 ? 'warn' : 'success') : 'soft',
      },
      { from: 7, to: 9, label: 'INSPECTIONS WITH PHOTOS', value: String(inspectionsWithPhotos), tone: 'default' },
      { from: 10, to: 12, label: 'UNAVAILABLE', value: String(unavailableCount), tone: unavailableCount > 0 ? 'danger' : 'soft' },
    ],
    columns: EVIDENCE_COLUMNS,
    rows: evidenceRows,
    emptyMessage: 'No inspection photos are attached to these records.',
    headerLeft: 'Guest Inspection Report',
    headerRight: `Photo Evidence  •  ${formatDateShort(timestamp)}`,
    footerLeft: 'Fire Safety System Hub  •  Guest inspection report  •  Photo evidence',
    photo: {
      column: EVIDENCE_PHOTO_COL,
      box: EVIDENCE_BOX,
      minRowHeight: EVIDENCE_ROW_HEIGHT,
      url: (row) => row.url,
      emptyText: 'No photo',
      unavailableText: 'Could not be loaded',
      resolve: resolvePhoto,
    },
  });
}

/* ------------------------------------------------------------------ */
/*  Workbook builders                                                  */
/* ------------------------------------------------------------------ */

/** Builds the guest workbook synchronously from already-prepared photo assets. */
export function buildGuestExcelWorkbook(options: GuestExcelExportOptions): ExcelJS.Workbook {
  const timestamp = options.generatedAt ?? new Date();
  const photoAssets = options.photoAssets ?? EMPTY_PHOTO_ASSETS;
  const workbook = createWorkbook(
    'Guest Inspection Report Export',
    `${TAB_LABELS[options.tab]} — Guest Inspection Report`,
    `Filtered guest inspection report export for the ${TAB_LABELS[options.tab]} view, including embedded inspection photos when available.`,
    timestamp,
  );

  if (options.tab === 'uninspected') {
    const rows = options.rows as readonly GuestEquipmentExportRow[];
    // Summary first so it opens as the leading sheet in the workbook.
    writeUninspectedSummarySheet(workbook, options, rows, timestamp);
    writeUninspectedDataSheet(workbook, options, rows, timestamp);
    return workbook;
  }

  const tab = options.tab as InspectionExportTab;
  const rows = options.rows as readonly GuestInspectionExportRow[];
  const resolvePhoto = createPhotoResolver(workbook, photoAssets);
  const hasPhotos = collectGuestPhotoUrls(rows).length > 0;

  writeInspectionSummarySheet(workbook, options, tab, rows, timestamp);
  writeInspectionDataSheet(workbook, options, tab, rows, timestamp, photoAssets, resolvePhoto);
  if (hasPhotos) {
    writePhotoEvidenceSheet(workbook, options, rows, timestamp, photoAssets, resolvePhoto);
  }
  return workbook;
}

/** Builds the download filename, e.g. `inspection-safe-12-2026-week2.xlsx`. */
export function guestExcelFilename(tab: GuestExportTab, selectedMonth: string, selectedWeek: string): string {
  const parts = ['inspection', tab];
  if (selectedMonth) parts.push(selectedMonth.replace(/\//g, '-'));
  if (selectedWeek) parts.push(selectedWeek.replace(/\s+/g, '').toLowerCase());
  return `${parts.join('-')}.xlsx`;
}

/**
 * Full browser export flow: fetch and convert inspection photos (when the
 * active tab has any), build the workbook, then trigger the download.
 */
export async function exportGuestExcel(options: GuestExcelExportOptions): Promise<void> {
  const { onProgress, signal } = options;
  throwIfExportAborted(signal);
  const timestamp = options.generatedAt ?? new Date();
  const inspectionRows =
    options.tab === 'uninspected' ? [] : (options.rows as readonly GuestInspectionExportRow[]);
  const urls = collectGuestPhotoUrls(inspectionRows);
  await reportExportStage(onProgress, 'preparing', exportRecordsDetail(options.rows.length));
  throwIfExportAborted(signal);
  const photoAssets =
    options.photoAssets ??
    (urls.length > 0
      ? await loadGuestPhotoAssets(
          urls,
          (completed, total) => {
            options.onPhotoProgress?.(completed, total);
            reportExportPhotos(onProgress, completed, total);
          },
          signal,
        )
      : EMPTY_PHOTO_ASSETS);
  throwIfExportAborted(signal);
  await reportExportStage(
    onProgress,
    'building',
    urls.length > 0 ? 'Writing summary, report and embedded photos' : 'Writing summary and data sheets',
    urls.length > 0 ? 80 : 58,
  );
  throwIfExportAborted(signal);

  const workbook = buildGuestExcelWorkbook({ ...options, generatedAt: timestamp, photoAssets });
  const filename = textOrNull(options.filename) ?? guestExcelFilename(options.tab, '', '');
  await downloadWorkbook(workbook, filename, { onProgress, signal });
}
