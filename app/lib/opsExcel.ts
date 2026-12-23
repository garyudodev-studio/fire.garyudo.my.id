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
  type KpiBlock,
} from './equipmentExcel';
import {
  EMPTY_PHOTO_ASSETS,
  collectPhotoUrls,
  createPhotoResolver,
  loadPhotoAssets,
  placePhoto,
  rowPhotoUrls,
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
 * ExcelJS workbooks for the staff inspection/report pages (Inspections,
 * Reports, Improvements, PIC directory). Shares the masterlist export's
 * banner, metadata strip, KPI strip, table header, print setup and download
 * helpers so every downloaded workbook looks like one family.
 *
 * Dynamically imported from click handlers so ExcelJS stays out of the
 * initial page bundles.
 */

export type ExportFilter = { label: string; value: string };

export type UninspectedEquipmentExportRow = {
  no_id: string;
  type: string;
  entity: string;
  facility: string;
  area: string;
  location: string;
  pic_1: string;
  pic_2: string;
};

const HEADER_ROW = 5;
const FIRST_DATA_ROW = HEADER_ROW + 1;
const AMBER = 'B45309';
const EQUIPMENT_TYPE_ORDER = ['Fire Extinguisher', 'Fire Alarm', 'Fire Hydrant', 'Emergency Lamp'];

type Tone = 'success' | 'warn' | 'danger';
type KpiTone = Tone | 'default' | 'soft';

type ExportKpi = {
  from: number;
  to: number;
  label: string;
  value: string;
  tone?: KpiTone;
};

type ExportColumn<T> = {
  header: string;
  width: number;
  value: (row: T, index: number) => ExcelJS.CellValue;
  align?: 'left' | 'center' | 'right';
  numFmt?: string;
  wrap?: boolean;
  bold?: boolean;
  tone?: (row: T) => Tone | null | undefined;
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

/* ------------------------------------------------------------------ */
/*  Small helpers                                                      */
/* ------------------------------------------------------------------ */

function textOrNull(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text ? text : null;
}

/**
 * Parses the leading YYYY-MM-DD of a date string into a UTC Date so the
 * workbook shows a native Excel date (timezone-safe, no day shift).
 */
function toUtcDate(value: unknown): Date | null {
  const text = String(value ?? '').trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date;
}

function dateCellValue(value: unknown): ExcelJS.CellValue {
  const date = toUtcDate(value);
  if (date) return date;
  return textOrNull(value);
}

function capaLabel(status: string): string {
  const normalized = String(status || '').trim().toUpperCase();
  if (!normalized) return '';
  if (normalized === 'IN_PROGRESS' || normalized === 'IN PROGRESS') return 'IN PROGRESS';
  return normalized;
}

function capaTone(status: string): Tone | null {
  const normalized = String(status || '').trim().toUpperCase();
  if (normalized === 'RESOLVED') return 'success';
  if (normalized === 'IN_PROGRESS' || normalized === 'IN PROGRESS') return 'warn';
  if (normalized === 'OPEN') return 'danger';
  return null;
}

function isPassResult(result: string): boolean {
  return String(result || '').trim().toUpperCase().startsWith('PASS');
}

function daysBetweenUtc(fromIso: string, toDate: Date): number | null {
  const from = toUtcDate(fromIso);
  if (!from) return null;
  const to = Date.UTC(toDate.getFullYear(), toDate.getMonth(), toDate.getDate());
  return Math.floor((to - from.getTime()) / 86_400_000);
}

function scopeText(filters?: readonly ExportFilter[]): string {
  const active = (filters ?? []).filter((filter) => String(filter.value ?? '').trim() !== '');
  return active.length > 0
    ? active.map((filter) => `${filter.label}: ${filter.value}`).join('   •   ')
    : 'All records';
}

function countText(count: number, totalRecords?: number | string, noun = 'record'): string {
  if (typeof totalRecords === 'string') {
    noun = totalRecords;
    totalRecords = undefined;
  }
  const label = `${count} ${noun}${count === 1 ? '' : 's'}`;
  if (totalRecords !== undefined && totalRecords > count) {
    return `${count} of ${totalRecords} ${noun}${totalRecords === 1 ? '' : 's'}`;
  }
  return label;
}

function prefixedStrip(label: string, value: string): ExcelJS.CellRichTextValue {
  return {
    richText: [
      { text: `${label}   `, font: stripLabelFont() },
      { text: value, font: stripTextFont() },
    ],
  };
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
      return COLORS.textSoft;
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
  }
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

/* ------------------------------------------------------------------ */
/*  Shared data sheet + summary building blocks                        */
/* ------------------------------------------------------------------ */

type DataSheetOptions<T> = {
  sheetName: string;
  tabColor: string;
  title: string;
  scopeLine: string;
  kpis: readonly ExportKpi[];
  columns: readonly ExportColumn<T>[];
  rows: readonly T[];
  emptyMessage: string;
  emptyTone?: 'success' | 'neutral';
  photo?: DataPhotoColumn<T>;
  headerLeft: string;
  headerRight: string;
  footerLeft: string;
  timestamp: Date;
};

function writeDataSheet<T>(workbook: ExcelJS.Workbook, options: DataSheetOptions<T>): void {
  const { columns, rows } = options;
  const LAST = columns.length;
  const ws = workbook.addWorksheet(options.sheetName, {
    properties: { tabColor: { argb: argb(options.tabColor) } },
  });
  applyColumnWidths(ws, columns.map((col) => col.width));
  writeBanner(ws, LAST, options.title);
  writeInfoStrip(ws, 3, LAST, prefixedStrip('EXPORT', options.scopeLine));
  const kpiBlocks: KpiBlock[] = options.kpis.map((kpi) => ({
    from: kpi.from,
    to: kpi.to,
    label: kpi.label,
    value: kpi.value,
    valueColor: kpiColor(kpi.tone),
  }));
  addKpiStrip(ws, 4, kpiBlocks);

  ws.getRow(HEADER_ROW).height = 32;
  columns.forEach((col, index) => {
    const cell = ws.getCell(HEADER_ROW, index + 1);
    cell.value = col.header;
    styleTableHeader(cell, 'medium', COLORS.ember);
  });

  if (rows.length === 0) {
    const success = options.emptyTone === 'success';
    mergeRow(ws, FIRST_DATA_ROW, 1, LAST, options.emptyMessage, {
      height: 32,
      fill: success ? COLORS.successBg : COLORS.zebra,
      font: {
        name: FONT_NAME,
        size: 10,
        bold: success,
        italic: !success,
        color: { argb: argb(success ? COLORS.successText : COLORS.muted) },
      },
      alignment: { vertical: 'middle', horizontal: 'center' },
    });
  } else {
    const rowBorder = boxBorder(COLORS.borderSoft);
    rows.forEach((row, rowIndex) => {
      const r = FIRST_DATA_ROW + rowIndex;
      const fill = rowIndex % 2 === 1 ? solid(COLORS.zebra) : solid(COLORS.white);
      let lines = 1;
      columns.forEach((col, colIdx) => {
        const cell = ws.getCell(r, colIdx + 1);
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
        } else if (col.wrap && typeof value === 'string') {
          const approxChars = Math.max(8, Math.floor(col.width * 1.05));
          lines = Math.max(lines, Math.min(6, Math.ceil(value.length / approxChars)));
        }
      });

      let height = Math.max(20, lines * 13 + 7);
      let placement: PhotoPlacement | null = null;
      if (options.photo) {
        const photoCell = ws.getCell(r, options.photo.column);
        const url = options.photo.url(row);
        placement = url ? options.photo.resolve(url, options.photo.box) : null;
        if (placement) {
          height = Math.max(height, options.photo.minRowHeight);
          photoCell.alignment = { vertical: 'middle', horizontal: 'center' };
        } else {
          photoCell.value = url ? options.photo.unavailableText : options.photo.emptyText;
          photoCell.font = { name: FONT_NAME, size: 9, italic: true, color: { argb: argb(COLORS.muted) } };
          photoCell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
        }
      }

      ws.getRow(r).height = height;
      if (options.photo && placement) {
        placePhoto(ws, placement, options.photo.column, r, columns[options.photo.column - 1].width, height);
      }
    });
    const lastRow = FIRST_DATA_ROW + rows.length - 1;
    ws.autoFilter = `A${HEADER_ROW}:${colLetter(LAST)}${lastRow}`;
  }

  ws.views = [{ state: 'frozen', xSplit: 2, ySplit: HEADER_ROW, topLeftCell: `C${FIRST_DATA_ROW}` }];
  applyPrintSetup(ws, {
    printTitlesRow: `${HEADER_ROW}:${HEADER_ROW}`,
    headerLeft: options.headerLeft,
    headerRight: options.headerRight,
    footerLeft: options.footerLeft,
  });
}

type SummarySheetOptions = {
  sheetName: string;
  tabColor: string;
  title: string;
  scopeLine: string;
  widths: readonly number[];
  headerLeft: string;
  headerRight: string;
  footerLeft: string;
  timestamp: Date;
};

function startSummarySheet(workbook: ExcelJS.Workbook, options: SummarySheetOptions): { ws: ExcelJS.Worksheet; lastCol: number; startRow: number } {
  const LAST = options.widths.length;
  const ws = workbook.addWorksheet(options.sheetName, {
    properties: { tabColor: { argb: argb(options.tabColor) } },
  });
  applyColumnWidths(ws, options.widths);
  writeBanner(ws, LAST, options.title);
  writeInfoStrip(ws, 3, LAST, prefixedStrip('REPORT', options.scopeLine));
  return { ws, lastCol: LAST, startRow: 5 };
}

function finishSummarySheet(ws: ExcelJS.Worksheet, options: SummarySheetOptions): void {
  ws.views = [{ state: 'normal' }];
  applyPrintSetup(ws, {
    headerLeft: options.headerLeft,
    headerRight: options.headerRight,
    footerLeft: options.footerLeft,
  });
}

function writeKpiRow(ws: ExcelJS.Worksheet, row: number, kpis: readonly ExportKpi[]): void {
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

function writeSummaryHeader(ws: ExcelJS.Worksheet, row: number, labels: readonly string[]): void {
  labels.forEach((label, index) => {
    const cell = ws.getCell(row, index + 1);
    cell.value = label;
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
  ws.getRow(row).height = 26;
}

function writeSummaryRow(
  ws: ExcelJS.Worksheet,
  row: number,
  values: readonly ExcelJS.CellValue[],
  opts: { total?: boolean; striped?: boolean; numFmts?: readonly (string | undefined)[]; widths?: number } = {},
): void {
  const colCount = opts.widths ?? values.length;
  const bg = opts.total ? COLORS.accentSoft : opts.striped ? COLORS.zebra : COLORS.white;
  values.forEach((value, index) => {
    const cell = ws.getCell(row, index + 1);
    cell.value = value;
    cell.font = {
      name: FONT_NAME,
      size: 10,
      bold: !!opts.total || index === 0,
      color: { argb: argb(index === 0 || opts.total ? COLORS.text : COLORS.textSoft) },
    };
    cell.fill = solid(bg);
    cell.alignment = { vertical: 'middle', horizontal: index === 0 ? 'left' : 'right', indent: 1 };
    cell.border = opts.total
      ? { ...boxBorder(COLORS.border), top: line('medium', COLORS.ember) }
      : {
          bottom: line('thin', COLORS.borderSoft),
          left: line('thin', COLORS.borderSoft),
          right: line('thin', COLORS.borderSoft),
        };
    const fmt = opts.numFmts?.[index];
    if (fmt && (typeof value === 'number' || value instanceof Date)) {
      cell.numFmt = fmt;
    }
  });
  // Fill remaining cells of a narrow table so the section keeps one visual width.
  for (let index = values.length; index < colCount; index++) {
    ws.getCell(row, index + 1).fill = solid(bg);
  }
  ws.getRow(row).height = 21;
}

function writeSummaryNotes(ws: ExcelJS.Worksheet, startRow: number, lastCol: number, notes: ReadonlyArray<readonly [string, string]>): number {
  let row = startRow;
  notes.forEach(([label, description], index) => {
    const bg = index % 2 === 0 ? COLORS.white : COLORS.zebra;
    const labelCell = ws.getCell(row, 1);
    labelCell.value = label;
    labelCell.font = { name: FONT_NAME, size: 9.5, bold: true, color: { argb: argb(COLORS.text) } };
    labelCell.fill = solid(bg);
    labelCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    labelCell.border = { bottom: line('thin', COLORS.borderSoft) };
    mergeRow(ws, row, 2, lastCol, description, {
      fill: bg,
      font: { name: FONT_NAME, size: 9.5, color: { argb: argb(COLORS.textSoft) } },
      alignment: { vertical: 'middle', horizontal: 'left', indent: 1, wrapText: true },
      border: { bottom: line('thin', COLORS.borderSoft) },
    });
    ws.getRow(row).height = Math.max(22, Math.ceil(description.length / 88) * 13 + 8);
    row += 1;
  });
  return row;
}

/* ------------------------------------------------------------------ */
/*  Shared uninspected equipment sheet + coverage helpers              */
/* ------------------------------------------------------------------ */

const UNINSPECTED_COLUMNS: readonly ExportColumn<UninspectedEquipmentExportRow>[] = [
  { header: 'No.', width: 6, value: (_row, index) => index + 1, align: 'center' },
  { header: 'Equipment ID', width: 16, value: (row) => textOrNull(row.no_id), bold: true },
  { header: 'Type', width: 19, value: (row) => textOrNull(row.type) },
  { header: 'Entity', width: 22, value: (row) => textOrNull(row.entity), wrap: true },
  { header: 'Facility', width: 18, value: (row) => textOrNull(row.facility), wrap: true },
  { header: 'Area', width: 16, value: (row) => textOrNull(row.area), wrap: true },
  { header: 'Location', width: 24, value: (row) => textOrNull(row.location), wrap: true },
  { header: 'PIC 1', width: 18, value: (row) => textOrNull(row.pic_1) },
  { header: 'PIC 2', width: 18, value: (row) => textOrNull(row.pic_2) },
];

function uninspectedKpis(rows: readonly UninspectedEquipmentExportRow[]): ExportKpi[] {
  const missingPic1 = rows.filter((row) => !textOrNull(row.pic_1)).length;
  const missingPic2 = rows.filter((row) => !textOrNull(row.pic_2)).length;
  return [
    { from: 1, to: 3, label: 'NOT INSPECTED', value: String(rows.length), tone: rows.length > 0 ? 'warn' : 'success' },
    { from: 4, to: 6, label: 'MISSING PIC 1', value: String(missingPic1), tone: missingPic1 > 0 ? 'warn' : 'soft' },
    { from: 7, to: 9, label: 'MISSING PIC 2', value: String(missingPic2), tone: missingPic2 > 0 ? 'warn' : 'soft' },
  ];
}

function writeUninspectedSheet(
  workbook: ExcelJS.Workbook,
  rows: readonly UninspectedEquipmentExportRow[],
  filters: readonly ExportFilter[] | undefined,
  totalMasterlist: number | undefined,
  timestamp: Date,
  headerLeft: string,
): void {
  writeDataSheet(workbook, {
    sheetName: 'Uninspected Equipment',
    tabColor: AMBER,
    title: 'UNINSPECTED EQUIPMENT  —  PENDING INSPECTION',
    scopeLine: `Exported ${formatTimestamp(timestamp)}   •   ${scopeText(filters)}   •   ${countText(rows.length, totalMasterlist, 'item')}`,
    kpis: uninspectedKpis(rows),
    columns: UNINSPECTED_COLUMNS,
    rows,
    emptyMessage: 'All equipment in scope has been inspected. No pending items.',
    emptyTone: 'success',
    headerLeft,
    headerRight: `Uninspected equipment  •  ${formatDateShort(timestamp)}`,
    footerLeft: 'Fire Safety System Hub  •  Uninspected equipment',
    timestamp,
  });
}

/* ------------------------------------------------------------------ */
/*  1. Inspections page — inspection logs workbook                     */
/* ------------------------------------------------------------------ */

export const INSPECTION_LOGS_EXPORT_FILENAME = 'inspection_logs_export.xlsx';

export type InspectionLogExportRow = {
  no_id: string;
  type: string;
  entity: string;
  facility: string;
  area: string;
  location: string;
  inspection_date: string;
  week: string;
  month_year: string;
  inspector_name: string;
  result: string;
  capa_status: string;
  remarks: string;
  action_taken: string;
  photo_urls?: readonly string[];
};

export type InspectionLogsExportOptions = {
  rows: readonly InspectionLogExportRow[];
  uninspected: readonly UninspectedEquipmentExportRow[];
  filters?: readonly ExportFilter[];
  totalRecords?: number;
  totalMasterlist?: number;
  generatedAt?: Date;
  photoAssets?: ExcelPhotoAssetMap;
  onPhotoProgress?: (completed: number, total: number) => void;
} & ExportProgressOptions;

const THUMBNAIL_BOX: PhotoBox = { width: 104, height: 68 };
const EVIDENCE_BOX: PhotoBox = { width: 190, height: 128 };
const THUMBNAIL_MIN_ROW_HEIGHT = 60; // points; fits a 68px thumbnail with padding
const EVIDENCE_ROW_HEIGHT = 104; // points; fits a 128px photo with padding

const LOG_PHOTO_COL = 16;

const LOG_COLUMNS: readonly ExportColumn<InspectionLogExportRow>[] = [
  { header: 'No.', width: 6, value: (_row, index) => index + 1, align: 'center' },
  { header: 'Equipment ID', width: 16, value: (row) => textOrNull(row.no_id), bold: true },
  { header: 'Type', width: 19, value: (row) => textOrNull(row.type) },
  { header: 'Entity', width: 22, value: (row) => textOrNull(row.entity), wrap: true },
  { header: 'Facility', width: 18, value: (row) => textOrNull(row.facility), wrap: true },
  { header: 'Area', width: 16, value: (row) => textOrNull(row.area), wrap: true },
  { header: 'Location', width: 22, value: (row) => textOrNull(row.location), wrap: true },
  { header: 'Inspection Date', width: 13, value: (row) => dateCellValue(row.inspection_date), align: 'center', numFmt: 'yyyy-mm-dd' },
  { header: 'Week', width: 9, value: (row) => textOrNull(row.week), align: 'center' },
  { header: 'Month / Year', width: 11, value: (row) => textOrNull(row.month_year), align: 'center' },
  { header: 'Inspector', width: 19, value: (row) => textOrNull(row.inspector_name) },
  {
    header: 'Result',
    width: 18,
    value: (row) => textOrNull(row.result),
    bold: true,
    tone: (row) => (isPassResult(row.result) ? 'success' : 'danger'),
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

type LogBreakdown = { label: string; total: number; pass: number; attention: number; photos: number; openCapa: number };

type LogTotals = { total: number; pass: number; attention: number; photos: number; openCapa: number };

type LogStats = {
  total: number;
  pass: number;
  attention: number;
  open: number;
  inProgress: number;
  resolved: number;
  unsafe: number;
  photos: number;
  withPhotos: number;
  byType: LogBreakdown[];
  byEntity: LogBreakdown[];
  totals: LogTotals;
};

function isOpenCapaRow(row: { result: string; capa_status: string }): boolean {
  if (isPassResult(row.result)) return false;
  const status = capaLabel(row.capa_status);
  return status === '' || status === 'OPEN';
}

function summarizeLogs(rows: readonly InspectionLogExportRow[]): LogStats {
  const byType = new Map<string, LogBreakdown>();
  const byEntity = new Map<string, LogBreakdown>();
  const add = (map: Map<string, LogBreakdown>, label: string, row: InspectionLogExportRow, pass: boolean, photoCount: number) => {
    const entry = map.get(label) ?? { label, total: 0, pass: 0, attention: 0, photos: 0, openCapa: 0 };
    entry.total += 1;
    if (pass) {
      entry.pass += 1;
    } else {
      entry.attention += 1;
      if (isOpenCapaRow(row)) entry.openCapa += 1;
    }
    entry.photos += photoCount;
    map.set(label, entry);
  };

  let pass = 0;
  let attention = 0;
  let open = 0;
  let inProgress = 0;
  let resolved = 0;
  let photos = 0;
  let withPhotos = 0;

  rows.forEach((row) => {
    const passRow = isPassResult(row.result);
    const photoCount = rowPhotoUrls(row).length;
    if (passRow) {
      pass += 1;
    } else {
      attention += 1;
      const status = capaLabel(row.capa_status);
      if (status === '' || status === 'OPEN') open += 1;
      else if (status === 'IN PROGRESS') inProgress += 1;
      else if (status === 'RESOLVED') resolved += 1;
    }
    photos += photoCount;
    if (photoCount > 0) withPhotos += 1;
    add(byType, textOrNull(row.type) || 'Unspecified', row, passRow, photoCount);
    add(byEntity, textOrNull(row.entity) || '—', row, passRow, photoCount);
  });

  const typeOrder = uniqueInOrder(Array.from(byType.keys()), EQUIPMENT_TYPE_ORDER);
  const orderedTypes = typeOrder.map((label) => byType.get(label)!);
  const entities = Array.from(byEntity.values()).sort(
    (a, b) => b.total - a.total || a.label.localeCompare(b.label),
  );
  const total = rows.length;

  return {
    total,
    pass,
    attention,
    open,
    inProgress,
    resolved,
    unsafe: attention,
    photos,
    withPhotos,
    byType: orderedTypes,
    byEntity: entities,
    totals: { total, pass, attention, photos, openCapa: open },
  };
}

function photoKpiForRows(
  rows: readonly { photo_urls?: readonly string[] }[],
  assets: ExcelPhotoAssetMap,
): { value: string; tone: KpiTone } {
  const total = rows.reduce((sum, row) => sum + rowPhotoUrls(row).length, 0);
  const loaded = rows.reduce(
    (sum, row) => sum + rowPhotoUrls(row).filter((url) => !!assets.get(url)?.dataUrl).length,
    0,
  );
  const missing = total - loaded;
  return {
    value: total === 0 ? '0' : missing > 0 ? `${loaded} of ${total}` : String(loaded),
    tone: missing > 0 ? 'warn' : 'default',
  };
}

function writeInspectionBreakdownTable(
  ws: ExcelJS.Worksheet,
  row: number,
  sectionTitle: string,
  firstHeader: string,
  items: readonly LogBreakdown[],
  totals: LogTotals,
  emptyMessage: string,
): number {
  const numFmts = [undefined, undefined, undefined, undefined, '0%', '0%', undefined, undefined];
  const values = (label: string, item: LogTotals & { pass?: number; attention?: number; openCapa?: number }): Array<string | number> => [
    label,
    item.total,
    item.pass ?? 0,
    item.attention ?? 0,
    item.total > 0 ? (item.pass ?? 0) / item.total : 0,
    totals.total > 0 ? item.total / totals.total : 0,
    item.photos,
    item.openCapa ?? 0,
  ];
  writeSectionBar(ws, row, 1, 8, sectionTitle);
  row += 1;
  writeSummaryHeader(ws, row, [firstHeader, 'Inspections', 'PASS', 'Needs Attention', 'Pass Rate', 'Share of Total', 'Photos', 'Open CAPA']);
  row += 1;
  if (items.length === 0) {
    mergeRow(ws, row, 1, 8, emptyMessage, {
      height: 22,
      fill: COLORS.zebra,
      font: { name: FONT_NAME, size: 9.5, italic: true, color: { argb: argb(COLORS.muted) } },
      alignment: { vertical: 'middle', horizontal: 'center' },
      border: { bottom: line('thin', COLORS.borderSoft) },
    });
    row += 1;
  } else {
    items.forEach((item, index) => {
      writeSummaryRow(ws, row, values(item.label, item), { striped: index % 2 === 1, numFmts });
      row += 1;
    });
  }
  writeSummaryRow(ws, row, values('TOTAL', totals), { total: true, numFmts });
  return row + 1;
}

function writeLogSummarySheet(
  workbook: ExcelJS.Workbook,
  options: InspectionLogsExportOptions,
  stats: LogStats,
  timestamp: Date,
): void {
  const summaryOptions: SummarySheetOptions = {
    sheetName: 'Summary',
    tabColor: COLORS.inkSoft,
    title: 'INSPECTION LOGS SUMMARY',
    scopeLine: `Generated ${formatTimestamp(timestamp)}   •   ${scopeText(options.filters)}   •   ${countText(options.rows.length, options.totalRecords)}`,
    widths: [27, 13, 12, 15, 12, 13, 13, 13],
    headerLeft: 'Equipment Inspection Logs',
    headerRight: `Summary  •  ${formatDateShort(timestamp)}`,
    footerLeft: 'Fire Safety System Hub  •  Inspection logs summary',
    timestamp,
  };
  const { ws, startRow } = startSummarySheet(workbook, summaryOptions);
  writeKpiRow(ws, 4, [
    { from: 1, to: 2, label: 'TOTAL INSPECTIONS', value: String(stats.total), tone: stats.total > 0 ? 'default' : 'soft' },
    { from: 3, to: 4, label: 'PASS', value: String(stats.pass), tone: stats.pass > 0 ? 'success' : 'soft' },
    { from: 5, to: 6, label: 'NEEDS ATTENTION', value: String(stats.attention), tone: stats.attention > 0 ? 'danger' : 'soft' },
    { from: 7, to: 8, label: 'TOTAL PHOTOS', value: String(stats.photos), tone: 'default' },
  ]);
  let row = startRow;

  row = writeInspectionBreakdownTable(ws, row, 'BY EQUIPMENT TYPE', 'Equipment Type', stats.byType, stats.totals, 'No inspection records to summarise.');
  row += 1;

  writeSectionBar(ws, row, 1, 8, 'BY CAPA STATUS  —  NEEDS ATTENTION INSPECTIONS');
  row += 1;
  writeSummaryHeader(ws, row, ['Unsafe Inspections', 'OPEN', 'IN PROGRESS', 'RESOLVED', 'Total Unsafe', 'Resolution Rate']);
  row += 1;
  writeSummaryRow(
    ws,
    row,
    [
      'Needs attention results',
      stats.open,
      stats.inProgress,
      stats.resolved,
      stats.unsafe,
      stats.unsafe > 0 ? stats.resolved / stats.unsafe : 0,
    ],
    { numFmts: [undefined, undefined, undefined, undefined, undefined, '0%'] },
  );
  row += 2;

  row = writeInspectionBreakdownTable(ws, row, 'BY ENTITY', 'Entity', stats.byEntity, stats.totals, 'No entity data to summarise.');
  row += 1;

  writeSectionBar(ws, row, 1, 8, 'HOW TO READ THIS SUMMARY');
  row += 1;
  writeSummaryNotes(ws, row, 8, [
    [
      'Export scope',
      `Selected filters: ${scopeText(options.filters)}. Includes every filtered record (${countText(options.rows.length, options.totalRecords)}), not only the rows visible on one page.`,
    ],
    ['Result', 'PASS means the inspection checklist passed. PASS · REFILL marks a pass where the unit was not due for refill. NEEDS ATTENTION means at least one check failed.'],
    ['CAPA Status', 'OPEN needs action, IN PROGRESS is being fixed, RESOLVED is verified as fixed. Blank means no CAPA (improvement) record has been raised yet. Open CAPA counts needs-attention records with status OPEN or no CAPA record.'],
    ['Photos', stats.photos > 0
      ? `Photo column shows the first attached photo for each record. The "Photo Evidence" sheet lists all ${countText(stats.photos, 'attached photo')}. Photos are embedded as JPEG copies of the original uploads.`
      : 'No inspection photos are attached to the records in this view.'],
    ['Uninspected Equipment', 'The "Uninspected Equipment" sheet lists masterlist equipment in scope that has no inspection record for the selected period.'],
  ]);

  finishSummarySheet(ws, summaryOptions);
}

function writeInspectionLogsDataSheet(
  workbook: ExcelJS.Workbook,
  options: InspectionLogsExportOptions,
  stats: LogStats,
  timestamp: Date,
  photoAssets: ExcelPhotoAssetMap,
  resolvePhoto: PhotoResolver,
): void {
  const photoKpi = photoKpiForRows(options.rows, photoAssets);
  writeDataSheet(workbook, {
    sheetName: 'Inspection Logs',
    tabColor: COLORS.ember,
    title: 'EQUIPMENT INSPECTION LOGS',
    scopeLine: `Exported ${formatTimestamp(timestamp)}   •   ${scopeText(options.filters)}   •   ${countText(options.rows.length, options.totalRecords)}`,
    kpis: [
      { from: 1, to: 4, label: 'TOTAL INSPECTIONS', value: String(stats.total), tone: 'default' },
      { from: 5, to: 7, label: 'PASS', value: String(stats.pass), tone: stats.pass > 0 ? 'success' : 'soft' },
      { from: 8, to: 10, label: 'NEEDS ATTENTION', value: String(stats.attention), tone: stats.attention > 0 ? 'danger' : 'soft' },
      { from: 11, to: 13, label: 'OPEN CAPA', value: String(stats.open), tone: stats.open > 0 ? 'danger' : 'soft' },
      { from: 14, to: 16, label: 'PHOTOS EMBEDDED', value: photoKpi.value, tone: photoKpi.tone },
    ],
    columns: LOG_COLUMNS,
    rows: options.rows,
    emptyMessage: 'No inspection logs match the current filters.',
    headerLeft: 'Equipment Inspection Logs',
    headerRight: `Inspection logs  •  ${formatDateShort(timestamp)}`,
    footerLeft: 'Fire Safety System Hub  •  Inspection logs export',
    timestamp,
    photo: {
      column: LOG_PHOTO_COL,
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
/*  Photo Evidence sheet (shared by inspection logs + report)          */
/* ------------------------------------------------------------------ */

const EVIDENCE_PHOTO_COL = 12;

type PhotoEvidenceRow = {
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

const EVIDENCE_COLUMNS: readonly ExportColumn<PhotoEvidenceRow>[] = [
  { header: 'No.', width: 6, value: (row) => row.no, align: 'center' },
  { header: 'Equipment ID', width: 16, value: (row) => textOrNull(row.equipment_no_id), bold: true },
  { header: 'Type', width: 19, value: (row) => textOrNull(row.equipment_type) },
  { header: 'Inspection Date', width: 13, value: (row) => dateCellValue(row.inspection_date), align: 'center', numFmt: 'yyyy-mm-dd' },
  { header: 'Week', width: 9, value: (row) => textOrNull(row.week), align: 'center' },
  {
    header: 'Result',
    width: 18,
    value: (row) => textOrNull(row.result),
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

function buildEvidenceRows(rows: readonly InspectionLogExportRow[]): PhotoEvidenceRow[] {
  const evidence: PhotoEvidenceRow[] = [];
  rows.forEach((row) => {
    const urls = rowPhotoUrls(row);
    urls.forEach((url, index) => {
      evidence.push({
        no: evidence.length + 1,
        equipment_no_id: row.no_id,
        equipment_type: row.type,
        inspection_date: row.inspection_date,
        week: row.week,
        result: row.result,
        is_pass: isPassResult(row.result),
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
  rows: readonly InspectionLogExportRow[],
  photoAssets: ExcelPhotoAssetMap,
  resolvePhoto: PhotoResolver,
  timestamp: Date,
  context: { headerLeft: string; footerLeft: string; scope?: string },
): void {
  const evidenceRows = buildEvidenceRows(rows);
  const inspectionsWithPhotos = rows.filter((row) => rowPhotoUrls(row).length > 0).length;
  const loadedCount = evidenceRows.filter((row) => !!photoAssets.get(row.url)?.dataUrl).length;
  const unavailableCount = evidenceRows.length - loadedCount;
  const scopeLine = `Exported ${formatTimestamp(timestamp)}   •   ${countText(evidenceRows.length, 'photo')} from ${countText(inspectionsWithPhotos, 'inspection')}   •   ${loadedCount} embedded, ${unavailableCount} unavailable${context.scope ? `   •   ${context.scope}` : ''}`;

  writeDataSheet(workbook, {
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
    headerLeft: context.headerLeft,
    headerRight: `Photo Evidence  •  ${formatDateShort(timestamp)}`,
    footerLeft: context.footerLeft,
    timestamp,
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

export function buildInspectionLogsWorkbook(options: InspectionLogsExportOptions): ExcelJS.Workbook {
  const timestamp = options.generatedAt ?? new Date();
  const photoAssets = options.photoAssets ?? EMPTY_PHOTO_ASSETS;
  const workbook = createWorkbook(
    'Equipment Inspection Logs Export',
    'Equipment Inspection Logs',
    'Export of the filtered fire safety equipment inspection logs and uninspected equipment.',
    timestamp,
  );
  const stats = summarizeLogs(options.rows);
  const resolvePhoto = createPhotoResolver(workbook, photoAssets);

  // Summary first so it opens as the leading sheet in the workbook.
  writeLogSummarySheet(workbook, options, stats, timestamp);
  writeInspectionLogsDataSheet(workbook, options, stats, timestamp, photoAssets, resolvePhoto);
  if (collectPhotoUrls(options.rows).length > 0) {
    writePhotoEvidenceSheet(workbook, options.rows, photoAssets, resolvePhoto, timestamp, {
      headerLeft: 'Equipment Inspection Logs',
      footerLeft: 'Fire Safety System Hub  •  Inspection logs  •  Photo evidence',
      scope: scopeText(options.filters),
    });
  }
  writeUninspectedSheet(
    workbook,
    options.uninspected,
    options.filters,
    options.totalMasterlist,
    timestamp,
    'Equipment Inspection Logs',
  );
  return workbook;
}

/**
 * Resolves the photo asset map for a staff export, reporting per-photo
 * progress through both the legacy `onPhotoProgress` callback and the shared
 * progress bar callback. Respects an AbortSignal so cancellation stops
 * pending photo fetches.
 */
async function resolveStaffPhotoAssets(
  urls: readonly string[],
  options: ExportProgressOptions & {
    photoAssets?: ExcelPhotoAssetMap;
    onPhotoProgress?: (completed: number, total: number) => void;
  },
): Promise<ExcelPhotoAssetMap> {
  if (options.photoAssets) return options.photoAssets;
  if (urls.length === 0) return EMPTY_PHOTO_ASSETS;
  return loadPhotoAssets(
    urls,
    (completed, total) => {
      options.onPhotoProgress?.(completed, total);
      reportExportPhotos(options.onProgress, completed, total);
    },
    options.signal,
  );
}

export async function exportInspectionLogs(options: InspectionLogsExportOptions): Promise<void> {
  const { onProgress, signal } = options;
  throwIfExportAborted(signal);
  await reportExportStage(onProgress, 'preparing', exportRecordsDetail(options.rows.length));
  throwIfExportAborted(signal);
  const urls = collectPhotoUrls(options.rows);
  const photoAssets = await resolveStaffPhotoAssets(urls, options);
  throwIfExportAborted(signal);
  const hasPhotos = urls.length > 0;
  await reportExportStage(
    onProgress,
    'building',
    hasPhotos
      ? 'Writing summary, logs, photo evidence and coverage'
      : 'Writing summary, logs and coverage',
    hasPhotos ? 80 : 58,
  );
  throwIfExportAborted(signal);
  const workbook = buildInspectionLogsWorkbook({ ...options, photoAssets });
  await downloadWorkbook(workbook, INSPECTION_LOGS_EXPORT_FILENAME, { onProgress, signal });
}

/* ------------------------------------------------------------------ */
/*  2. Reports page — inspection & CAPA result workbook                */
/* ------------------------------------------------------------------ */

export const INSPECTION_REPORT_EXPORT_FILENAME = 'inspection_report_export.xlsx';

export type InspectionReportExportRow = InspectionLogExportRow & {
  action_plan: string;
  capa_pic: string;
  target_date: string;
  completion_date: string;
};

export type ReportCoverageExportRow = {
  type: string;
  totalEquipment: number;
  equipmentInspected: number;
  notInspected: number;
  inspections: number;
  pass: number;
  unsafe: number;
};

export type InspectionReportExportOptions = {
  rows: readonly InspectionReportExportRow[];
  uninspected: readonly UninspectedEquipmentExportRow[];
  coverage: readonly ReportCoverageExportRow[];
  entityLabel: string;
  facilityLabel: string;
  periodLabel: string;
  filters?: readonly ExportFilter[];
  generatedAt?: Date;
  photoAssets?: ExcelPhotoAssetMap;
  onPhotoProgress?: (completed: number, total: number) => void;
} & ExportProgressOptions;

const REPORT_PHOTO_COL = 20;

function buildReportColumns(timestamp: Date): readonly ExportColumn<InspectionReportExportRow>[] {
  const today = new Date(timestamp.getFullYear(), timestamp.getMonth(), timestamp.getDate());
  const isOverdue = (row: InspectionReportExportRow): boolean => {
    if (capaLabel(row.capa_status) === 'RESOLVED') return false;
    const days = daysBetweenUtc(row.target_date, today);
    return days !== null && days > 0;
  };
  return [
    { header: 'No.', width: 6, value: (_row, index) => index + 1, align: 'center' },
    { header: 'Equipment ID', width: 16, value: (row) => textOrNull(row.no_id), bold: true },
    { header: 'Type', width: 19, value: (row) => textOrNull(row.type) },
    { header: 'Entity', width: 22, value: (row) => textOrNull(row.entity), wrap: true },
    { header: 'Facility', width: 18, value: (row) => textOrNull(row.facility), wrap: true },
    { header: 'Area', width: 16, value: (row) => textOrNull(row.area), wrap: true },
    { header: 'Location', width: 22, value: (row) => textOrNull(row.location), wrap: true },
    { header: 'Inspection Date', width: 13, value: (row) => dateCellValue(row.inspection_date), align: 'center', numFmt: 'yyyy-mm-dd' },
    { header: 'Week', width: 9, value: (row) => textOrNull(row.week), align: 'center' },
    { header: 'Month / Year', width: 11, value: (row) => textOrNull(row.month_year), align: 'center' },
    { header: 'Inspector', width: 19, value: (row) => textOrNull(row.inspector_name) },
    {
      header: 'Result',
      width: 18,
      value: (row) => textOrNull(row.result),
      bold: true,
      tone: (row) => (isPassResult(row.result) ? 'success' : 'danger'),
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
    { header: 'Action Taken', width: 26, value: (row) => textOrNull(row.action_taken), wrap: true },
    { header: 'Action Plan', width: 26, value: (row) => textOrNull(row.action_plan), wrap: true },
    { header: 'CAPA PIC', width: 18, value: (row) => textOrNull(row.capa_pic) },
    {
      header: 'Target Date',
      width: 13,
      value: (row) => dateCellValue(row.target_date),
      align: 'center',
      numFmt: 'yyyy-mm-dd',
      tone: (row) => (isOverdue(row) ? 'danger' : null),
    },
    { header: 'Completion Date', width: 13, value: (row) => dateCellValue(row.completion_date), align: 'center', numFmt: 'yyyy-mm-dd' },
    { header: 'Photo', width: 19, value: () => null, align: 'center' },
  ];
}

function writeReportSummarySheet(
  workbook: ExcelJS.Workbook,
  options: InspectionReportExportOptions,
  stats: LogStats,
  scopeFilters: readonly ExportFilter[],
  timestamp: Date,
): void {
  const summaryOptions: SummarySheetOptions = {
    sheetName: 'Summary',
    tabColor: COLORS.inkSoft,
    title: 'INSPECTION REPORT SUMMARY',
    scopeLine: `Generated ${formatTimestamp(timestamp)}   •   ${scopeText(scopeFilters)}   •   ${countText(options.rows.length)}`,
    widths: [27, 13, 12, 15, 12, 13, 13, 13],
    headerLeft: 'Inspection Result Report',
    headerRight: `Summary  •  ${formatDateShort(timestamp)}`,
    footerLeft: 'Fire Safety System Hub  •  Inspection report summary',
    timestamp,
  };
  const { ws, lastCol, startRow } = startSummarySheet(workbook, summaryOptions);
  writeKpiRow(ws, 4, [
    { from: 1, to: 2, label: 'TOTAL INSPECTIONS', value: String(stats.total), tone: stats.total > 0 ? 'default' : 'soft' },
    { from: 3, to: 4, label: 'PASS', value: String(stats.pass), tone: stats.pass > 0 ? 'success' : 'soft' },
    { from: 5, to: 6, label: 'NEEDS ATTENTION', value: String(stats.attention), tone: stats.attention > 0 ? 'danger' : 'soft' },
    { from: 7, to: 8, label: 'TOTAL PHOTOS', value: String(stats.photos), tone: 'default' },
  ]);
  let row = startRow;

  writeSectionBar(ws, row, 1, lastCol, 'COVERAGE BY EQUIPMENT TYPE');
  row += 1;
  writeSummaryHeader(ws, row, ['Equipment Type', 'Masterlist', 'Inspected Equipment', 'Not Inspected', 'Inspections', 'PASS', 'Needs Attention', 'Pass Rate']);
  row += 1;
  const totals = options.coverage.reduce(
    (acc, item) => ({
      totalEquipment: acc.totalEquipment + item.totalEquipment,
      equipmentInspected: acc.equipmentInspected + item.equipmentInspected,
      notInspected: acc.notInspected + item.notInspected,
      inspections: acc.inspections + item.inspections,
      pass: acc.pass + item.pass,
      unsafe: acc.unsafe + item.unsafe,
    }),
    { totalEquipment: 0, equipmentInspected: 0, notInspected: 0, inspections: 0, pass: 0, unsafe: 0 },
  );
  if (options.coverage.length === 0) {
    mergeRow(ws, row, 1, lastCol, 'No masterlist equipment matches the current filters.', {
      height: 22,
      fill: COLORS.zebra,
      font: { name: FONT_NAME, size: 9.5, italic: true, color: { argb: argb(COLORS.muted) } },
      alignment: { vertical: 'middle', horizontal: 'center' },
      border: { bottom: line('thin', COLORS.borderSoft) },
    });
    row += 1;
  } else {
    options.coverage.forEach((item, index) => {
      writeSummaryRow(
        ws,
        row,
        [
          item.type,
          item.totalEquipment,
          item.equipmentInspected,
          item.notInspected,
          item.inspections,
          item.pass,
          item.unsafe,
          item.inspections > 0 ? item.pass / item.inspections : 0,
        ],
        { striped: index % 2 === 1, numFmts: [undefined, undefined, undefined, undefined, undefined, undefined, undefined, '0%'] },
      );
      row += 1;
    });
  }
  writeSummaryRow(
    ws,
    row,
    [
      'TOTAL',
      totals.totalEquipment,
      totals.equipmentInspected,
      totals.notInspected,
      totals.inspections,
      totals.pass,
      totals.unsafe,
      totals.inspections > 0 ? totals.pass / totals.inspections : 0,
    ],
    { total: true, numFmts: [undefined, undefined, undefined, undefined, undefined, undefined, undefined, '0%'] },
  );
  row += 2;

  row = writeInspectionBreakdownTable(ws, row, 'BY ENTITY', 'Entity', stats.byEntity, stats.totals, 'No entity data to summarise.');
  row += 1;

  writeSectionBar(ws, row, 1, lastCol, 'BY CAPA STATUS  —  NEEDS ATTENTION INSPECTIONS');
  row += 1;
  writeSummaryHeader(ws, row, ['Unsafe Inspections', 'OPEN', 'IN PROGRESS', 'RESOLVED', 'Total Unsafe', 'Resolution Rate']);
  row += 1;
  writeSummaryRow(
    ws,
    row,
    [
      'Needs attention results',
      stats.open,
      stats.inProgress,
      stats.resolved,
      stats.unsafe,
      stats.unsafe > 0 ? stats.resolved / stats.unsafe : 0,
    ],
    { numFmts: [undefined, undefined, undefined, undefined, undefined, '0%'] },
  );
  row += 2;

  writeSectionBar(ws, row, 1, lastCol, 'HOW TO READ THIS SUMMARY');
  row += 1;
  const photosNote =
    stats.photos > 0
      ? `Photo column shows the first attached photo for each record. The "Photo Evidence" sheet lists all ${countText(stats.photos, 'attached photo')}. Photos are embedded as JPEG copies of the original uploads.`
      : 'No inspection photos are attached to the records in this view.';
  writeSummaryNotes(ws, row, lastCol, [
    ['Export scope', `Selected filters: ${scopeText(scopeFilters)}. Includes every filtered record (${countText(options.rows.length)}), not only the rows visible on one page.`],
    ['Masterlist', 'Equipment records in the masterlist that existed during the selected period (entity, facility and type filters applied).'],
    ['Inspected Equipment', 'Unique masterlist equipment with at least one inspection in the selected period.'],
    ['Not Inspected', 'Masterlist equipment in scope without an inspection record in the selected period.'],
    ['Pass Rate', 'PASS inspections divided by all inspections for that type in the selected period.'],
    ['CAPA Status', 'OPEN needs action, IN PROGRESS is being fixed, RESOLVED is verified as fixed. Blank means no CAPA (improvement) record has been raised yet. Open CAPA counts needs-attention records with status OPEN or no CAPA record.'],
    ['Photos', photosNote],
    ['Uninspected Equipment', 'The "Uninspected Equipment" sheet lists masterlist equipment in scope that has no inspection record for the selected period.'],
  ]);

  finishSummarySheet(ws, summaryOptions);
}

export function buildInspectionReportWorkbook(options: InspectionReportExportOptions): ExcelJS.Workbook {
  const timestamp = options.generatedAt ?? new Date();
  const photoAssets = options.photoAssets ?? EMPTY_PHOTO_ASSETS;
  const workbook = createWorkbook(
    'Inspection Result Report Export',
    'Inspection Result Report',
    'Export of the filtered inspection results, CAPA tracking and uninspected equipment coverage.',
    timestamp,
  );

  const scopeFilters: readonly ExportFilter[] = options.filters?.length
    ? options.filters
    : [
        { label: 'Entity', value: options.entityLabel },
        { label: 'Facility', value: options.facilityLabel },
        { label: 'Period', value: options.periodLabel },
      ];

  const stats = summarizeLogs(options.rows);
  const resolvePhoto = createPhotoResolver(workbook, photoAssets);
  const photoKpi = photoKpiForRows(options.rows, photoAssets);

  // Summary first so it opens as the leading sheet in the workbook.
  writeReportSummarySheet(workbook, options, stats, scopeFilters, timestamp);

  writeDataSheet(workbook, {
    sheetName: 'Inspection Report',
    tabColor: COLORS.ember,
    title: 'INSPECTION RESULT REPORT',
    scopeLine: `Exported ${formatTimestamp(timestamp)}   •   Entity: ${options.entityLabel}   •   Facility: ${options.facilityLabel}   •   Period: ${options.periodLabel}   •   ${countText(stats.total)}`,
    kpis: [
      { from: 1, to: 3, label: 'TOTAL INSPECTIONS', value: String(stats.total), tone: 'default' },
      { from: 4, to: 6, label: 'PASS (SAFE)', value: String(stats.pass), tone: stats.pass > 0 ? 'success' : 'soft' },
      { from: 7, to: 9, label: 'NEEDS ATTENTION', value: String(stats.attention), tone: stats.attention > 0 ? 'danger' : 'soft' },
      { from: 10, to: 12, label: 'OPEN CAPA', value: String(stats.open), tone: stats.open > 0 ? 'danger' : 'soft' },
      { from: 13, to: 15, label: 'RESOLVED CAPA', value: String(stats.resolved), tone: stats.resolved > 0 ? 'success' : 'soft' },
      { from: 16, to: 20, label: 'PHOTOS EMBEDDED', value: photoKpi.value, tone: photoKpi.tone },
    ],
    columns: buildReportColumns(timestamp),
    rows: options.rows,
    emptyMessage: 'No inspection results match the current filters.',
    headerLeft: 'Inspection Result Report',
    headerRight: `Inspection results  •  ${formatDateShort(timestamp)}`,
    footerLeft: 'Fire Safety System Hub  •  Inspection result report',
    timestamp,
    photo: {
      column: REPORT_PHOTO_COL,
      box: THUMBNAIL_BOX,
      minRowHeight: THUMBNAIL_MIN_ROW_HEIGHT,
      url: (row) => rowPhotoUrls(row)[0] ?? null,
      emptyText: 'No photo',
      unavailableText: 'Photo unavailable',
      resolve: resolvePhoto,
    },
  });

  if (collectPhotoUrls(options.rows).length > 0) {
    writePhotoEvidenceSheet(workbook, options.rows, photoAssets, resolvePhoto, timestamp, {
      headerLeft: 'Inspection Result Report',
      footerLeft: 'Fire Safety System Hub  •  Inspection result report  •  Photo evidence',
      scope: `Entity: ${options.entityLabel}   •   Facility: ${options.facilityLabel}   •   Period: ${options.periodLabel}`,
    });
  }

  const totalMasterlist = options.coverage.reduce((sum, item) => sum + item.totalEquipment, 0);
  writeUninspectedSheet(workbook, options.uninspected, scopeFilters, totalMasterlist > 0 ? totalMasterlist : undefined, timestamp, 'Inspection Result Report');
  return workbook;
}

export async function exportInspectionReport(options: InspectionReportExportOptions): Promise<void> {
  const { onProgress, signal } = options;
  throwIfExportAborted(signal);
  await reportExportStage(onProgress, 'preparing', exportRecordsDetail(options.rows.length));
  throwIfExportAborted(signal);
  const urls = collectPhotoUrls(options.rows);
  const photoAssets = await resolveStaffPhotoAssets(urls, options);
  throwIfExportAborted(signal);
  const hasPhotos = urls.length > 0;
  await reportExportStage(
    onProgress,
    'building',
    hasPhotos
      ? 'Writing summary, report, photo evidence and coverage'
      : 'Writing summary, report and coverage',
    hasPhotos ? 80 : 58,
  );
  throwIfExportAborted(signal);
  const workbook = buildInspectionReportWorkbook({ ...options, photoAssets });
  await downloadWorkbook(workbook, INSPECTION_REPORT_EXPORT_FILENAME, { onProgress, signal });
}

/* ------------------------------------------------------------------ */
/*  3. Improvements page — CAPA register workbook                      */
/* ------------------------------------------------------------------ */

export const IMPROVEMENTS_EXPORT_FILENAME = 'improvements_register.xlsx';

export type ImprovementExportRow = {
  no_id: string;
  type: string;
  entity: string;
  facility: string;
  area: string;
  location: string;
  inspection_date: string;
  inspector_name: string;
  capa_status: string;
  issue: string;
  action_plan: string;
  action_taken: string;
  pic_name: string;
  target_date: string;
  completion_date: string;
  days_overdue: number | null;
};

export type ImprovementsExportOptions = {
  rows: readonly ImprovementExportRow[];
  filters?: readonly ExportFilter[];
  totalRecords?: number;
  generatedAt?: Date;
} & ExportProgressOptions;

const IMPROVEMENT_COLUMNS: readonly ExportColumn<ImprovementExportRow>[] = [
  { header: 'Equipment ID', width: 16, value: (row) => textOrNull(row.no_id), bold: true },
  { header: 'Type', width: 20, value: (row) => textOrNull(row.type) },
  { header: 'Entity', width: 26, value: (row) => textOrNull(row.entity) },
  { header: 'Facility', width: 18, value: (row) => textOrNull(row.facility) },
  { header: 'Area', width: 18, value: (row) => textOrNull(row.area) },
  { header: 'Location', width: 24, value: (row) => textOrNull(row.location) },
  { header: 'Inspection Date', width: 14, value: (row) => dateCellValue(row.inspection_date), align: 'center', numFmt: 'yyyy-mm-dd' },
  { header: 'Inspector', width: 22, value: (row) => textOrNull(row.inspector_name) },
  {
    header: 'CAPA Status',
    width: 14,
    value: (row) => textOrNull(capaLabel(row.capa_status)),
    align: 'center',
    bold: true,
    tone: (row) => capaTone(row.capa_status),
  },
  { header: 'Issue / Unsafe Condition', width: 34, value: (row) => textOrNull(row.issue), wrap: true },
  { header: 'Action Plan', width: 28, value: (row) => textOrNull(row.action_plan), wrap: true },
  { header: 'Action Taken', width: 28, value: (row) => textOrNull(row.action_taken), wrap: true },
  { header: 'PIC', width: 20, value: (row) => textOrNull(row.pic_name) },
  {
    header: 'Target Date',
    width: 13,
    value: (row) => dateCellValue(row.target_date),
    align: 'center',
    numFmt: 'yyyy-mm-dd',
    tone: (row) => (row.days_overdue !== null && row.days_overdue > 0 ? 'danger' : null),
  },
  { header: 'Completion Date', width: 14, value: (row) => dateCellValue(row.completion_date), align: 'center', numFmt: 'yyyy-mm-dd' },
  {
    header: 'Days Overdue',
    width: 12,
    value: (row) => (row.days_overdue !== null && row.days_overdue > 0 ? row.days_overdue : null),
    align: 'right',
    numFmt: '0',
    bold: true,
    tone: (row) => (row.days_overdue !== null && row.days_overdue > 0 ? 'danger' : null),
  },
];

type ImprovementStats = {
  total: number;
  open: number;
  inProgress: number;
  resolved: number;
  overdue: number;
  rate: number;
  byType: Array<{ label: string; total: number; open: number; inProgress: number; resolved: number }>;
};

function summarizeImprovements(rows: readonly ImprovementExportRow[]): ImprovementStats {
  const open = rows.filter((row) => capaLabel(row.capa_status) === 'OPEN').length;
  const inProgress = rows.filter((row) => capaLabel(row.capa_status) === 'IN PROGRESS').length;
  const resolved = rows.filter((row) => capaLabel(row.capa_status) === 'RESOLVED').length;
  const overdue = rows.filter((row) => capaLabel(row.capa_status) !== 'RESOLVED' && row.days_overdue !== null && row.days_overdue > 0).length;
  const total = rows.length;

  const byTypeMap = new Map<string, { label: string; total: number; open: number; inProgress: number; resolved: number }>();
  rows.forEach((row) => {
    const label = textOrNull(row.type) || 'Unspecified';
    const entry = byTypeMap.get(label) ?? { label, total: 0, open: 0, inProgress: 0, resolved: 0 };
    entry.total += 1;
    const status = capaLabel(row.capa_status);
    if (status === 'RESOLVED') entry.resolved += 1;
    else if (status === 'IN PROGRESS') entry.inProgress += 1;
    else entry.open += 1;
    byTypeMap.set(label, entry);
  });
  const orderedTypes = uniqueInOrder(Array.from(byTypeMap.keys()), EQUIPMENT_TYPE_ORDER).map((label) => byTypeMap.get(label)!);

  return { total, open, inProgress, resolved, overdue, rate: total > 0 ? Math.round((resolved / total) * 100) : 0, byType: orderedTypes };
}

function writeImprovementsSummarySheet(
  workbook: ExcelJS.Workbook,
  options: ImprovementsExportOptions,
  stats: ImprovementStats,
  timestamp: Date,
): void {
  const summaryOptions: SummarySheetOptions = {
    sheetName: 'Summary',
    tabColor: COLORS.inkSoft,
    title: 'IMPROVEMENTS SUMMARY',
    scopeLine: `Generated ${formatTimestamp(timestamp)}   •   ${scopeText(options.filters)}   •   ${countText(options.rows.length, options.totalRecords)}`,
    widths: [30, 12, 12, 15, 16, 14],
    headerLeft: 'Unsafe Condition Improvements',
    headerRight: 'CAPA summary',
    footerLeft: 'Fire Safety System Hub  •  Improvements summary',
    timestamp,
  };
  const { ws, lastCol, startRow } = startSummarySheet(workbook, summaryOptions);
  let row = startRow;

  writeSectionBar(ws, row, 1, lastCol, 'BY CAPA STATUS');
  row += 1;
  writeSummaryHeader(ws, row, ['CAPA Status', 'Cases', 'Share of Total']);
  row += 1;
  const statusRows: Array<[string, number]> = [
    ['OPEN', stats.open],
    ['IN PROGRESS', stats.inProgress],
    ['RESOLVED', stats.resolved],
  ];
  statusRows.forEach(([label, count], index) => {
    writeSummaryRow(ws, row, [label, count, stats.total > 0 ? count / stats.total : 0], {
      striped: index % 2 === 1,
      numFmts: [undefined, undefined, '0%'],
      widths: 3,
    });
    row += 1;
  });
  writeSummaryRow(ws, row, ['TOTAL CASES', stats.total, stats.total > 0 ? 1 : 0], { total: true, numFmts: [undefined, undefined, '0%'], widths: 3 });
  row += 2;

  writeSectionBar(ws, row, 1, lastCol, 'BY EQUIPMENT TYPE');
  row += 1;
  writeSummaryHeader(ws, row, ['Equipment Type', 'Cases', 'OPEN', 'IN PROGRESS', 'RESOLVED', 'Resolution Rate']);
  row += 1;
  if (stats.byType.length === 0) {
    mergeRow(ws, row, 1, lastCol, 'No improvement records to summarise.', {
      height: 24,
      fill: COLORS.zebra,
      font: { name: FONT_NAME, size: 10, italic: true, color: { argb: argb(COLORS.muted) } },
      alignment: { vertical: 'middle', horizontal: 'center' },
      border: { bottom: line('thin', COLORS.borderSoft) },
    });
    row += 1;
  } else {
    stats.byType.forEach((item, index) => {
      writeSummaryRow(
        ws,
        row,
        [item.label, item.total, item.open, item.inProgress, item.resolved, item.total > 0 ? item.resolved / item.total : 0],
        { striped: index % 2 === 1, numFmts: [undefined, undefined, undefined, undefined, undefined, '0%'] },
      );
      row += 1;
    });
  }
  writeSummaryRow(
    ws,
    row,
    ['TOTAL', stats.total, stats.open, stats.inProgress, stats.resolved, stats.total > 0 ? stats.resolved / stats.total : 0],
    { total: true, numFmts: [undefined, undefined, undefined, undefined, undefined, '0%'] },
  );
  row += 2;

  writeSectionBar(ws, row, 1, lastCol, 'HOW TO READ THIS SUMMARY');
  row += 1;
  writeSummaryNotes(ws, row, lastCol, [
    ['OPEN', 'Unsafe condition logged and waiting for corrective action.'],
    ['IN PROGRESS', 'Corrective action is being carried out (repair / replacement ongoing).'],
    ['RESOLVED', 'Corrective action completed and verified with proof of fix.'],
    ['Days Overdue', 'Days past the target date for still-unresolved cases. Overdue rows are highlighted in red.'],
  ]);

  finishSummarySheet(ws, summaryOptions);
}

export function buildImprovementsWorkbook(options: ImprovementsExportOptions): ExcelJS.Workbook {
  const timestamp = options.generatedAt ?? new Date();
  const workbook = createWorkbook(
    'Unsafe Condition Improvements Export',
    'Unsafe Condition Improvements (CAPA Register)',
    'Export of the filtered corrective and preventive action (CAPA) register for unsafe conditions.',
    timestamp,
  );
  const stats = summarizeImprovements(options.rows);

  writeDataSheet(workbook, {
    sheetName: 'CAPA Register',
    tabColor: COLORS.ember,
    title: 'UNSAFE CONDITION IMPROVEMENTS  —  CAPA REGISTER',
    scopeLine: `Exported ${formatTimestamp(timestamp)}   •   ${scopeText(options.filters)}   •   ${countText(options.rows.length, options.totalRecords)}`,
    kpis: [
      { from: 1, to: 3, label: 'TOTAL CASES', value: String(stats.total), tone: 'default' },
      { from: 4, to: 6, label: 'OPEN', value: String(stats.open), tone: stats.open > 0 ? 'danger' : 'soft' },
      { from: 7, to: 9, label: 'IN PROGRESS', value: String(stats.inProgress), tone: stats.inProgress > 0 ? 'warn' : 'soft' },
      { from: 10, to: 12, label: 'RESOLVED', value: String(stats.resolved), tone: stats.resolved > 0 ? 'success' : 'soft' },
      { from: 13, to: 16, label: 'RESOLUTION RATE', value: `${stats.rate}%`, tone: stats.total === 0 || stats.open === 0 ? 'success' : 'warn' },
    ],
    columns: IMPROVEMENT_COLUMNS,
    rows: options.rows,
    emptyMessage: 'No unsafe condition improvements match the current filters.',
    headerLeft: 'Unsafe Condition Improvements',
    headerRight: `CAPA register  •  ${formatDateShort(timestamp)}`,
    footerLeft: 'Fire Safety System Hub  •  Improvements register',
    timestamp,
  });

  writeImprovementsSummarySheet(workbook, options, stats, timestamp);
  return workbook;
}

export async function exportImprovementsRegister(options: ImprovementsExportOptions): Promise<void> {
  const { onProgress, signal } = options;
  throwIfExportAborted(signal);
  await reportExportStage(onProgress, 'preparing', exportRecordsDetail(options.rows.length, 'CAPA case'));
  throwIfExportAborted(signal);
  await reportExportStage(onProgress, 'building', 'Writing CAPA register and summary');
  throwIfExportAborted(signal);
  const workbook = buildImprovementsWorkbook(options);
  await downloadWorkbook(workbook, IMPROVEMENTS_EXPORT_FILENAME, { onProgress, signal });
}

/* ------------------------------------------------------------------ */
/*  4. PIC page — PIC & inspector directory workbook                   */
/* ------------------------------------------------------------------ */

export const PIC_DIRECTORY_EXPORT_FILENAME = 'pic_directory.xlsx';

export type PicDirectoryExportRow = {
  name: string;
  phone: string;
  entity: string;
  facility: string;
  has_profile: string;
  has_contact_card: string;
  has_signature: string;
  created_at: string;
};

export type PicDirectoryExportOptions = {
  rows: readonly PicDirectoryExportRow[];
  filters?: readonly ExportFilter[];
  totalRecords?: number;
  generatedAt?: Date;
} & ExportProgressOptions;

const PIC_COLUMNS: readonly ExportColumn<PicDirectoryExportRow>[] = [
  { header: 'Name', width: 26, value: (row) => textOrNull(row.name), bold: true },
  { header: 'Phone', width: 20, value: (row) => textOrNull(row.phone) },
  { header: 'Entity', width: 28, value: (row) => textOrNull(row.entity) },
  { header: 'Facility', width: 22, value: (row) => textOrNull(row.facility) },
  {
    header: 'Profile Photo',
    width: 13,
    value: (row) => textOrNull(row.has_profile),
    align: 'center',
    tone: (row) => (row.has_profile === 'Yes' ? 'success' : null),
  },
  {
    header: 'Contact Card',
    width: 13,
    value: (row) => textOrNull(row.has_contact_card),
    align: 'center',
    tone: (row) => (row.has_contact_card === 'Yes' ? 'success' : null),
  },
  {
    header: 'Signature',
    width: 12,
    value: (row) => textOrNull(row.has_signature),
    align: 'center',
    tone: (row) => (row.has_signature === 'Yes' ? 'success' : null),
  },
  { header: 'Added', width: 14, value: (row) => dateCellValue(row.created_at), align: 'center', numFmt: 'yyyy-mm-dd' },
];

function writePicSummarySheet(
  workbook: ExcelJS.Workbook,
  options: PicDirectoryExportOptions,
  timestamp: Date,
): void {
  const summaryOptions: SummarySheetOptions = {
    sheetName: 'Summary',
    tabColor: COLORS.inkSoft,
    title: 'PIC DIRECTORY SUMMARY',
    scopeLine: `Generated ${formatTimestamp(timestamp)}   •   ${scopeText(options.filters)}   •   ${countText(options.rows.length, options.totalRecords)}`,
    widths: [32, 14, 16, 16, 17],
    headerLeft: 'PIC & Inspector Directory',
    headerRight: 'Summary',
    footerLeft: 'Fire Safety System Hub  •  PIC directory summary',
    timestamp,
  };
  const { ws, lastCol, startRow } = startSummarySheet(workbook, summaryOptions);
  let row = startRow;

  const group = (label: string) => {
    const own = label === 'All Entities' || label === 'All Facilities';
    return { scoped: !own, signature: 0, contact: 0, phone: 0, total: 0, label };
  };

  writeSectionBar(ws, row, 1, lastCol, 'BY ENTITY');
  row += 1;
  writeSummaryHeader(ws, row, ['Entity', 'PICs', 'With Signature', 'With Contact Card', 'With Phone']);
  row += 1;
  const entityMap = new Map<string, ReturnType<typeof group>>();
  const facilityMap = new Map<string, ReturnType<typeof group>>();
  options.rows.forEach((pic) => {
    const add = (map: Map<string, ReturnType<typeof group>>, label: string) => {
      const entry = map.get(label) ?? group(label);
      entry.total += 1;
      if (pic.has_signature === 'Yes') entry.signature += 1;
      if (pic.has_contact_card === 'Yes') entry.contact += 1;
      if (textOrNull(pic.phone)) entry.phone += 1;
      map.set(label, entry);
    };
    add(entityMap, textOrNull(pic.entity) || 'All Entities');
    add(facilityMap, textOrNull(pic.facility) || 'All Facilities');
  });
  const entityRows = Array.from(entityMap.values()).sort((a, b) => b.total - a.total || a.label.localeCompare(b.label));
  if (entityRows.length === 0) {
    mergeRow(ws, row, 1, lastCol, 'No PIC records to summarise.', {
      height: 24,
      fill: COLORS.zebra,
      font: { name: FONT_NAME, size: 10, italic: true, color: { argb: argb(COLORS.muted) } },
      alignment: { vertical: 'middle', horizontal: 'center' },
      border: { bottom: line('thin', COLORS.borderSoft) },
    });
    row += 1;
  } else {
    entityRows.forEach((item, index) => {
      writeSummaryRow(ws, row, [item.label, item.total, item.signature, item.contact, item.phone], { striped: index % 2 === 1 });
      row += 1;
    });
    writeSummaryRow(
      ws,
      row,
      [
        'TOTAL',
        options.rows.length,
        options.rows.filter((pic) => pic.has_signature === 'Yes').length,
        options.rows.filter((pic) => pic.has_contact_card === 'Yes').length,
        options.rows.filter((pic) => textOrNull(pic.phone)).length,
      ],
      { total: true },
    );
    row += 1;
  }
  row += 1;

  writeSectionBar(ws, row, 1, lastCol, 'BY FACILITY');
  row += 1;
  writeSummaryHeader(ws, row, ['Facility', 'PICs', 'With Signature', 'With Contact Card', 'With Phone']);
  row += 1;
  const facilityRows = Array.from(facilityMap.values()).sort((a, b) => b.total - a.total || a.label.localeCompare(b.label));
  facilityRows.forEach((item, index) => {
    writeSummaryRow(ws, row, [item.label, item.total, item.signature, item.contact, item.phone], { striped: index % 2 === 1 });
    row += 1;
  });
  row += 1;

  writeSectionBar(ws, row, 1, lastCol, 'HOW TO READ THIS SUMMARY');
  row += 1;
  writeSummaryNotes(ws, row, lastCol, [
    ['All Entities / All Facilities', 'PIC without an entity or facility restriction — the PIC covers every entity or facility.'],
    ['With Signature', 'PIC with a digital signature uploaded (used on printed inspection results).'],
    ['With Contact Card', 'PIC with a contact card image uploaded (printed beside the checklist).'],
  ]);

  finishSummarySheet(ws, summaryOptions);
}

export function buildPicDirectoryWorkbook(options: PicDirectoryExportOptions): ExcelJS.Workbook {
  const timestamp = options.generatedAt ?? new Date();
  const workbook = createWorkbook(
    'PIC & Inspector Directory Export',
    'PIC & Inspector Directory',
    'Export of the filtered PIC and inspector profiles with contact and signature readiness.',
    timestamp,
  );
  const rows = options.rows;
  const withSignature = rows.filter((row) => row.has_signature === 'Yes').length;
  const withContact = rows.filter((row) => row.has_contact_card === 'Yes').length;
  const withProfile = rows.filter((row) => row.has_profile === 'Yes').length;

  writeDataSheet(workbook, {
    sheetName: 'PIC Directory',
    tabColor: COLORS.ember,
    title: 'PIC & INSPECTOR DIRECTORY',
    scopeLine: `Exported ${formatTimestamp(timestamp)}   •   ${scopeText(options.filters)}   •   ${countText(rows.length, options.totalRecords, 'PIC')}`,
    kpis: [
      { from: 1, to: 2, label: 'TOTAL PIC', value: String(rows.length), tone: 'default' },
      { from: 3, to: 4, label: 'WITH PROFILE PHOTO', value: String(withProfile), tone: withProfile > 0 ? 'success' : 'soft' },
      { from: 5, to: 6, label: 'WITH CONTACT CARD', value: String(withContact), tone: withContact > 0 ? 'success' : 'soft' },
      { from: 7, to: 8, label: 'WITH SIGNATURE', value: String(withSignature), tone: withSignature > 0 ? 'success' : 'soft' },
    ],
    columns: PIC_COLUMNS,
    rows,
    emptyMessage: 'No PIC profiles match the current filters.',
    headerLeft: 'PIC & Inspector Directory',
    headerRight: `PIC directory  •  ${formatDateShort(timestamp)}`,
    footerLeft: 'Fire Safety System Hub  •  PIC directory export',
    timestamp,
  });

  writePicSummarySheet(workbook, options, timestamp);
  return workbook;
}

export async function exportPicDirectory(options: PicDirectoryExportOptions): Promise<void> {
  const { onProgress, signal } = options;
  throwIfExportAborted(signal);
  await reportExportStage(onProgress, 'preparing', exportRecordsDetail(options.rows.length, 'PIC profile'));
  throwIfExportAborted(signal);
  await reportExportStage(onProgress, 'building', 'Writing PIC directory and summary');
  throwIfExportAborted(signal);
  const workbook = buildPicDirectoryWorkbook(options);
  await downloadWorkbook(workbook, PIC_DIRECTORY_EXPORT_FILENAME, { onProgress, signal });
}
