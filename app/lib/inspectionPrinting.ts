import { printInspectionResults, type PrintInspectionRecord } from './printInspectionResults';

/**
 * Shared A4 inspection-results printing used by the Inspections and Reports
 * pages: joins the masterlist PIC/location data onto each inspection, loads
 * inspector signatures from the `pic` table and renders the filled checklist
 * templates through printInspectionResults.
 */

export interface PrintableInspectionPic {
  name?: string | null;
  phone?: string | null;
  image_profile?: string | null;
  image_contact?: string | null;
}

export interface PrintableInspectionEquipment {
  area?: string | null;
  location?: string | null;
  entity?: string | null;
  facility?: string | null;
}

export interface PrintableInspectionInput {
  id: string;
  equipment_id: string;
  equipment_no_id: string;
  equipment_type: string;
  inspector_name: string;
  inspection_date: string;
  week: string;
  month_year: string;
  answers: Record<string, 'YES' | 'NO' | 'NA'>;
  status?: string;
  remarks?: string | null;
  action_taken?: string | null;
  equipment?: PrintableInspectionEquipment | null;
}

export interface PrintableEquipmentLookup {
  area?: string | null;
  location?: string | null;
  pic_1?: PrintableInspectionPic | null;
  pic_2?: PrintableInspectionPic | null;
}

interface PicSignatureRow {
  name?: string | null;
  signature_url?: string | null;
}

interface PicSignatureResponse {
  data: PicSignatureRow[] | null;
}

export interface PicSignatureSource {
  from(table: string): {
    select(columns: string): {
      in(column: string, values: string[]): PromiseLike<PicSignatureResponse>;
    };
  };
}

/**
 * Loads digital signatures keyed by inspector name.
 */
export async function fetchPicSignatures(
  client: PicSignatureSource,
  inspectorNames: string[],
): Promise<Record<string, string | null>> {
  const signatures: Record<string, string | null> = {};
  if (inspectorNames.length === 0) return signatures;

  const { data } = await client
    .from('pic')
    .select('name, signature_url')
    .in('name', inspectorNames);

  if (data) {
    data.forEach((p) => {
      if (p.name) signatures[p.name] = p.signature_url || null;
    });
  }
  return signatures;
}

/**
 * Renders the filled A4 inspection checklist pages for `targets`, using
 * `allInspections` so previous-week pairings on the monthly form stay correct.
 */
export async function printInspectionRecords(
  client: PicSignatureSource,
  allInspections: readonly PrintableInspectionInput[],
  targets: readonly PrintableInspectionInput[],
  equipmentById: ReadonlyMap<string, PrintableEquipmentLookup>,
): Promise<void> {
  if (targets.length === 0) return;

  const withEquipment = (r: PrintableInspectionInput): PrintInspectionRecord => {
    const eq = equipmentById.get(r.equipment_id);
    return {
      id: r.id,
      equipment_id: r.equipment_id,
      equipment_no_id: r.equipment_no_id,
      equipment_type: r.equipment_type,
      inspector_name: r.inspector_name,
      inspection_date: r.inspection_date,
      week: r.week,
      month_year: r.month_year,
      answers: r.answers,
      status: r.status,
      remarks: r.remarks,
      action_taken: r.action_taken,
      equipment: {
        area: r.equipment?.area ?? eq?.area ?? null,
        location: r.equipment?.location ?? eq?.location ?? null,
        pic_1: eq?.pic_1 ?? null,
        pic_2: eq?.pic_2 ?? null,
      },
    };
  };

  const allPrintRecords = allInspections.map(withEquipment);
  const printRecords = targets.map(withEquipment);

  const inspectorNames = Array.from(
    new Set(allPrintRecords.map((r) => r.inspector_name).filter(Boolean)),
  );
  const signatures = await fetchPicSignatures(client, inspectorNames);

  await printInspectionResults(printRecords, signatures, allPrintRecords);
}
