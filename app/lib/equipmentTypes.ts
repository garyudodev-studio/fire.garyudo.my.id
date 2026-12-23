// Shared equipment type ordering. The four standard categories always come
// first; any custom/legacy type present in the data is appended alphabetically
// so exports and coverage breakdowns never silently drop a type.

export const EQUIPMENT_TYPES = [
  'Fire Extinguisher',
  'Fire Alarm',
  'Fire Hydrant',
  'Emergency Lamp',
] as const;

/**
 * Build the ordered list of equipment types for a view/filter/coverage table.
 * The standard categories are always included (even when they currently have
 * zero equipment in scope) and custom/legacy types found in the supplied
 * sources are appended in alphabetical order.
 */
export function buildEquipmentTypeOptions(
  ...sources: Iterable<string | null | undefined>[]
): string[] {
  const present = new Set<string>(EQUIPMENT_TYPES);
  for (const source of sources) {
    for (const raw of source) {
      if (typeof raw === 'string' && raw.trim()) present.add(raw);
    }
  }
  const standard = EQUIPMENT_TYPES.filter((type) => present.has(type));
  const extras = Array.from(present)
    .filter((type) => !(EQUIPMENT_TYPES as readonly string[]).includes(type))
    .sort((a, b) => a.localeCompare(b));
  return [...standard, ...extras];
}
