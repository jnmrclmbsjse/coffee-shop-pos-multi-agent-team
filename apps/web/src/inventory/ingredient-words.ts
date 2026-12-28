import {
  type GuideDayResult,
  type GuideDayState,
  type GuideLineSizes,
  type IngredientGuideRow,
  type NoGuideReason,
  PARTS_PER_BASE_UNIT,
  StockBaseUnit,
} from '@coffee-shop/shared';
import { formatDay } from '../ui/format';
import { unitWord } from './delivery-words';
import { baseUnitWord } from './stock-words';

const NUMBER = new Intl.NumberFormat('en-PH', { maximumFractionDigits: 1 });

/** The parts of one that people can see. */
const FRACTIONS: [share: number, sign: string][] = [
  [0, ''],
  [1 / 8, '⅛'],
  [1 / 4, '¼'],
  [1 / 3, '⅓'],
  [1 / 2, '½'],
  [2 / 3, '⅔'],
  [3 / 4, '¾'],
  [1, ''],
];

/** `110 ml` */
export function exactWords(parts: number, { baseUnit }: GuideLineSizes): string {
  const amount = parts / PARTS_PER_BASE_UNIT;
  return `${NUMBER.format(amount)} ${baseUnitWord(baseUnit ?? StockBaseUnit.PIECE, amount)}`;
}

/** `About ⅓ bottle`, `2 cartons`, or null when that is no help. */
function pictureWords(parts: number, sizes: GuideLineSizes): string | null {
  if (sizes.fullSize === null || sizes.fullSize === 1) return null;
  const ones = parts / PARTS_PER_BASE_UNIT / sizes.fullSize;
  const whole = Math.floor(ones);
  const [share, sign] = FRACTIONS.reduce((best, next) =>
    Math.abs(next[0] - (ones - whole)) < Math.abs(best[0] - (ones - whole))
      ? next
      : best,
  );
  const shown = whole + share;
  if (shown === 0) return null;
  const count = share === 1 ? whole + 1 : whole;
  // A part of one is only judged by eye.
  const isExact = ones === whole;
  const amount = `${count === 0 ? '' : NUMBER.format(count)}${sign}`;
  return `${isExact ? '' : 'About '}${amount} ${unitWord(sizes.unit, shown)}`;
}

/** `About ⅓ bottle short (110 ml)`, or `No clear difference (60 g more)`. */
export function differenceWords(
  gapParts: number,
  isGap: boolean,
  sizes: GuideLineSizes,
): string {
  if (gapParts === 0) return 'No difference';
  const parts = Math.abs(gapParts);
  const exact = exactWords(parts, sizes);
  if (!isGap) {
    return `No clear difference (${exact} ${gapParts < 0 ? 'less' : 'more'})`;
  }
  const direction = gapParts < 0 ? 'short' : 'over';
  const picture = pictureWords(parts, sizes);
  return picture === null
    ? `${exact} ${direction}`
    : `${picture} ${direction} (${exact})`;
}

function drinkNames(drinks: string[]): string {
  const shown = drinks.slice(0, 3).join(', ');
  return drinks.length > 3 ? `${shown} and ${drinks.length - 3} more` : shown;
}

const REASONS: Record<NoGuideReason, (drinks: string) => string> = {
  SIZE_MISSING: () => 'The size of this item is missing.',
  NOT_IN_RECIPE: () => 'In no recipe.',
  NO_STARTING_POINT: () => 'Starts after the first full count.',
  AMOUNT_MISSING: (drinks) =>
    `The amount is missing in the recipe of ${drinks}.`,
  UNIT_CHANGED: (drinks) =>
    `The unit of this item changed. Enter the amount again for ${drinks}.`,
  MOVEMENT_UNIT: () => 'New stock or wastage was entered in another unit.',
  AMOUNT_TOO_LARGE: () =>
    'An amount is too large to be right. Check the counts and new stock.',
};

/** What the owner has to know about the numbers of one item. */
export function noteWords(row: IngredientGuideRow): string[] {
  if (row.reason !== null) return [REASONS[row.reason](drinkNames(row.drinks))];
  const { expected, openingGapParts } = row;
  return [
    row.state !== 'COUNTED' &&
      `Estimate. Last counted ${formatDay(row.startedOn!)}.`,
    row.drinks.length > 0 &&
      `May be too high. No ingredient list for ${drinkNames(row.drinks)}.`,
    expected !== null &&
      expected.parts < 0 &&
      `The recipes used ${exactWords(-expected.parts, row)} more than there was.`,
    row.openingIsGap &&
      `At opening: ${differenceWords(openingGapParts!, true, row).replace(/^About/, 'about')}.`,
  ].filter((note) => typeof note === 'string');
}

export type DayMark = 'short' | 'over' | 'same' | 'none';

export function dayMark(day: GuideDayResult | undefined): DayMark {
  if (day === undefined || day.isGap === null) return 'none';
  if (!day.isGap) return 'same';
  return day.gapParts! < 0 ? 'short' : 'over';
}

const DAY_STATES: Record<GuideDayState, string> = {
  SAVED: 'Not compared',
  BEFORE_GUIDE: 'Before the guide started',
  NOT_SAVED: 'Not saved',
};

export function dayWords(
  day: GuideDayResult | undefined,
  state: GuideDayState,
): string {
  return day === undefined || day.isGap === null
    ? DAY_STATES[state]
    : differenceWords(day.gapParts!, day.isGap, day);
}

/** `Short on 5 of 7 days` */
export function weekWords(marks: DayMark[]): string {
  const count = (mark: DayMark) => marks.filter((one) => one === mark).length;
  const [short, over] = [count('short'), count('over')];
  const days = `${marks.length} ${marks.length === 1 ? 'day' : 'days'}`;
  if (short > 0 && over > 0) return `Short on ${short}, over on ${over} of ${days}`;
  if (short > 0) return `Short on ${short} of ${days}`;
  if (over > 0) return `Over on ${over} of ${days}`;
  return count('same') > 0
    ? `No clear difference in ${days}`
    : `Not compared in ${days}`;
}

/** A small mistake in a recipe needs some days until it can be seen. */
export function comesBack(marks: DayMark[]): boolean {
  const gaps = marks.filter((mark) => mark === 'short' || mark === 'over');
  return gaps.length >= 2 && new Set(gaps).size === 1;
}
