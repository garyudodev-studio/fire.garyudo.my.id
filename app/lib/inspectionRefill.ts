/**
 * Fire Extinguisher units that are out for refill can be recorded as PASS
 * without running the weekly checklist or photo verification.
 *
 * The marker is stored inside the existing `inspections.answers` JSON so no
 * database migration is required. Checklist rendering code only reads its own
 * item ids, so the extra key is ignored everywhere else.
 */

export const REFILL_SKIP_FLAG = '__refill_skip';

export const REFILL_DEFAULT_REMARK =
  'Fire Extinguisher sedang refill — inspeksi checklist dilewati, unit tetap dicatat PASS.';

export interface RefillMarkerSource {
  answers?: Record<string, unknown> | null;
  equipment_type?: string | null;
}

/** Returns true when the record was saved as "skip because the unit is in refill". */
export function isRefillSkipped(record: RefillMarkerSource | null | undefined): boolean {
  return !!record && record.answers?.[REFILL_SKIP_FLAG] === 'YES';
}
