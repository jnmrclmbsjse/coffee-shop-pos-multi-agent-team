import { formatStorageQuarters, StockBaseUnit } from '@coffee-shop/shared';

const NUMBER = new Intl.NumberFormat('en-PH', { maximumFractionDigits: 2 });

const isPlural = (name: string) => /[^s]s$/i.test(name);

function singular(name: string): string {
  if (!isPlural(name)) return name;
  return /(x|z|ch|sh|ss)es$/i.test(name) ? name.slice(0, -2) : name.slice(0, -1);
}

function plural(name: string): string {
  if (isPlural(name)) return name;
  if (/[^aeiou]y$/i.test(name)) return `${name.slice(0, -1)}ies`;
  return /(s|x|z|ch|sh)$/i.test(name) ? `${name}es` : `${name}s`;
}

/** `carton` for one or part of one, else `cartons`. */
export function packWord(name: string | null | undefined, amount: number) {
  const word = name || 'pack';
  return amount > 0 && amount <= 1 ? singular(word) : plural(word);
}

/** `2¼ cartons`, from quarters. */
export function packAmount(
  quarters: number,
  name: string | null | undefined,
): string {
  const packs = quarters / 4;
  const amount =
    packs >= 1000 && Number.isInteger(packs)
      ? NUMBER.format(packs)
      : formatStorageQuarters(quarters);
  return `${amount} ${packWord(name, packs)}`;
}

export function baseUnitWord(unit: StockBaseUnit, amount: number): string {
  if (unit === StockBaseUnit.PIECE) return amount === 1 ? 'piece' : 'pieces';
  return unit === StockBaseUnit.ML ? 'ml' : 'g';
}

/** `12,000 ml` */
export function packSizeWords(unit: StockBaseUnit, size: number): string {
  return `${NUMBER.format(size)} ${baseUnitWord(unit, size)}`;
}
