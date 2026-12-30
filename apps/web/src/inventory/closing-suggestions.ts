import {
  CountMethod,
  isSameCounterStock,
  StockLevel,
  SuggestionResponse,
  type CounterStock,
  type CountSheetItem,
  type NoGuideReason,
} from '@coffee-shop/shared';
import { openKey } from './count-draft';
import { amountWords, unitWord } from './delivery-words';
import { STOCK_LEVEL_NAMES } from './stock-levels';

type ByItem = Record<string, string>;

/** `9|TWO_THIRDS`, `9|` or `|HALF`: kept with the unfinished count. */
export const suggestionKey = ({ quantity, level }: CounterStock) =>
  `${quantity ?? ''}|${level ?? ''}`;

export function fromSuggestionKey(key: string): CounterStock {
  const [quantity = '', level = ''] = key.split('|');
  return {
    quantity: quantity === '' ? null : Number(quantity),
    level: level === '' ? null : (level as StockLevel),
  };
}

const asksOpenOne = (item: CountSheetItem) =>
  item.countMethod === CountMethod.QUANTITY && item.openOneMeasured === true;

/** The counter answer on the page. Null while a part of it is empty. */
export function counterAnswer(
  item: CountSheetItem,
  values: ByItem,
): CounterStock | null {
  const value = values[item.id] ?? '';
  const open = values[openKey(item.id)] ?? '';
  if (value === '' || (asksOpenOne(item) && open === '')) return null;
  return item.countMethod === CountMethod.LEVEL
    ? { quantity: null, level: value as StockLevel }
    : {
        quantity: Number(value),
        level: asksOpenOne(item) ? (open as StockLevel) : null,
      };
}

/** The boxes that "Looks right" fills. */
export function suggestedValues(
  item: CountSheetItem,
  { quantity, level }: CounterStock,
): ByItem {
  return item.countMethod === CountMethod.LEVEL
    ? { [item.id]: level! }
    : {
        [item.id]: String(quantity),
        ...(asksOpenOne(item) && level !== null
          ? { [openKey(item.id)]: level }
          : {}),
      };
}

/** What staff did with the suggestion that was on the screen. */
export function responseTo(
  item: CountSheetItem,
  values: ByItem,
  suggestion: CounterStock,
): SuggestionResponse {
  const answer = counterAnswer(item, values);
  return answer !== null && isSameCounterStock(answer, suggestion)
    ? SuggestionResponse.ACCEPTED
    : SuggestionResponse.CHANGED;
}

/** Empty, Low and Full are clear. The others are judged by eye. */
function aboutLevel(level: StockLevel): string {
  const name = STOCK_LEVEL_NAMES[level].toLowerCase();
  const isPlain =
    level === StockLevel.EMPTY ||
    level === StockLevel.LOW ||
    level === StockLevel.FULL;
  if (isPlain) return name;
  return level === StockLevel.QUARTER ? 'about a quarter' : `about ${name}`;
}

/** `about half`, `9 bottles`, `9 full cartons, the open one two-thirds` */
export function suggestionWords(
  item: Pick<CountSheetItem, 'unit'>,
  { quantity, level }: CounterStock,
): string {
  if (quantity === null) return aboutLevel(level!);
  if (level === null) return amountWords(quantity, item.unit);
  return `${quantity} full ${unitWord(item.unit, quantity)}, the open one ${level === StockLevel.QUARTER ? 'a quarter' : STOCK_LEVEL_NAMES[level].toLowerCase()}`;
}

/** `Mystery latte`, or `Mystery latte and 2 more` */
export function firstName(names: string[]): string {
  return names.length > 1 ? `${names[0]} and ${names.length - 1} more` : names[0]!;
}

/** Only what staff or the owner can do something about. */
export function noSuggestionWords(
  item: CountSheetItem,
  reason: NoGuideReason,
): string | null {
  switch (reason) {
    case 'NOT_IN_RECIPE':
      return null;
    case 'NO_STARTING_POINT':
      return 'No suggestion yet. Count this item here and in storage first.';
    case 'SIZE_MISSING':
      return `No suggestion yet. The owner must enter how much a full ${unitWord(item.unit, 1)} holds.`;
    case 'AMOUNT_MISSING':
    case 'UNIT_CHANGED':
      return 'No suggestion yet. The owner must enter the amount in the recipe.';
    case 'MOVEMENT_UNIT':
    case 'AMOUNT_TOO_LARGE':
      return 'No suggestion now. The owner must check the numbers of this item.';
  }
}
