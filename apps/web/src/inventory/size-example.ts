import {
  CountMethod,
  StockBaseUnit,
  type ItemSizeRulesInput,
} from '@coffee-shop/shared';
import { amountWords } from './delivery-words';
import { baseUnitWord, packWord } from './stock-words';

const NUMBER = new Intl.NumberFormat('en-PH', { maximumFractionDigits: 2 });

/**
 * One count with the owner's own sizes. Null while a size that it needs is
 * missing. The sizes must be right.
 */
export function sizeExample(
  item: ItemSizeRulesInput,
  unit: string,
): string | null {
  const { baseUnit, packSize, openOneMeasured } = item;
  const packs = (amount: number) =>
    `${amount} ${packWord(item.packName, amount).toLowerCase()}`;

  if (item.reconciled) {
    return packSize === null
      ? '20 at the counter and 100 in storage. Staff enter 20, then 100.'
      : `20 at the counter and ${packs(2)} of ${NUMBER.format(packSize)} in storage. Staff enter 20, then ${NUMBER.format(2 * packSize)}.`;
  }

  const isLevel = item.countMethod === CountMethod.LEVEL;
  const atCounter = openOneMeasured
    ? `${amountWords(5, unit).replace(' ', ' full ')} and a half open one at the counter`
    : `${amountWords(5, unit)} at the counter`;
  const counted = openOneMeasured ? 5.5 : 5;
  if (!isLevel && !item.storageByPack) {
    return `${atCounter}${openOneMeasured ? ',' : ''} and 24 in storage = ${amountWords(counted + 24, unit)}.`;
  }

  const one =
    item.fullSize ?? (!isLevel && baseUnit === StockBaseUnit.PIECE ? 1 : null);
  if (baseUnit === null || packSize === null || one === null) return null;
  const amount = (value: number) =>
    `${NUMBER.format(value)} ${baseUnitWord(baseUnit, value)}`;
  const counter = isLevel ? one / 2 : counted * one;
  const storage = 2 * packSize;
  const words = isLevel
    ? `half at the counter and 2 sealed ${packWord(item.packName, 2).toLowerCase()}`
    : `${atCounter}${openOneMeasured ? ',' : ''} and ${packs(2)} in storage`;
  return `${words} = ${amount(counter)} + ${amount(storage)} = ${amount(counter + storage)}.`;
}
