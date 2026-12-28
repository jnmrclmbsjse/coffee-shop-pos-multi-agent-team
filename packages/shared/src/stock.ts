/** Storage is stored in quarters of a unit, so a part-used pack is exact. */
export const STORAGE_QUARTERS_PER_UNIT = 4;

/** `11` quarters is "2¾". */
export function formatStorageQuarters(quarters: number): string {
  const whole = Math.floor(quarters / STORAGE_QUARTERS_PER_UNIT);
  const part = ['', '¼', '½', '¾'][quarters % STORAGE_QUARTERS_PER_UNIT]!;
  if (part === '') return String(whole);
  return whole === 0 ? part : `${whole}${part}`;
}
