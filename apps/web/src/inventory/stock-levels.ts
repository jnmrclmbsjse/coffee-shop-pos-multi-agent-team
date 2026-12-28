import {
  PARTS_PER_BASE_UNIT,
  StockLevel,
  stockLevelParts,
} from '@coffee-shop/shared';

/** From empty to full. */
export const STOCK_LEVELS = Object.values(StockLevel);

/** The one list of level names. */
export const STOCK_LEVEL_NAMES: Record<StockLevel, string> = {
  EMPTY: 'Empty',
  LOW: 'Low',
  QUARTER: 'Quarter',
  ONE_THIRD: 'One-third',
  HALF: 'Half',
  TWO_THIRDS: 'Two-thirds',
  THREE_QUARTERS: 'Three-quarters',
  FULL: 'Full',
};

/** For under a drawing. */
export const SHORT_LEVEL_NAMES: Record<StockLevel, string> = {
  ...STOCK_LEVEL_NAMES,
  QUARTER: '¼',
  ONE_THIRD: '⅓',
  HALF: '½',
  TWO_THIRDS: '⅔',
  THREE_QUARTERS: '¾',
};

/** 0 to 1, the same share the stock guide counts with. */
export function levelShare(level: StockLevel): number {
  return stockLevelParts(level, 1) / PARTS_PER_BASE_UNIT;
}
