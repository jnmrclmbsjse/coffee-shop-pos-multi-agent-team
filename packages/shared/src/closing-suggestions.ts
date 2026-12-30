import type { StockLevel } from './domain.js';
import type { NoGuideReason } from './ingredient-guide.js';

/** What the app suggests at the closing count (ADR 0041). */

/** What staff did with the suggestion that was on the screen. */
export enum SuggestionResponse {
  /** They chose the suggested answer, with "Looks right" or by themselves. */
  ACCEPTED = 'ACCEPTED',
  /** They chose another answer. */
  CHANGED = 'CHANGED',
}

/** A counter answer. The level is how full the open one is. */
export interface CounterStock {
  quantity: number | null;
  level: StockLevel | null;
}

export const isSameCounterStock = (one: CounterStock, other: CounterStock) =>
  one.quantity === other.quantity && one.level === other.level;

/** One ingredient. Never an exact amount: staff see what they can choose. */
export interface ClosingSuggestion {
  inventoryItemId: string;
  /** Null when there is none. `reason` then says why. */
  suggestion: CounterStock | null;
  reason: NoGuideReason | null;
  /** Products without a recipe. They can make the suggestion too high. */
  mayBeTooHighFor: string[];
}

/** `GET /inventory/counts/closing-suggestions`. Empty without an open day. */
export interface ClosingSuggestions {
  businessDate: string | null;
  items: ClosingSuggestion[];
}
