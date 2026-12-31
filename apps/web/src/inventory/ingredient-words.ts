import {
  type CounterStock,
  type GuideDayResult,
  type GuideDayState,
  type GuideLineSizes,
  type IngredientGuideRow,
  isHigherAnswer,
  isSameCounterStock,
  type NoGuideReason,
  PARTS_PER_BASE_UNIT,
  StockBaseUnit,
  SuggestionResponse,
} from '@coffee-shop/shared';
import { formatDay } from '../ui/format';
import { suggestionWords } from './closing-suggestions';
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
    // The lower one when it is as near, as in `nearestStockLevel`.
    Math.abs(next[0] - (ones - whole)) + 1e-9 <
    Math.abs(best[0] - (ones - whole))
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

/** `about 2 cartons left`. Always "about": nobody counted it. */
export function leftWords(parts: number, sizes: GuideLineSizes): string {
  if (parts <= 0) return 'nothing left';
  const amount = pictureWords(parts, sizes) ?? exactWords(parts, sizes);
  return `about ${amount.replace(/^About /, '')} left`;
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

/** `Latte`, or `A, B, C and 2 more` */
function drinkNames(drinks: string[]): string {
  const shown = drinks.slice(0, 3).join(', ');
  return drinks.length > 3 ? `${shown} and ${drinks.length - 3} more` : shown;
}

const REASONS: Record<
  NoGuideReason,
  (drinks: string, plural: '' | 's') => string
> = {
  SIZE_MISSING: () => 'No size entered. Add it on the item page.',
  NOT_IN_RECIPE: () => 'In no recipe.',
  NO_STARTING_POINT: () =>
    'Starts after staff count the counter and storage once.',
  AMOUNT_MISSING: (drinks, plural) =>
    `The recipe${plural} of ${drinks} ${plural ? 'have' : 'has'} no amount for this item. Add it on the product page${plural}.`,
  UNIT_CHANGED: (drinks, plural) =>
    `The unit of this item changed. Enter the amount again on the product page${plural} of ${drinks}.`,
  MOVEMENT_UNIT: () =>
    'New stock or wastage was entered in a unit this item does not use. Check Deliveries.',
  AMOUNT_TOO_LARGE: () =>
    'An amount is too large to be right. Check the counts and new stock.',
};

/** The products without a recipe that stand behind every expected amount. */
export function sharedWithoutRecipe(rows: IngredientGuideRow[]): string[] {
  const [first, ...others] = rows.filter(({ expected }) => expected !== null);
  return (first?.drinks ?? []).filter((name) =>
    others.every(({ drinks }) => drinks.includes(name)),
  );
}

/** What the owner has to know about the numbers of one item. */
export function noteWords(
  row: IngredientGuideRow,
  shared: string[],
  advice: (string | null)[],
): string[] {
  const { expected, openingGapParts } = row;
  const extra = row.drinks.filter((name) => !shared.includes(name));
  const notes =
    row.reason !== null
      ? [REASONS[row.reason](drinkNames(row.drinks), row.drinks.length > 1 ? 's' : '')]
      : [
          row.state !== 'COUNTED' &&
            `Estimate. Last counted ${formatDay(row.startedOn!)}.`,
          extra.length > 0 &&
            `Expected may be too high. No recipe for ${drinkNames(extra)}.`,
          expected !== null &&
            expected.parts < 0 &&
            `The recipes used ${exactWords(-expected.parts, row)} more than there was.`,
          row.openingIsGap &&
            `At opening: ${differenceWords(openingGapParts!, true, row).replace(/^About/, 'about')}.`,
        ];
  return [...notes, ...advice].filter((note) => typeof note === 'string');
}

const stockWords = ({ unit }: GuideLineSizes, stock: CounterStock) =>
  suggestionWords({ unit }, stock).replace(/^about /, '');

/** What was suggested when the count was saved, and what staff did with it. */
export function suggestedWords(row: IngredientGuideRow): string | null {
  if (!row.suggested) return null;
  const { response, suggestion, saved } = row.suggested;
  const isAccepted = response === SuggestionResponse.ACCEPTED;
  if (suggestion === null) {
    return isAccepted
      ? 'Same as suggested'
      : 'Staff chose another answer. The suggestion was not saved.';
  }
  const chosen = stockWords(row, saved);
  const suggested = stockWords(row, suggestion);
  const isSame = isSameCounterStock(suggestion, saved);
  if (!isAccepted) {
    return isSame
      ? `Staff chose ${chosen}. After the last sales, the suggestion was ${suggested} too.`
      : `Suggested: ${suggested}. Staff chose ${chosen}.`;
  }
  if (isSame) return 'Same as suggested';
  return isHigherAnswer(suggestion, saved)
    ? `Same as suggested: ${chosen}. When it was saved, the suggestion was higher: ${suggested}. The next day starts from ${chosen}.`
    : `Same as suggested: ${chosen}. After the last sales, the suggestion was ${suggested}.`;
}

const ACCEPTED_IN_A_ROW = 7;

/** The same answer shows no difference, so it can hide a wrong recipe. */
export function acceptedAdvice({ recent }: IngredientGuideRow): string | null {
  const last = recent.slice(-ACCEPTED_IN_A_ROW);
  return last.length === ACCEPTED_IN_A_ROW &&
    last.every(
      ({ suggestionResponse }) =>
        suggestionResponse === SuggestionResponse.ACCEPTED,
    )
    ? `Same as suggested for ${ACCEPTED_IN_A_ROW} closings. Look at this item yourself: a wrong recipe would not show here.`
    : null;
}

export type DayMark = 'short' | 'over' | 'same' | 'none';

export function dayMark(day: GuideDayResult | undefined): DayMark {
  if (day === undefined || day.isGap === null) return 'none';
  if (!day.isGap) return 'same';
  return day.gapParts! < 0 ? 'short' : 'over';
}

const DAY_STATES: Record<GuideDayState, string> = {
  SAVED: 'Not compared',
  BEFORE_GUIDE: 'Before these figures started',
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

const countOf = (marks: DayMark[], mark: DayMark) =>
  marks.filter((one) => one === mark).length;

/** `Short on 3, over on 1 of 5 days compared` */
export function weekWords(marks: DayMark[]): string {
  const short = countOf(marks, 'short');
  const over = countOf(marks, 'over');
  const compared = marks.length - countOf(marks, 'none');
  if (compared === 0) return 'No days compared yet';
  const days = `${compared} ${compared === 1 ? 'day' : 'days'} compared`;
  if (short + over === 0) return `No clear difference on ${days}`;
  if (over === 0) return `Short on ${short} of ${days}`;
  if (short === 0) return `Over on ${over} of ${days}`;
  return `Short on ${short}, over on ${over} of ${days}`;
}

/**
 * Two gaps or more, all in one direction. A small mistake in a recipe needs some
 * days until it can be seen, so more would hide it.
 */
export function adviceWords(marks: DayMark[]): string | null {
  const short = countOf(marks, 'short');
  const over = countOf(marks, 'over');
  if (short >= 2 && over === 0) {
    return `Short on ${short} days. Check the recipe, and that wastage was entered.`;
  }
  if (over >= 2 && short === 0) {
    return `Over on ${over} days. Check the recipe, and that new stock was entered.`;
  }
  return null;
}
