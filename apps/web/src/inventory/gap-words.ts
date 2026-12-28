import { StockGapReason, type StockCountPhase } from '@coffee-shop/shared';
import { amountWords } from './delivery-words';

export const GAP_REASON_LABELS: Record<StockGapReason, string> = {
  [StockGapReason.DAMAGED]: 'Cracked or damaged',
  [StockGapReason.EXTRA_GIVEN]: 'Extra given to a customer',
  [StockGapReason.USED_BY_STAFF]: 'Used by staff',
  [StockGapReason.SPILLED_OR_REMADE]: 'Spilled or remade',
  [StockGapReason.ORDER_CHANGED]: 'Order changed after payment',
  [StockGapReason.DELIVERY_NOT_RECORDED]: 'New stock was not recorded',
  [StockGapReason.DRINK_NOT_MADE]: 'Drink not made or cancelled',
  [StockGapReason.EARLIER_COUNT_WRONG]: 'Earlier count was wrong',
  [StockGapReason.UNKNOWN]: 'I do not know',
  [StockGapReason.OTHER]: 'Other',
};

export const NUMBER_NOT_LOADED = 'Not asked. The number did not load.';

/** The button that opens the reasons of an item. */
export const cupGapId = (phase: StockCountPhase, itemId: string) =>
  `${phase}-${itemId}-gap`;

export const cupGapReasonsId = (phase: StockCountPhase, itemId: string) =>
  `${cupGapId(phase, itemId)}-reasons`;

export const cupGapWordsId = (phase: StockCountPhase, itemId: string) =>
  `${cupGapId(phase, itemId)}-words`;

const SHOP_TIME = new Intl.DateTimeFormat('en-AU', {
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
  timeZone: 'Asia/Manila',
});

/** `6:02 pm` in shop time. */
export function timeWords(timestamp: string): string {
  return SHOP_TIME.format(new Date(timestamp)).replace(/\s/g, ' ');
}

const WHOLE_NUMBER = new Intl.NumberFormat('en-PH');

/** `1,250`, and `−3` with a true minus sign. */
export function countWords(quantity: number): string {
  return `${quantity < 0 ? '−' : ''}${WHOLE_NUMBER.format(Math.abs(quantity))}`;
}

/** `2 pieces short`, `1 piece over` or `No difference`. */
export function gapWords(gapQty: number, unit: string): string {
  if (gapQty === 0) return 'No difference';
  return `${amountWords(Math.abs(gapQty), unit)} ${gapQty < 0 ? 'short' : 'over'}`;
}

/** `Cracked or damaged`, or `Other: Box was wet`. */
export function reasonWords(
  reason: StockGapReason,
  notes: string | null | undefined,
): string {
  return notes
    ? `${GAP_REASON_LABELS[reason]}: ${notes}`
    : GAP_REASON_LABELS[reason];
}
