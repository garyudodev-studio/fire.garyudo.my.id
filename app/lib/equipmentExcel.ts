import * as ExcelJS from 'exceljs';
import * as XLSX from 'xlsx';
import {
    exportRecordsDetail,
    reportExportStage,
    throwIfExportAborted,
    type ExportProgressOptions,
} from './exportProgress';

/**
 * Excel workbook builders for the staff dashboard.
 *
 * - Template: styled import sheet + instructions + hidden dropdown lists.
 * - Export: styled masterlist + summary + expiry watchlist.
 * - Import parsing: finds the header row on any sheet so both the legacy
 *   bare template (header on row 1) and the styled template keep working.
 */

export const EQUIPMENT_TEMPLATE_FILENAME = 'equipment_template.xlsx';
export const EQUIPMENT_EXPORT_FILENAME = 'equipment_export.xlsx';

export type EquipmentExcelKey =
    | 'no_id' | 'type' | 'entity' | 'facility' | 'area' | 'location' | 'zone' | 'placement'
    | 'extinguisher_type' | 'weight_kg' | 'start_date' | 'expire_date' | 'pic_1' | 'pic_2';

export type EquipmentExcelColumn = {
    key: EquipmentExcelKey;
    header: string;
    width: number;
    required: boolean;
    format: string;
    example: string;
    guidance: string;
};

export const EQUIPMENT_TYPE_OPTIONS = ['Fire Alarm', 'Fire Hydrant', 'Emergency Lamp', 'Fire Extinguisher'] as const;

const EXTINGUISHER_TYPE_SUGGESTIONS = ['Powder', 'CO2', 'Foam', 'Water', 'Clean Agent'];

export const EQUIPMENT_EXCEL_COLUMNS: readonly EquipmentExcelColumn[] = [
    { key: 'no_id', header: 'ID', width: 16, required: true, format: 'Text', example: 'FA-001', guidance: 'Unique equipment ID. Text format keeps leading zeros.' },
    { key: 'type', header: 'Type', width: 21, required: true, format: 'Dropdown', example: 'Fire Extinguisher', guidance: 'Equipment category. Choose from the dropdown list.' },
    { key: 'entity', header: 'Entity', width: 30, required: true, format: 'Text', example: 'PT Example Indonesia', guidance: 'Company or entity that owns the equipment.' },
    { key: 'facility', header: 'Facility', width: 20, required: true, format: 'Text', example: 'Factory 1', guidance: 'Facility or building name.' },
    { key: 'area', header: 'Area', width: 18, required: true, format: 'Text', example: 'Production Floor', guidance: 'Area or department inside the facility.' },
    { key: 'location', header: 'Location', width: 26, required: true, format: 'Text', example: 'Main Lobby', guidance: 'Specific placement point or landmark.' },
    { key: 'zone', header: 'Zone', width: 12, required: false, format: 'Text', example: 'Zone 1', guidance: 'Optional. Fire Alarm zone code or name.' },
    { key: 'placement', header: 'Placement', width: 16, required: false, format: 'Text', example: 'Indoor', guidance: 'Optional. Fire Hydrant placement (e.g. Indoor, Outdoor).' },
    { key: 'extinguisher_type', header: 'Extinguisher Type', width: 20, required: false, format: 'Text / list', example: 'Powder', guidance: 'Optional. Fire Extinguisher only (e.g. Powder, CO2, Foam).' },
    { key: 'weight_kg', header: 'Weight (Kg)', width: 13, required: false, format: 'Number', example: '6', guidance: 'Optional. Fire Extinguisher only. Numeric weight in kg.' },
    { key: 'start_date', header: 'Start Date', width: 14, required: false, format: 'Date', example: '2026-01-15', guidance: 'Optional. Fire Extinguisher only. Format YYYY-MM-DD.' },
    { key: 'expire_date', header: 'Expire Date', width: 14, required: false, format: 'Date', example: '2027-01-15', guidance: 'Optional. Fire Extinguisher only. Format YYYY-MM-DD. Turns red when expired, amber within 30 days.' },
    { key: 'pic_1', header: 'PIC 1', width: 24, required: false, format: 'Dropdown / PIC name', example: 'Budi Santoso', guidance: 'Optional. Primary PIC. Must match a name on the Lists sheet.' },
    { key: 'pic_2', header: 'PIC 2', width: 24, required: false, format: 'Dropdown / PIC name', example: 'Siti Aminah', guidance: 'Optional. Secondary PIC. Must match a name on the Lists sheet.' },
];

const LAST_COL = EQUIPMENT_EXCEL_COLUMNS.length;
const TEMPLATE_HEADER_ROW = 4;
const TEMPLATE_FIRST_DATA_ROW = TEMPLATE_HEADER_ROW + 1;
const TEMPLATE_DATA_ROWS = 300;
const TEMPLATE_LAST_DATA_ROW = TEMPLATE_HEADER_ROW + TEMPLATE_DATA_ROWS;
const EXPORT_HEADER_ROW = 5;
const EXPORT_FIRST_DATA_ROW = EXPORT_HEADER_ROW + 1;
export const FONT_NAME = 'Calibri';
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const TEMPLATE_MIN_DATE = new Date(Date.UTC(2000, 0, 1));
const TEMPLATE_MAX_DATE = new Date(Date.UTC(2100, 11, 31));

export const COLORS = {
    ink: '0F172A',
    inkSoft: '1E293B',
    ember: 'B91C1C',
    emberDark: '991B1B',
    text: '0F172A',
    textSoft: '475569',
    muted: '64748B',
    border: 'CBD5E1',
    borderSoft: 'E2E8F0',
    zebra: 'F8FAFC',
    headerSoft: 'E2E8F0',
    white: 'FFFFFF',
    accentSoft: 'FEF2F2',
    dangerBg: 'FEE2E2',
    dangerText: '991B1B',
    warnBg: 'FEF3C7',
    warnText: '92400E',
    successBg: 'D1FAE5',
    successText: '065F46',
} as const;

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/* ------------------------------------------------------------------ */
/*  Small utilities                                                    */
/* ------------------------------------------------------------------ */

export const argb = (hex: string) => `FF${hex}`;

export const solid = (hex: string): ExcelJS.Fill => ({
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: argb(hex) },
});

export const line = (style: ExcelJS.BorderStyle, hex: string): Partial<ExcelJS.Border> => ({
    style,
    color: { argb: argb(hex) },
});

export function boxBorder(hex: string, style: ExcelJS.BorderStyle = 'thin'): Partial<ExcelJS.Borders> {
    const side = line(style, hex);
    return { top: side, left: side, bottom: side, right: side };
}

const pad2 = (value: number) => String(value).padStart(2, '0');

export function colLetter(col: number): string {
    let n = col;
    let out = '';
    while (n > 0) {
        const rem = (n - 1) % 26;
        out = String.fromCharCode(65 + rem) + out;
        n = Math.floor((n - 1) / 26);
    }
    return out;
}

function columnIndex(key: EquipmentExcelKey): number {
    return EQUIPMENT_EXCEL_COLUMNS.findIndex(col => col.key === key) + 1;
}

function rangeForColumn(key: EquipmentExcelKey, firstRow: number, lastRow: number): string {
    const letter = colLetter(columnIndex(key));
    return `${letter}${firstRow}:${letter}${lastRow}`;
}

function uniqueStrings(values: readonly string[]): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of values) {
        const value = String(raw ?? '').trim();
        if (!value) continue;
        const dedupe = value.toLowerCase();
        if (seen.has(dedupe)) continue;
        seen.add(dedupe);
        out.push(value);
    }
    return out;
}

function sortStrings(values: readonly string[]): string[] {
    return [...values].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}

function textValue(value: unknown): string {
    if (value === null || value === undefined) return '';
    return String(value).trim();
}

export function formatTimestamp(date: Date): string {
    return `${date.getDate()} ${MONTH_SHORT[date.getMonth()]} ${date.getFullYear()}, ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function formatDateShort(date: Date): string {
    return `${date.getDate()} ${MONTH_SHORT[date.getMonth()]} ${date.getFullYear()}`;
}

export function applyColumnWidths(ws: ExcelJS.Worksheet, widths: readonly number[]): void {
    widths.forEach((width, index) => {
        ws.getColumn(index + 1).width = width;
    });
}

export function createWorkbook(title: string, subject: string, description: string, timestamp: Date): ExcelJS.Workbook {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Fire Safety System Hub';
    workbook.lastModifiedBy = 'Fire Safety System Hub';
    workbook.company = 'Fire Safety System Hub';
    workbook.title = title;
    workbook.subject = subject;
    workbook.description = description;
    workbook.keywords = 'fire safety, equipment, masterlist';
    workbook.created = timestamp;
    workbook.modified = timestamp;
    workbook.calcProperties.fullCalcOnLoad = true;
    return workbook;
}

/* ------------------------------------------------------------------ */
/*  Shared worksheet building blocks                                   */
/* ------------------------------------------------------------------ */

export function writeBanner(ws: ExcelJS.Worksheet, lastCol: number, title: string): void {
    ws.mergeCells(1, 1, 1, lastCol);
    ws.mergeCells(2, 1, 2, lastCol);
    for (let c = 1; c <= lastCol; c++) {
        ws.getCell(1, c).fill = solid(COLORS.ink);
        ws.getCell(2, c).fill = solid(COLORS.ember);
    }
    const titleCell = ws.getCell(1, 1);
    titleCell.value = title;
    titleCell.font = { name: FONT_NAME, size: 16, bold: true, color: { argb: argb(COLORS.white) } };
    titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    ws.getRow(1).height = 36;
    ws.getRow(2).height = 5;
}

export function mergeRow(
    ws: ExcelJS.Worksheet,
    row: number,
    fromCol: number,
    toCol: number,
    value: ExcelJS.CellValue,
    opts: {
        height?: number;
        fill?: string;
        font?: Partial<ExcelJS.Font>;
        alignment?: Partial<ExcelJS.Alignment>;
        border?: Partial<ExcelJS.Borders>;
    } = {},
): ExcelJS.Cell {
    if (toCol > fromCol) ws.mergeCells(row, fromCol, row, toCol);
    for (let c = fromCol; c <= toCol; c++) {
        const cell = ws.getCell(row, c);
        if (opts.fill) cell.fill = solid(opts.fill);
        if (opts.border) cell.border = opts.border;
    }
    const cell = ws.getCell(row, fromCol);
    cell.value = value;
    if (opts.font) cell.font = opts.font;
    if (opts.alignment) cell.alignment = opts.alignment;
    if (opts.height !== undefined) ws.getRow(row).height = opts.height;
    return cell;
}

export function writeInfoStrip(ws: ExcelJS.Worksheet, row: number, lastCol: number, value: ExcelJS.CellValue, height = 26): void {
    mergeRow(ws, row, 1, lastCol, value, {
        height,
        fill: COLORS.zebra,
        alignment: { vertical: 'middle', horizontal: 'left', indent: 1, wrapText: false },
        border: { bottom: line('thin', COLORS.border) },
    });
}

export const stripLabelFont = (): Partial<ExcelJS.Font> => ({
    name: FONT_NAME,
    size: 9,
    bold: true,
    color: { argb: argb(COLORS.emberDark) },
});

export const stripTextFont = (): Partial<ExcelJS.Font> => ({
    name: FONT_NAME,
    size: 9,
    color: { argb: argb(COLORS.textSoft) },
});

function reportStrip(value: string): ExcelJS.CellRichTextValue {
    return {
        richText: [
            { text: 'REPORT   ', font: stripLabelFont() },
            { text: value, font: stripTextFont() },
        ],
    };
}

export function styleTableHeader(cell: ExcelJS.Cell, bottomStyle: 'thin' | 'medium' | 'thick' = 'thin', bottomColor: string = COLORS.ink): void {
    cell.font = { name: FONT_NAME, size: 10, bold: true, color: { argb: argb(COLORS.white) } };
    cell.fill = solid(COLORS.inkSoft);
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
        top: line('thin', COLORS.ink),
        bottom: line(bottomStyle, bottomColor),
        left: line('thin', '334155'),
        right: line('thin', '334155'),
    };
}

export function writeSectionBar(ws: ExcelJS.Worksheet, row: number, fromCol: number, toCol: number, title: string): void {
    mergeRow(ws, row, fromCol, toCol, title, {
        height: 24,
        fill: COLORS.emberDark,
        font: { name: FONT_NAME, size: 10, bold: true, color: { argb: argb(COLORS.white) } },
        alignment: { vertical: 'middle', horizontal: 'left', indent: 1 },
    });
}

export function applyPrintSetup(
    ws: ExcelJS.Worksheet,
    opts: { printTitlesRow?: string; headerLeft: string; headerRight: string; footerLeft: string; pageNumbers?: boolean },
): void {
    const pageSetup: Partial<ExcelJS.PageSetup> = {
        paperSize: 9,
        orientation: 'landscape',
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
        horizontalCentered: true,
        margins: { left: 0.3, right: 0.3, top: 0.55, bottom: 0.6, header: 0.25, footer: 0.25 },
    };
    if (opts.printTitlesRow) pageSetup.printTitlesRow = opts.printTitlesRow;
    ws.pageSetup = pageSetup;
    ws.headerFooter = {
        oddHeader: `&L&"Calibri,Bold"&9${opts.headerLeft}&R&9${opts.headerRight}`,
        oddFooter: `&L&8${opts.footerLeft}${opts.pageNumbers === false ? '' : '&R&8Page &P of &N'}`,
    };
}

export type KpiBlock = { from: number; to: number; label: string; value: string; valueColor: string };

export function addKpiStrip(ws: ExcelJS.Worksheet, row: number, blocks: readonly KpiBlock[]): void {
    ws.getRow(row).height = 28;
    blocks.forEach((block, index) => {
        const bg = index % 2 === 0 ? COLORS.white : COLORS.zebra;
        const value: ExcelJS.CellRichTextValue = {
            richText: [
                { text: `${block.label}   `, font: { name: FONT_NAME, size: 9, bold: true, color: { argb: argb(COLORS.muted) } } },
                { text: block.value, font: { name: FONT_NAME, size: 14, bold: true, color: { argb: argb(block.valueColor) } } },
            ],
        };
        mergeRow(ws, row, block.from, block.to, value, {
            fill: bg,
            alignment: { vertical: 'middle', horizontal: 'left', indent: 1 },
            border: {
                top: line('thin', COLORS.border),
                bottom: line('thin', COLORS.border),
                left: line('thin', COLORS.border),
                right: line('thin', COLORS.border),
            },
        });
    });
}

/* ------------------------------------------------------------------ */
/*  Template workbook                                                  */
/* ------------------------------------------------------------------ */

export type EquipmentTemplateOptions = {
    pics?: readonly string[];
    entities?: readonly string[];
    facilities?: readonly string[];
    areas?: readonly string[];
    extinguisherTypes?: readonly string[];
    generatedAt?: Date;
} & ExportProgressOptions;

type TemplateLists = {
    equipmentTypes: string[];
    extinguisherTypes: string[];
    pics: string[];
    entities: string[];
    facilities: string[];
    areas: string[];
};

type DataValidationHost = {
    dataValidations: {
        add(address: string, validation: ExcelJS.DataValidation): void;
    };
};

function writeTemplateDataSheet(ws: ExcelJS.Worksheet, lists: TemplateLists): void {
    applyColumnWidths(ws, EQUIPMENT_EXCEL_COLUMNS.map(col => col.width));
    writeBanner(ws, LAST_COL, 'FIRE SAFETY EQUIPMENT MASTERLIST  —  IMPORT TEMPLATE');
    mergeRow(ws, 3, 1, LAST_COL, {
        richText: [
            { text: 'HOW TO USE   ', font: stripLabelFont() },
            {
                text: 'Enter one item per row from row 5. Required columns: ID, Type, Entity, Facility, Area, Location. Use the dropdowns where available; PIC names must match the Lists sheet. Dates: YYYY-MM-DD.',
                font: stripTextFont(),
            },
        ],
    } as ExcelJS.CellRichTextValue, {
        height: 26,
        fill: COLORS.zebra,
        alignment: { vertical: 'middle', horizontal: 'left', indent: 1 },
        border: { bottom: line('thin', COLORS.border) },
    });

    ws.getRow(TEMPLATE_HEADER_ROW).height = 32;
    EQUIPMENT_EXCEL_COLUMNS.forEach((col, index) => {
        const cell = ws.getCell(TEMPLATE_HEADER_ROW, index + 1);
        cell.value = col.header;
        styleTableHeader(cell, 'medium', COLORS.ember);
        cell.note = `${col.required ? 'Required' : 'Optional'} · ${col.format}\n${col.guidance}\nExample: ${col.example}`;
    });

    const rowBorder = boxBorder(COLORS.borderSoft);
    const whiteFill = solid(COLORS.white);
    const zebraFill = solid(COLORS.zebra);
    for (let r = TEMPLATE_FIRST_DATA_ROW; r <= TEMPLATE_LAST_DATA_ROW; r++) {
        ws.getRow(r).height = 20;
        const fill = r % 2 === 0 ? zebraFill : whiteFill;
        for (let c = 1; c <= LAST_COL; c++) {
            const col = EQUIPMENT_EXCEL_COLUMNS[c - 1];
            const cell = ws.getCell(r, c);
            cell.font = { name: FONT_NAME, size: 10, color: { argb: argb(COLORS.text) } };
            cell.fill = fill;
            cell.border = rowBorder;
            cell.alignment = {
                vertical: 'middle',
                horizontal: col.key === 'weight_kg' ? 'right' : (col.key === 'start_date' || col.key === 'expire_date') ? 'center' : 'left',
            };
            if (col.key === 'no_id') cell.numFmt = '@';
            else if (col.key === 'start_date' || col.key === 'expire_date') cell.numFmt = 'yyyy-mm-dd';
            else if (col.key === 'weight_kg') cell.numFmt = '0.0#';
        }
    }

    const validations = (ws as unknown as DataValidationHost).dataValidations;
    const columnRange = (key: EquipmentExcelKey) => rangeForColumn(key, TEMPLATE_FIRST_DATA_ROW, TEMPLATE_LAST_DATA_ROW);

    // Equipment type: strict dropdown.
    validations.add(columnRange('type'), {
        type: 'list',
        formulae: [`Lists!$A$2:$A$${lists.equipmentTypes.length + 1}`],
        allowBlank: true,
        showErrorMessage: true,
        errorStyle: 'stop',
        errorTitle: 'Invalid equipment type',
        error: 'Choose Fire Alarm, Fire Hydrant, Emergency Lamp, or Fire Extinguisher from the list.',
        showInputMessage: true,
        promptTitle: 'Equipment Type',
        prompt: 'Select the equipment category from the dropdown.',
    });

    // Suggestion lists: dropdown is offered but free text stays allowed.
    const addSuggestionList = (key: EquipmentExcelKey, formula: string) => {
        validations.add(columnRange(key), {
            type: 'list',
            formulae: [formula],
            allowBlank: true,
            showErrorMessage: false,
            showInputMessage: false,
        });
    };
    addSuggestionList('extinguisher_type', `Lists!$B$2:$B$${lists.extinguisherTypes.length + 1}`);
    if (lists.entities.length > 0) addSuggestionList('entity', `Lists!$D$2:$D$${lists.entities.length + 1}`);
    if (lists.facilities.length > 0) addSuggestionList('facility', `Lists!$E$2:$E$${lists.facilities.length + 1}`);
    if (lists.areas.length > 0) addSuggestionList('area', `Lists!$F$2:$F$${lists.areas.length + 1}`);

    if (lists.pics.length > 0) {
        const picFormula = `Lists!$C$2:$C$${lists.pics.length + 1}`;
        (['pic_1', 'pic_2'] as const).forEach(key => {
            const label = key === 'pic_1' ? 'PIC 1' : 'PIC 2';
            validations.add(columnRange(key), {
                type: 'list',
                formulae: [picFormula],
                allowBlank: true,
                showErrorMessage: true,
                errorStyle: 'warning',
                errorTitle: 'PIC name not on the list',
                error: 'This name is not in the PIC list. The row can still be imported, but the PIC stays unassigned unless the name matches exactly.',
                showInputMessage: true,
                promptTitle: label,
                prompt: 'Choose a PIC name from the dropdown (must match the app).',
            });
        });
    }

    validations.add(columnRange('weight_kg'), {
        type: 'decimal',
        operator: 'between',
        formulae: [0, 100000],
        allowBlank: true,
        showErrorMessage: true,
        errorStyle: 'warning',
        errorTitle: 'Invalid weight',
        error: 'Enter the weight as a number in kilograms (e.g. 6 or 4.5).',
        showInputMessage: true,
        promptTitle: 'Weight (Kg)',
        prompt: 'Numeric weight in kilograms.',
    });

    (['start_date', 'expire_date'] as const).forEach(key => {
        const label = key === 'start_date' ? 'Start Date' : 'Expire Date';
        validations.add(columnRange(key), {
            type: 'date',
            operator: 'between',
            formulae: [TEMPLATE_MIN_DATE, TEMPLATE_MAX_DATE],
            allowBlank: true,
            showErrorMessage: true,
            errorStyle: 'warning',
            errorTitle: 'Invalid date',
            error: 'Enter a valid date in YYYY-MM-DD format (e.g. 2027-01-15).',
            showInputMessage: true,
            promptTitle: label,
            prompt: 'Use YYYY-MM-DD (e.g. 2027-01-15).',
        });
    });

    // Expiry highlighting, mirroring the dashboard's 30-day rule.
    const expireLetter = colLetter(columnIndex('expire_date'));
    ws.addConditionalFormatting({
        ref: rangeForColumn('expire_date', TEMPLATE_FIRST_DATA_ROW, TEMPLATE_LAST_DATA_ROW),
        rules: [
            {
                type: 'expression',
                priority: 1,
                formulae: [`AND($B${TEMPLATE_FIRST_DATA_ROW}="Fire Extinguisher",$${expireLetter}${TEMPLATE_FIRST_DATA_ROW}<>"",$${expireLetter}${TEMPLATE_FIRST_DATA_ROW}<TODAY())`],
                style: {
                    fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: argb(COLORS.dangerBg) }, fgColor: { argb: argb(COLORS.dangerBg) } },
                    font: { color: { argb: argb(COLORS.dangerText) }, bold: true },
                },
            },
            {
                type: 'expression',
                priority: 2,
                formulae: [`AND($B${TEMPLATE_FIRST_DATA_ROW}="Fire Extinguisher",$${expireLetter}${TEMPLATE_FIRST_DATA_ROW}<>"",$${expireLetter}${TEMPLATE_FIRST_DATA_ROW}>=TODAY(),$${expireLetter}${TEMPLATE_FIRST_DATA_ROW}<=TODAY()+30)`],
                style: {
                    fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: argb(COLORS.warnBg) }, fgColor: { argb: argb(COLORS.warnBg) } },
                    font: { color: { argb: argb(COLORS.warnText) }, bold: true },
                },
            },
        ],
    });

    ws.autoFilter = `A${TEMPLATE_HEADER_ROW}:${colLetter(LAST_COL)}${TEMPLATE_LAST_DATA_ROW}`;
    ws.views = [{ state: 'frozen', xSplit: 1, ySplit: TEMPLATE_HEADER_ROW, topLeftCell: `B${TEMPLATE_FIRST_DATA_ROW}` }];
    applyPrintSetup(ws, {
        printTitlesRow: `${TEMPLATE_HEADER_ROW}:${TEMPLATE_HEADER_ROW}`,
        headerLeft: 'Fire Safety Equipment Masterlist',
        headerRight: 'Import Template',
        footerLeft: 'Fire Safety System Hub  •  Equipment import template',
    });
}

function addInstructionsSheet(workbook: ExcelJS.Workbook, lists: TemplateLists, timestamp: Date): void {
    const ws = workbook.addWorksheet('Instructions', { properties: { tabColor: { argb: argb(COLORS.inkSoft) } } });
    const LAST = 6;
    applyColumnWidths(ws, [8, 20, 11, 19, 26, 50]);
    writeBanner(ws, LAST, 'HOW TO USE THIS TEMPLATE');
    mergeRow(ws, 3, 1, LAST, {
        richText: [
            { text: 'OVERVIEW   ', font: stripLabelFont() },
            {
                text: `Prepare records on the Equipment Data sheet, then import the saved workbook from the dashboard. Generated ${formatDateShort(timestamp)}.`,
                font: stripTextFont(),
            },
        ],
    } as ExcelJS.CellRichTextValue, {
        height: 26,
        fill: COLORS.zebra,
        alignment: { vertical: 'middle', horizontal: 'left', indent: 1 },
        border: { bottom: line('thin', COLORS.border) },
    });

    /* ---- Page 1: how to use ---- */
    let row = 5;
    writeSectionBar(ws, row, 1, LAST, 'STEP-BY-STEP');
    row += 1;

    const steps = [
        'Open the Equipment Data sheet and enter one item per row, starting at row 5.',
        'Fill in the required columns: ID, Type, Entity, Facility, Area, and Location.',
        'Use the dropdown lists where available. PIC names must match a name shown in the Available PIC Names section on the next page.',
        'For Fire Extinguishers, also fill in Extinguisher Type, Weight (Kg), Start Date, and Expire Date (YYYY-MM-DD). Dates that are expired or due within 30 days highlight automatically.',
        'Save the workbook, then use Tools → Import Excel in the dashboard. Rows without both ID and Type are skipped.',
    ];
    steps.forEach((text, index) => {
        const numCell = ws.getCell(row, 1);
        numCell.value = pad2(index + 1);
        numCell.font = { name: FONT_NAME, size: 11, bold: true, color: { argb: argb(COLORS.emberDark) } };
        numCell.fill = solid(COLORS.accentSoft);
        numCell.alignment = { vertical: 'middle', horizontal: 'center' };
        numCell.border = { bottom: line('thin', COLORS.border) };
        mergeRow(ws, row, 2, LAST, text, {
            height: text.length > 120 ? 30 : 24,
            fill: index % 2 === 0 ? COLORS.white : COLORS.zebra,
            font: { name: FONT_NAME, size: 10, color: { argb: argb(COLORS.text) } },
            alignment: { vertical: 'middle', horizontal: 'left', indent: 1, wrapText: true },
            border: { bottom: line('thin', COLORS.borderSoft) },
        });
        row += 1;
    });

    row += 1;
    writeSectionBar(ws, row, 1, LAST, 'IMPORT RULES & TIPS');
    row += 1;
    const tips = [
        'Only the first sheet that contains the import headers is read. The Instructions and Lists sheets are ignored.',
        'Required columns: ID, Type, Entity, Facility, Area, Location. PIC columns are optional but only match when the name is identical to a PIC in the app.',
        'Dates use YYYY-MM-DD (e.g. 2027-01-15). Excel date cells are converted automatically.',
        'Weight (Kg) must be a number (e.g. 6 or 4.5).',
        'Import inserts new records. Check for duplicate IDs before importing the same file twice.',
        'The Lists sheet stores dropdown values and is hidden. Unhide it in Excel if you want to review or extend the lists.',
    ];
    tips.forEach((tip, index) => {
        mergeRow(ws, row, 1, LAST, `•  ${tip}`, {
            height: tip.length > 120 ? 30 : 22,
            fill: index % 2 === 0 ? COLORS.white : COLORS.zebra,
            font: { name: FONT_NAME, size: 9.5, color: { argb: argb(COLORS.textSoft) } },
            alignment: { vertical: 'middle', horizontal: 'left', indent: 1, wrapText: true },
            border: { bottom: line('thin', COLORS.borderSoft) },
        });
        row += 1;
    });

    // Force page 2 to start at the Field Guide so the guide and PIC list stay together.
    ws.getRow(row - 1).addPageBreak();

    /* ---- Page 2: field guide + PIC names ---- */
    row += 1;
    writeSectionBar(ws, row, 1, LAST, 'FIELD GUIDE');
    row += 1;

    const guideHeaders = ['Column', 'Field', 'Required', 'Format', 'Example', 'Notes'];
    guideHeaders.forEach((label, i) => {
        const cell = ws.getCell(row, i + 1);
        cell.value = label;
        cell.font = { name: FONT_NAME, size: 10, bold: true, color: { argb: argb(COLORS.white) } };
        cell.fill = solid(COLORS.inkSoft);
        cell.alignment = { vertical: 'middle', horizontal: i === 0 ? 'center' : 'left', indent: i === 0 ? 0 : 1, wrapText: true };
        cell.border = { bottom: line('medium', COLORS.ember), top: line('thin', COLORS.ink) };
    });
    ws.getRow(row).height = 26;
    row += 1;

    EQUIPMENT_EXCEL_COLUMNS.forEach((col, index) => {
        const bg = index % 2 === 0 ? COLORS.white : COLORS.zebra;
        const values: Array<{ text: string; font?: Partial<ExcelJS.Font>; align?: Partial<ExcelJS.Alignment> }> = [
            { text: colLetter(index + 1), font: { name: FONT_NAME, size: 10, bold: true, color: { argb: argb(COLORS.muted) } }, align: { horizontal: 'center' } },
            { text: col.header, font: { name: FONT_NAME, size: 10, bold: true, color: { argb: argb(COLORS.text) } } },
            col.required
                ? { text: 'Yes', font: { name: FONT_NAME, size: 10, bold: true, color: { argb: argb(COLORS.dangerText) } }, align: { horizontal: 'center' } }
                : { text: 'No', font: { name: FONT_NAME, size: 10, color: { argb: argb(COLORS.muted) } }, align: { horizontal: 'center' } },
            { text: col.format },
            { text: col.example, font: { name: FONT_NAME, size: 10, color: { argb: argb(COLORS.textSoft) } } },
            { text: col.guidance, font: { name: FONT_NAME, size: 9.5, color: { argb: argb(COLORS.textSoft) } } },
        ];
        values.forEach((entry, i) => {
            const cell = ws.getCell(row, i + 1);
            cell.value = entry.text;
            cell.font = entry.font ?? { name: FONT_NAME, size: 10, color: { argb: argb(COLORS.text) } };
            cell.fill = solid(bg);
            cell.alignment = {
                vertical: 'middle',
                horizontal: entry.align?.horizontal ?? 'left',
                indent: entry.align?.horizontal === 'center' ? 0 : 1,
                wrapText: i === 5,
            };
            cell.border = { bottom: line('thin', COLORS.borderSoft), left: line('thin', COLORS.borderSoft), right: line('thin', COLORS.borderSoft) };
        });
        ws.getRow(row).height = col.guidance.length > 70 ? 30 : 22;
        row += 1;
    });

    row += 1;
    writeSectionBar(ws, row, 1, LAST, 'AVAILABLE PIC NAMES');
    row += 1;
    const picText = lists.pics.length > 0
        ? lists.pics.join('   •   ')
        : 'No PICs are available yet. Add PICs in the dashboard (Manage PICs) before importing PIC names.';
    const picLines = Math.max(1, Math.ceil(picText.length / 115));
    mergeRow(ws, row, 1, LAST, picText, {
        height: Math.max(24, picLines * 16 + 10),
        fill: COLORS.white,
        font: { name: FONT_NAME, size: 10, color: { argb: argb(COLORS.text) } },
        alignment: { vertical: 'middle', horizontal: 'left', indent: 1, wrapText: true },
        border: boxBorder(COLORS.borderSoft),
    });

    applyPrintSetup(ws, {
        headerLeft: 'Fire Safety Equipment Masterlist',
        headerRight: 'Import Template — Instructions',
        footerLeft: 'Fire Safety System Hub  •  Equipment import template',
        pageNumbers: false,
    });
}

function addListsSheet(workbook: ExcelJS.Workbook, lists: TemplateLists): void {
    const ws = workbook.addWorksheet('Lists', {
        state: 'hidden',
        properties: { tabColor: { argb: argb(COLORS.muted) } },
    });
    applyColumnWidths(ws, [24, 24, 34, 36, 26, 26]);
    const headers = ['Equipment Types', 'Extinguisher Types', 'PIC Names', 'Entities', 'Facilities', 'Areas'];
    headers.forEach((label, index) => {
        const cell = ws.getCell(1, index + 1);
        cell.value = label;
        styleTableHeader(cell, 'medium', COLORS.ember);
    });
    ws.getRow(1).height = 24;

    const columns: readonly (readonly string[])[] = [
        lists.equipmentTypes,
        lists.extinguisherTypes,
        lists.pics,
        lists.entities,
        lists.facilities,
        lists.areas,
    ];
    columns.forEach((values, colIndex) => {
        values.forEach((value, rowIndex) => {
            const cell = ws.getCell(rowIndex + 2, colIndex + 1);
            cell.value = value;
            cell.font = { name: FONT_NAME, size: 10, color: { argb: argb(COLORS.text) } };
            cell.fill = solid(rowIndex % 2 === 0 ? COLORS.white : COLORS.zebra);
            cell.alignment = { vertical: 'middle', horizontal: 'left' };
            cell.border = { bottom: line('thin', COLORS.borderSoft) };
        });
    });
}

export function buildEquipmentTemplateWorkbook(options: EquipmentTemplateOptions = {}): ExcelJS.Workbook {
    const timestamp = options.generatedAt ?? new Date();
    const workbook = createWorkbook(
        'Fire Safety Equipment Import Template',
        'Fire Safety Equipment Masterlist',
        'Styled import template for the Fire Safety Equipment Masterlist.',
        timestamp,
    );
    const lists: TemplateLists = {
        equipmentTypes: [...EQUIPMENT_TYPE_OPTIONS],
        extinguisherTypes: uniqueStrings([...EXTINGUISHER_TYPE_SUGGESTIONS, ...(options.extinguisherTypes ?? [])]),
        pics: sortStrings(uniqueStrings(options.pics ?? [])),
        entities: sortStrings(uniqueStrings(options.entities ?? [])),
        facilities: sortStrings(uniqueStrings(options.facilities ?? [])),
        areas: sortStrings(uniqueStrings(options.areas ?? [])),
    };

    const dataSheet = workbook.addWorksheet('Equipment Data', {
        properties: { tabColor: { argb: argb(COLORS.ember) } },
    });
    writeTemplateDataSheet(dataSheet, lists);
    addInstructionsSheet(workbook, lists, timestamp);
    addListsSheet(workbook, lists);
    return workbook;
}

/* ------------------------------------------------------------------ */
/*  Export workbook                                                    */
/* ------------------------------------------------------------------ */

export type EquipmentExportRow = {
    no_id?: string | null;
    type?: string | null;
    entity?: string | null;
    facility?: string | null;
    area?: string | null;
    location?: string | null;
    zone?: string | null;
    placement?: string | null;
    extinguisher_type?: string | null;
    weight_kg?: string | number | null;
    start_date?: string | null;
    expire_date?: string | null;
    pic_1?: string | null;
    pic_2?: string | null;
};

export type EquipmentExportFilter = { label: string; value: string };

export type EquipmentExportOptions = {
    rows: readonly EquipmentExportRow[];
    filters?: readonly EquipmentExportFilter[];
    totalRecords?: number;
    generatedAt?: Date;
} & ExportProgressOptions;

type RowSummary = { total: number; expired: number; expiring: number; missingPic: number };

type WatchlistItem = { row: EquipmentExportRow; days: number; expireDate: string };

type EquipmentStats = RowSummary & {
    byType: Array<RowSummary & { label: string }>;
    byEntity: Array<RowSummary & { label: string }>;
    watchlist: WatchlistItem[];
};

function emptySummary(): RowSummary {
    return { total: 0, expired: 0, expiring: 0, missingPic: 0 };
}

function validIso(y: number, m: number, d: number): string | null {
    if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
    if (y < 1900 || y > 9999 || m < 1 || m > 12 || d < 1 || d > 31) return null;
    const check = new Date(Date.UTC(y, m - 1, d));
    if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null;
    return `${y}-${pad2(m)}-${pad2(d)}`;
}

function isoToUtcDate(value: unknown): Date | null {
    const raw = value instanceof Date ? isoFromDate(value) : textValue(value);
    const match = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(raw);
    if (!match) return null;
    const iso = validIso(Number(match[1]), Number(match[2]), Number(match[3]));
    if (!iso) return null;
    return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
}

function isoFromDate(date: Date): string {
    if (Number.isNaN(date.getTime())) return '';
    const useUtc = date.getUTCHours() === 0 && date.getUTCMinutes() === 0 && date.getUTCSeconds() === 0;
    return useUtc
        ? `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`
        : `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function fireExtinguisherExpiry(row: EquipmentExportRow, now: Date): { days: number; iso: string } | null {
    if (textValue(row.type) !== 'Fire Extinguisher') return null;
    const expire = isoToUtcDate(row.expire_date);
    if (!expire) return null;
    const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    const days = Math.round((expire.getTime() - todayUtc) / 86400000);
    return { days, iso: isoFromDate(expire) };
}

function summarizeEquipment(rows: readonly EquipmentExportRow[], now: Date): EquipmentStats {
    const total = emptySummary();
    const byTypeMap = new Map<string, RowSummary>();
    const byEntityMap = new Map<string, RowSummary>();
    const watchlist: WatchlistItem[] = [];
    const addRow = (target: RowSummary, expiry: { days: number } | null, missingPic: boolean) => {
        target.total += 1;
        if (missingPic) target.missingPic += 1;
        if (expiry) {
            if (expiry.days < 0) target.expired += 1;
            else if (expiry.days <= 30) target.expiring += 1;
        }
    };

    for (const row of rows) {
        const expiry = fireExtinguisherExpiry(row, now);
        const missingPic = !textValue(row.pic_1) || !textValue(row.pic_2);
        addRow(total, expiry, missingPic);

        const typeKey = textValue(row.type) || 'Unspecified';
        let typeSummary = byTypeMap.get(typeKey);
        if (!typeSummary) {
            typeSummary = emptySummary();
            byTypeMap.set(typeKey, typeSummary);
        }
        addRow(typeSummary, expiry, missingPic);

        const entityKey = textValue(row.entity) || '(No entity)';
        let entitySummary = byEntityMap.get(entityKey);
        if (!entitySummary) {
            entitySummary = emptySummary();
            byEntityMap.set(entityKey, entitySummary);
        }
        addRow(entitySummary, expiry, missingPic);

        if (expiry && expiry.days <= 30) watchlist.push({ row, days: expiry.days, expireDate: expiry.iso });
    }

    const fixedTypes = EQUIPMENT_TYPE_OPTIONS as readonly string[];
    const extraTypes = [...byTypeMap.keys()].filter(type => !fixedTypes.includes(type)).sort((a, b) => a.localeCompare(b));
    const orderedTypes = [...fixedTypes.filter(type => byTypeMap.has(type)), ...extraTypes];
    const byType = orderedTypes.map(label => ({ label, ...byTypeMap.get(label)! }));
    const byEntity = [...byEntityMap.entries()]
        .map(([label, summary]) => ({ label, ...summary }))
        .sort((a, b) => b.total - a.total || a.label.localeCompare(b.label));
    watchlist.sort((a, b) => a.days - b.days || a.expireDate.localeCompare(b.expireDate) || textValue(a.row.no_id).localeCompare(textValue(b.row.no_id)));

    return { ...total, byType, byEntity, watchlist };
}

function exportCellValue(row: EquipmentExportRow, key: EquipmentExcelKey): ExcelJS.CellValue {
    switch (key) {
        case 'no_id':
        case 'type':
        case 'entity':
        case 'facility':
        case 'area':
        case 'location':
        case 'zone':
        case 'placement':
        case 'extinguisher_type':
        case 'pic_1':
        case 'pic_2':
            return textValue(row[key]) || null;
        case 'weight_kg': {
            const raw = textValue(row.weight_kg);
            if (!raw) return null;
            const parsed = Number(raw.replace(',', '.'));
            return Number.isFinite(parsed) ? parsed : raw;
        }
        case 'start_date':
        case 'expire_date': {
            const parsed = isoToUtcDate(row[key]);
            return parsed ?? (textValue(row[key]) || null);
        }
        default:
            return null;
    }
}

function exportScopeText(options: EquipmentExportOptions): string {
    const filters = options.filters ?? [];
    return filters.length > 0
        ? filters.map(filter => `${filter.label}: ${filter.value}`).join('   •   ')
        : 'All records';
}

function exportCountText(options: EquipmentExportOptions): string {
    const count = options.rows.length;
    const noun = count === 1 ? 'record' : 'records';
    if (options.totalRecords !== undefined && options.totalRecords > count) {
        return `${count} of ${options.totalRecords} records`;
    }
    return `${count} ${noun}`;
}

function writeExportDataSheet(workbook: ExcelJS.Workbook, options: EquipmentExportOptions, stats: EquipmentStats, timestamp: Date): void {
    const EXPORT_LAST_COL = LAST_COL + 1;
    const ws = workbook.addWorksheet('Equipment Data', {
        properties: { tabColor: { argb: argb(COLORS.ember) } },
    });
    applyColumnWidths(ws, [6, ...EQUIPMENT_EXCEL_COLUMNS.map(col => col.width)]);
    writeBanner(ws, EXPORT_LAST_COL, 'FIRE SAFETY EQUIPMENT MASTERLIST');
    writeInfoStrip(ws, 3, EXPORT_LAST_COL, reportStrip(
        `Exported ${formatTimestamp(timestamp)}   •   ${exportScopeText(options)}   •   ${exportCountText(options)}`,
    ));
    addKpiStrip(ws, 4, [
        { from: 1, to: 4, label: 'TOTAL RECORDS', value: String(stats.total), valueColor: COLORS.text },
        { from: 5, to: 7, label: 'EXPIRED', value: String(stats.expired), valueColor: stats.expired > 0 ? COLORS.dangerText : COLORS.textSoft },
        { from: 8, to: 10, label: 'EXPIRING ≤ 30 DAYS', value: String(stats.expiring), valueColor: stats.expiring > 0 ? COLORS.warnText : COLORS.textSoft },
        { from: 11, to: 15, label: 'MISSING PIC', value: String(stats.missingPic), valueColor: stats.missingPic > 0 ? COLORS.warnText : COLORS.textSoft },
    ]);

    ws.getRow(EXPORT_HEADER_ROW).height = 32;
    const noHeader = ws.getCell(EXPORT_HEADER_ROW, 1);
    noHeader.value = 'No.';
    styleTableHeader(noHeader, 'medium', COLORS.ember);
    EQUIPMENT_EXCEL_COLUMNS.forEach((col, index) => {
        const cell = ws.getCell(EXPORT_HEADER_ROW, index + 2);
        cell.value = col.header;
        styleTableHeader(cell, 'medium', COLORS.ember);
    });

    if (options.rows.length === 0) {
        mergeRow(ws, EXPORT_FIRST_DATA_ROW, 1, EXPORT_LAST_COL, 'No equipment records match the current filters.', {
            height: 32,
            fill: COLORS.zebra,
            font: { name: FONT_NAME, size: 10, italic: true, color: { argb: argb(COLORS.muted) } },
            alignment: { vertical: 'middle', horizontal: 'center' },
        });
    } else {
        const rowBorder = boxBorder(COLORS.borderSoft);
        const whiteFill = solid(COLORS.white);
        const zebraFill = solid(COLORS.zebra);
        options.rows.forEach((row, index) => {
            const r = EXPORT_FIRST_DATA_ROW + index;
            ws.getRow(r).height = 20;
            const fill = index % 2 === 1 ? zebraFill : whiteFill;
            const expiry = fireExtinguisherExpiry(row, timestamp);
            const noCell = ws.getCell(r, 1);
            noCell.value = index + 1;
            noCell.font = { name: FONT_NAME, size: 10, color: { argb: argb(COLORS.text) } };
            noCell.fill = fill;
            noCell.border = rowBorder;
            noCell.alignment = { vertical: 'middle', horizontal: 'center' };
            EQUIPMENT_EXCEL_COLUMNS.forEach((col, colIdx) => {
                const cell = ws.getCell(r, colIdx + 2);
                const value = exportCellValue(row, col.key);
                cell.value = value;
                cell.font = { name: FONT_NAME, size: 10, color: { argb: argb(COLORS.text) } };
                cell.fill = fill;
                cell.border = rowBorder;
                const isDateCol = col.key === 'start_date' || col.key === 'expire_date';
                cell.alignment = {
                    vertical: 'middle',
                    horizontal: col.key === 'weight_kg' ? 'right' : isDateCol ? 'center' : 'left',
                };
                if (col.key === 'no_id') cell.numFmt = '@';
                else if (isDateCol && value instanceof Date) cell.numFmt = 'yyyy-mm-dd';
                else if (col.key === 'weight_kg' && typeof value === 'number') cell.numFmt = '0.0#';
                if (col.key === 'expire_date' && expiry && expiry.days <= 30) {
                    const expired = expiry.days <= 0;
                    cell.fill = solid(expired ? COLORS.dangerBg : COLORS.warnBg);
                    cell.font = { name: FONT_NAME, size: 10, bold: true, color: { argb: argb(expired ? COLORS.dangerText : COLORS.warnText) } };
                }
            });
        });
        const lastRow = EXPORT_FIRST_DATA_ROW + options.rows.length - 1;
        ws.autoFilter = `A${EXPORT_HEADER_ROW}:${colLetter(EXPORT_LAST_COL)}${lastRow}`;
    }
    ws.views = [{ state: 'frozen', xSplit: 2, ySplit: EXPORT_HEADER_ROW, topLeftCell: `C${EXPORT_FIRST_DATA_ROW}` }];

    applyPrintSetup(ws, {
        printTitlesRow: `${EXPORT_HEADER_ROW}:${EXPORT_HEADER_ROW}`,
        headerLeft: 'Fire Safety Equipment Masterlist',
        headerRight: `Exported ${formatDateShort(timestamp)}`,
        footerLeft: 'Fire Safety System Hub  •  Equipment export',
    });
}

function writeSummaryTableHeader(ws: ExcelJS.Worksheet, row: number, labels: readonly string[]): void {
    labels.forEach((label, index) => {
        const cell = ws.getCell(row, index + 1);
        cell.value = label;
        cell.font = { name: FONT_NAME, size: 9.5, bold: true, color: { argb: argb(COLORS.text) } };
        cell.fill = solid(COLORS.headerSoft);
        cell.alignment = { vertical: 'middle', horizontal: index === 0 ? 'left' : 'center', indent: index === 0 ? 1 : 0, wrapText: true };
        cell.border = {
            top: line('thin', COLORS.border),
            bottom: line('medium', COLORS.ember),
            left: line('thin', COLORS.border),
            right: line('thin', COLORS.border),
        };
    });
    ws.getRow(row).height = 28;
}

function writeSummaryTableRow(
    ws: ExcelJS.Worksheet,
    row: number,
    values: ReadonlyArray<string | number>,
    options: { total?: boolean; striped?: boolean; numFmts?: ReadonlyArray<string | undefined> } = {},
): void {
    const bg = options.total ? COLORS.accentSoft : options.striped ? COLORS.zebra : COLORS.white;
    values.forEach((value, index) => {
        const cell = ws.getCell(row, index + 1);
        cell.value = value;
        cell.font = {
            name: FONT_NAME,
            size: 10,
            bold: !!options.total || index === 0,
            color: { argb: argb(index === 0 || options.total ? COLORS.text : COLORS.textSoft) },
        };
        cell.fill = solid(bg);
        cell.alignment = { vertical: 'middle', horizontal: index === 0 ? 'left' : 'right', indent: index === 0 ? 1 : 1 };
        cell.border = options.total
            ? { ...boxBorder(COLORS.border), top: line('medium', COLORS.ember) }
            : { bottom: line('thin', COLORS.borderSoft), left: line('thin', COLORS.borderSoft), right: line('thin', COLORS.borderSoft) };
        const numFmt = options.numFmts?.[index];
        if (numFmt) cell.numFmt = numFmt;
    });
    ws.getRow(row).height = 21;
}

const SUMMARY_WIDTHS: readonly number[] = [27, 12, 11, 15, 12, 13, 13, 13];
const SUMMARY_LAST_COL = SUMMARY_WIDTHS.length;
const SUMMARY_NUM_FMTS: ReadonlyArray<string | undefined> = [undefined, undefined, undefined, undefined, undefined, '0%', '0%', '0%'];

function summaryBreakdownValues(item: RowSummary & { label: string }, grandTotal: number): Array<string | number> {
    return [
        item.label,
        item.total,
        item.expired,
        item.expiring,
        item.missingPic,
        item.total > 0 ? (item.expired + item.expiring) / item.total : 0,
        grandTotal > 0 ? item.total / grandTotal : 0,
        item.total > 0 ? (item.total - item.missingPic) / item.total : 0,
    ];
}

function writeEquipmentSummaryTable(
    ws: ExcelJS.Worksheet,
    startRow: number,
    sectionTitle: string,
    firstHeader: string,
    items: ReadonlyArray<RowSummary & { label: string }>,
    totals: RowSummary,
    emptyMessage: string,
): number {
    let row = startRow;
    writeSectionBar(ws, row, 1, SUMMARY_LAST_COL, sectionTitle);
    row += 1;
    writeSummaryTableHeader(ws, row, [
        firstHeader,
        'Records',
        'Expired',
        'Expiring ≤ 30 days',
        'Missing PIC',
        'Expiry Watch Rate',
        'Share of Total',
        'PIC Coverage',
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
        items.forEach((item, index) => {
            writeSummaryTableRow(ws, row, summaryBreakdownValues(item, totals.total), {
                striped: index % 2 === 1,
                numFmts: SUMMARY_NUM_FMTS,
            });
            row += 1;
        });
    }
    writeSummaryTableRow(ws, row, summaryBreakdownValues({ ...totals, label: 'TOTAL' }, totals.total), {
        total: true,
        numFmts: SUMMARY_NUM_FMTS,
    });
    return row + 1;
}

function writeSummarySheet(workbook: ExcelJS.Workbook, options: EquipmentExportOptions, stats: EquipmentStats, timestamp: Date): void {
    const ws = workbook.addWorksheet('Summary', {
        properties: { tabColor: { argb: argb(COLORS.inkSoft) } },
    });
    applyColumnWidths(ws, SUMMARY_WIDTHS);
    writeBanner(ws, SUMMARY_LAST_COL, 'EQUIPMENT MASTERLIST SUMMARY');
    writeInfoStrip(ws, 3, SUMMARY_LAST_COL, reportStrip(
        `Generated ${formatTimestamp(timestamp)}   •   ${exportScopeText(options)}   •   ${exportCountText(options)}`,
    ));
    addKpiStrip(ws, 4, [
        { from: 1, to: 2, label: 'TOTAL RECORDS', value: String(stats.total), valueColor: COLORS.text },
        { from: 3, to: 4, label: 'EXPIRED', value: String(stats.expired), valueColor: stats.expired > 0 ? COLORS.dangerText : COLORS.textSoft },
        { from: 5, to: 6, label: 'EXPIRING ≤ 30 DAYS', value: String(stats.expiring), valueColor: stats.expiring > 0 ? COLORS.warnText : COLORS.textSoft },
        { from: 7, to: 8, label: 'MISSING PIC', value: String(stats.missingPic), valueColor: stats.missingPic > 0 ? COLORS.warnText : COLORS.textSoft },
    ]);

    let row = 5;
    row = writeEquipmentSummaryTable(ws, row, 'BY EQUIPMENT TYPE', 'Equipment Type', stats.byType, stats, 'No equipment records to summarise.');
    row += 1;
    row = writeEquipmentSummaryTable(ws, row, 'BY ENTITY', 'Entity', stats.byEntity, stats, 'No equipment records to summarise.');
    row += 1;

    writeSectionBar(ws, row, 1, SUMMARY_LAST_COL, 'HOW TO READ THIS SUMMARY');
    row += 1;
    const notes: Array<[string, string]> = [
        ['Export scope', `Selected filters: ${exportScopeText(options)}. Includes every filtered record (${exportCountText(options)}), not only the rows visible on one page.`],
        ['Expired', 'Fire Extinguisher whose Expire Date is before today.'],
        ['Expiring ≤ 30 days', 'Fire Extinguisher due to expire today or within the next 30 days. Both groups are listed on the "Expiry Watchlist" sheet.'],
        ['Missing PIC', 'Equipment with no PIC 1 or no PIC 2 assigned.'],
        ['Expiry Watch Rate', '(Expired + Expiring ≤ 30 days) divided by the records for that row. Only Fire Extinguishers carry an expiry date.'],
        ['PIC Coverage', 'Share of records that have both PIC 1 and PIC 2 assigned.'],
        ['Data sheets', 'The "Equipment Data" sheet lists every filtered record; the "Expiry Watchlist" sheet lists expired and soon-to-expire extinguishers.'],
    ];
    notes.forEach(([label, description], index) => {
        const bg = index % 2 === 0 ? COLORS.white : COLORS.zebra;
        const labelCell = ws.getCell(row, 1);
        labelCell.value = label;
        labelCell.font = { name: FONT_NAME, size: 9.5, bold: true, color: { argb: argb(COLORS.text) } };
        labelCell.fill = solid(bg);
        labelCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
        labelCell.border = { bottom: line('thin', COLORS.borderSoft) };
        mergeRow(ws, row, 2, SUMMARY_LAST_COL, description, {
            fill: bg,
            font: { name: FONT_NAME, size: 9.5, color: { argb: argb(COLORS.textSoft) } },
            alignment: { vertical: 'middle', horizontal: 'left', indent: 1, wrapText: true },
            border: { bottom: line('thin', COLORS.borderSoft) },
        });
        ws.getRow(row).height = Math.max(22, Math.ceil(description.length / 95) * 13 + 8);
        row += 1;
    });

    ws.views = [{ state: 'normal' }];
    applyPrintSetup(ws, {
        headerLeft: 'Fire Safety Equipment Masterlist',
        headerRight: 'Export Summary',
        footerLeft: 'Fire Safety System Hub  •  Equipment export summary',
    });
}

function writeWatchlistSheet(workbook: ExcelJS.Workbook, options: EquipmentExportOptions, stats: EquipmentStats, timestamp: Date): void {
    const ws = workbook.addWorksheet('Expiry Watchlist', {
        properties: { tabColor: { argb: argb(COLORS.ember) } },
    });
    const cols: Array<{ label: string; width: number }> = [
        { label: 'No.', width: 6 },
        { label: 'ID', width: 16 },
        { label: 'Type', width: 20 },
        { label: 'Entity', width: 30 },
        { label: 'Facility', width: 18 },
        { label: 'Location', width: 26 },
        { label: 'Expire Date', width: 14 },
        { label: 'Days Left', width: 11 },
        { label: 'Status', width: 18 },
        { label: 'PIC 1', width: 24 },
        { label: 'PIC 2', width: 24 },
    ];
    const LAST = cols.length;
    applyColumnWidths(ws, cols.map(col => col.width));
    writeBanner(ws, LAST, 'EXPIRY WATCHLIST  —  FIRE EXTINGUISHERS DUE WITHIN 30 DAYS');
    writeInfoStrip(ws, 3, LAST, reportStrip(
        `Generated ${formatTimestamp(timestamp)}   •   ${exportScopeText(options)}   •   ${stats.watchlist.length} ${stats.watchlist.length === 1 ? 'item needs' : 'items need'} attention`,
    ));
    const expiredCount = stats.watchlist.filter(item => item.days < 0).length;
    const dueSoonCount = stats.watchlist.length - expiredCount;
    addKpiStrip(ws, 4, [
        { from: 1, to: 4, label: 'EXPIRED', value: String(expiredCount), valueColor: expiredCount > 0 ? COLORS.dangerText : COLORS.textSoft },
        { from: 5, to: 7, label: 'EXPIRING ≤ 30 DAYS', value: String(dueSoonCount), valueColor: dueSoonCount > 0 ? COLORS.warnText : COLORS.textSoft },
        { from: 8, to: 11, label: 'TOTAL ON WATCHLIST', value: String(stats.watchlist.length), valueColor: COLORS.text },
    ]);

    ws.getRow(EXPORT_HEADER_ROW).height = 30;
    cols.forEach((col, index) => {
        const cell = ws.getCell(EXPORT_HEADER_ROW, index + 1);
        cell.value = col.label;
        styleTableHeader(cell, 'medium', COLORS.ember);
    });

    if (stats.watchlist.length === 0) {
        mergeRow(ws, EXPORT_FIRST_DATA_ROW, 1, LAST, 'No fire extinguishers are expired or expiring within the next 30 days.', {
            height: 32,
            fill: COLORS.successBg,
            font: { name: FONT_NAME, size: 10, bold: true, color: { argb: argb(COLORS.successText) } },
            alignment: { vertical: 'middle', horizontal: 'center' },
        });
        ws.views = [{ state: 'frozen', xSplit: 2, ySplit: EXPORT_HEADER_ROW, topLeftCell: `C${EXPORT_FIRST_DATA_ROW}` }];
    } else {
        const rowBorder = boxBorder(COLORS.borderSoft);
        const whiteFill = solid(COLORS.white);
        const zebraFill = solid(COLORS.zebra);
        stats.watchlist.forEach((item, index) => {
            const r = EXPORT_FIRST_DATA_ROW + index;
            ws.getRow(r).height = 20;
            const fill = index % 2 === 1 ? zebraFill : whiteFill;
            const danger = item.days <= 0;
            const status = item.days < 0
                ? `Expired ${Math.abs(item.days)}d ago`
                : item.days === 0
                    ? 'Expires today'
                    : `Due in ${item.days}d`;
            const values: Array<{ value: ExcelJS.CellValue; align: 'left' | 'center' | 'right'; numFmt?: string; highlight?: boolean }> = [
                { value: index + 1, align: 'center' },
                { value: textValue(item.row.no_id) || null, align: 'left' },
                { value: textValue(item.row.type) || null, align: 'left' },
                { value: textValue(item.row.entity) || null, align: 'left' },
                { value: textValue(item.row.facility) || null, align: 'left' },
                { value: textValue(item.row.location) || null, align: 'left' },
                { value: isoToUtcDate(item.expireDate), align: 'center', numFmt: 'yyyy-mm-dd', highlight: true },
                { value: item.days, align: 'right', numFmt: '+0;-0;0', highlight: true },
                { value: status, align: 'left', highlight: true },
                { value: textValue(item.row.pic_1) || null, align: 'left' },
                { value: textValue(item.row.pic_2) || null, align: 'left' },
            ];
            values.forEach((entry, colIdx) => {
                const cell = ws.getCell(r, colIdx + 1);
                cell.value = entry.value;
                cell.font = { name: FONT_NAME, size: 10, color: { argb: argb(COLORS.text) } };
                cell.fill = fill;
                cell.border = rowBorder;
                cell.alignment = { vertical: 'middle', horizontal: entry.align };
                if (entry.numFmt) cell.numFmt = entry.numFmt;
                if (entry.highlight) {
                    cell.fill = solid(danger ? COLORS.dangerBg : COLORS.warnBg);
                    cell.font = { name: FONT_NAME, size: 10, bold: true, color: { argb: argb(danger ? COLORS.dangerText : COLORS.warnText) } };
                }
            });
        });
        const lastRow = EXPORT_FIRST_DATA_ROW + stats.watchlist.length - 1;
        ws.autoFilter = `A${EXPORT_HEADER_ROW}:${colLetter(LAST)}${lastRow}`;
        ws.views = [{ state: 'frozen', xSplit: 2, ySplit: EXPORT_HEADER_ROW, topLeftCell: `C${EXPORT_FIRST_DATA_ROW}` }];
    }

    applyPrintSetup(ws, {
        printTitlesRow: `${EXPORT_HEADER_ROW}:${EXPORT_HEADER_ROW}`,
        headerLeft: 'Fire Safety Equipment Masterlist',
        headerRight: `Expiry watchlist  •  ${formatDateShort(timestamp)}`,
        footerLeft: 'Fire Safety System Hub  •  Expiry watchlist',
    });
}

export function buildEquipmentExportWorkbook(options: EquipmentExportOptions): ExcelJS.Workbook {
    const timestamp = options.generatedAt ?? new Date();
    const workbook = createWorkbook(
        'Fire Safety Equipment Masterlist Export',
        'Fire Safety Equipment Masterlist',
        'Export of the filtered Fire Safety Equipment Masterlist.',
        timestamp,
    );
    const stats = summarizeEquipment(options.rows, timestamp);
    // Summary first so it opens as the leading sheet in the workbook.
    writeSummarySheet(workbook, options, stats, timestamp);
    writeExportDataSheet(workbook, options, stats, timestamp);
    writeWatchlistSheet(workbook, options, stats, timestamp);
    return workbook;
}

/* ------------------------------------------------------------------ */
/*  Browser download wrappers                                          */
/* ------------------------------------------------------------------ */

export async function downloadWorkbook(
    workbook: ExcelJS.Workbook,
    filename: string,
    options: ExportProgressOptions = {},
): Promise<void> {
    const { onProgress, signal } = options;
    throwIfExportAborted(signal);
    await reportExportStage(onProgress, 'writing', filename);
    throwIfExportAborted(signal);
    const buffer = await workbook.xlsx.writeBuffer();
    throwIfExportAborted(signal);
    const blob = new Blob([buffer as unknown as BlobPart], { type: XLSX_MIME });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.rel = 'noopener';
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 15000);
    await reportExportStage(onProgress, 'done', filename);
}

export async function exportEquipmentTemplate(options: EquipmentTemplateOptions = {}): Promise<void> {
    const { onProgress, signal } = options;
    throwIfExportAborted(signal);
    await reportExportStage(onProgress, 'preparing', 'Collecting dropdown lists');
    throwIfExportAborted(signal);
    await reportExportStage(onProgress, 'building', 'Writing template sheets and validations');
    throwIfExportAborted(signal);
    const workbook = buildEquipmentTemplateWorkbook(options);
    await downloadWorkbook(workbook, EQUIPMENT_TEMPLATE_FILENAME, { onProgress, signal });
}

export async function exportEquipmentList(options: EquipmentExportOptions): Promise<void> {
    const { onProgress, signal } = options;
    throwIfExportAborted(signal);
    await reportExportStage(onProgress, 'preparing', exportRecordsDetail(options.rows.length, 'equipment row'));
    throwIfExportAborted(signal);
    await reportExportStage(onProgress, 'building', 'Writing summary, masterlist and expiry watchlist');
    throwIfExportAborted(signal);
    const workbook = buildEquipmentExportWorkbook(options);
    await downloadWorkbook(workbook, EQUIPMENT_EXPORT_FILENAME, { onProgress, signal });
}

/* ------------------------------------------------------------------ */
/*  Import parsing (xlsx reader, layout tolerant)                      */
/* ------------------------------------------------------------------ */

export type ImportedEquipmentRow = {
    no_id: string;
    type: string;
    entity: string;
    facility: string;
    area: string;
    location: string;
    zone: string;
    placement: string;
    extinguisher_type: string;
    weight_kg: string;
    start_date: string;
    expire_date: string;
    pic_1: string;
    pic_2: string;
};

const HEADER_ALIASES: Record<string, EquipmentExcelKey> = {
    id: 'no_id',
    equipmentid: 'no_id',
    equipmentno: 'no_id',
    noid: 'no_id',
    type: 'type',
    equipmenttype: 'type',
    category: 'type',
    entity: 'entity',
    company: 'entity',
    facility: 'facility',
    plant: 'facility',
    area: 'area',
    department: 'area',
    location: 'location',
    zone: 'zone',
    placement: 'placement',
    extinguishertype: 'extinguisher_type',
    exttype: 'extinguisher_type',
    weightkg: 'weight_kg',
    weight: 'weight_kg',
    startdate: 'start_date',
    expiredate: 'expire_date',
    expirydate: 'expire_date',
    pic1: 'pic_1',
    primarypic: 'pic_1',
    pic2: 'pic_2',
    secondarypic: 'pic_2',
};

function normalizeHeaderLabel(value: unknown): string {
    if (value === null || value === undefined) return '';
    return String(value).toLowerCase().replace(/[^a-z0-9]/g, '');
}

function findHeaderRow(matrix: readonly unknown[][]): { rowIndex: number; columns: Partial<Record<EquipmentExcelKey, number>> } | null {
    const limit = Math.min(matrix.length, 40);
    for (let r = 0; r < limit; r++) {
        const row = matrix[r] ?? [];
        const columns: Partial<Record<EquipmentExcelKey, number>> = {};
        for (let c = 0; c < row.length; c++) {
            const key = HEADER_ALIASES[normalizeHeaderLabel(row[c])];
            if (key && columns[key] === undefined) columns[key] = c;
        }
        if (columns.no_id !== undefined && columns.type !== undefined && Object.keys(columns).length >= 4) {
            return { rowIndex: r, columns };
        }
    }
    return null;
}

type SsfDateParts = { y?: number; m?: number; d?: number };

function excelSerialToIso(serial: number): string | null {
    if (!Number.isFinite(serial) || serial < 1 || serial > 2958466) return null;
    const ssf = XLSX.SSF as { parse_date_code(value: number): SsfDateParts | null | undefined };
    const parsed = ssf.parse_date_code(serial);
    if (!parsed || !parsed.y || !parsed.m || !parsed.d) return null;
    return validIso(parsed.y, parsed.m, parsed.d);
}

function importDateText(value: unknown): string {
    if (value === null || value === undefined) return '';
    if (typeof value === 'number') {
        return excelSerialToIso(value) ?? '';
    }
    if (value instanceof Date) {
        return isoFromDate(value);
    }
    const raw = String(value).trim();
    if (!raw) return '';
    if (/^\d{5}(\.\d+)?$/.test(raw)) {
        const fromSerial = excelSerialToIso(Number(raw));
        if (fromSerial) return fromSerial;
    }
    const isoMatch = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/.exec(raw);
    if (isoMatch) {
        return validIso(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3])) ?? raw;
    }
    const dmyMatch = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(raw);
    if (dmyMatch) {
        let day = Number(dmyMatch[1]);
        let month = Number(dmyMatch[2]);
        if (month > 12 && day <= 12) {
            const swap = day;
            day = month;
            month = swap;
        }
        return validIso(Number(dmyMatch[3]), month, day) ?? raw;
    }
    if (/[a-z]/i.test(raw)) {
        const parsed = new Date(raw);
        if (!Number.isNaN(parsed.getTime())) return dateToLocalIso(parsed);
    }
    return raw;
}

function dateToLocalIso(date: Date): string {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function importText(value: unknown): string {
    if (value === null || value === undefined) return '';
    if (value instanceof Date) return isoFromDate(value);
    return String(value).trim();
}

function parseSheetRows(ws: XLSX.WorkSheet): { matched: boolean; rows: ImportedEquipmentRow[] } {
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: null, blankrows: false });
    const header = findHeaderRow(matrix);
    if (!header) return { matched: false, rows: [] };

    const rows: ImportedEquipmentRow[] = [];
    for (let r = header.rowIndex + 1; r < matrix.length; r++) {
        const row = matrix[r] ?? [];
        const pick = (key: EquipmentExcelKey): unknown => {
            const index = header.columns[key];
            return index === undefined ? null : row[index] ?? null;
        };
        const item: ImportedEquipmentRow = {
            no_id: importText(pick('no_id')),
            type: importText(pick('type')),
            entity: importText(pick('entity')),
            facility: importText(pick('facility')),
            area: importText(pick('area')),
            location: importText(pick('location')),
            zone: importText(pick('zone')),
            placement: importText(pick('placement')),
            extinguisher_type: importText(pick('extinguisher_type')),
            weight_kg: importText(pick('weight_kg')),
            start_date: importDateText(pick('start_date')),
            expire_date: importDateText(pick('expire_date')),
            pic_1: importText(pick('pic_1')),
            pic_2: importText(pick('pic_2')),
        };
        if (Object.values(item).some(value => value !== '')) rows.push(item);
    }
    return { matched: true, rows };
}

/**
 * Read the first sheet that carries the equipment import headers and return
 * normalised rows keyed by app field names. Layout-tolerant: the header row
 * may be anywhere in the first 40 rows (legacy template = row 1, styled
 * template = row 4).
 */
export function extractEquipmentImportRows(workbook: XLSX.WorkBook): ImportedEquipmentRow[] {
    for (const sheetName of workbook.SheetNames) {
        const ws = workbook.Sheets[sheetName];
        if (!ws) continue;
        const parsed = parseSheetRows(ws);
        if (parsed.matched) return parsed.rows;
    }
    return [];
}
