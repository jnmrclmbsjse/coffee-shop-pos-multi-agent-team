import { PARTS_PER_BASE_UNIT, toStockParts } from './stock-guide.js';

/** Extra and fewer coffee shots on an order line (ADR 0039). */

/**
 * Shots more or fewer than the recipe, for each one sold. For "buy one, take
 * one" that is for the two drinks together.
 */
export const SHOT_CHANGES = [-1, 0, 1, 2] as const;

/** In g or ml. More is a typing mistake. */
export const MAX_SHOT_AMOUNT = 100;

export const SHOT_AMOUNT_MESSAGE =
  'Enter a number from 0.1 to 100, with one decimal at most.';

/** What one shot uses as parts, or null when it is not a valid amount. */
export function shotAmountParts(amount: number): number | null {
  const oneDecimal = Math.round(amount * 10) / 10 === amount;
  return oneDecimal && amount > 0 && amount <= MAX_SHOT_AMOUNT
    ? toStockParts(amount)
    : null;
}

export function isShotParts(parts: number): boolean {
  return (
    Number.isInteger(parts) &&
    shotAmountParts(parts / PARTS_PER_BASE_UNIT) === parts
  );
}

/**
 * "2 extra shots", or null for the normal recipe. The one who makes the drinks
 * reads it, so it says when it is for each drink or for a set together.
 */
export function shotChangeText(line: {
  shotChange?: number;
  quantity: number;
  /** Drinks that one sold hands over: 2 for "buy one, take one". */
  servings?: number;
}): string | null {
  const { shotChange: change, quantity, servings = 1 } = line;
  if (!change) return null;
  const count = Math.abs(change);
  const shots = `${count} ${change > 0 ? 'extra' : 'less'} shot${count === 1 ? '' : 's'}`;
  const several = Math.abs(quantity) > 1;
  if (servings === 1) return several ? `${shots} each` : shots;
  if (several) return `${shots} per set`;
  return `${shots} for ${servings === 2 ? 'both' : `all ${servings}`}`;
}

/** How many of one size were sold with another number of shots. */
export interface ShotChangeSales {
  productVariantId: string;
  productName: string;
  size: string;
  oneLess: number;
  oneMore: number;
  twoMore: number;
  /** All of them together. Below zero when more drinks had one less. */
  shots: number;
}
