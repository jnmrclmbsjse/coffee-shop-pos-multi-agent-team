import type {
  ClosingSuggestions,
  CountSheet,
  CountMethod,
  CorrectStockMovementInput,
  CreateStockMovementInput,
  DayType,
  ExpectedAmounts,
  ExpectedAmountsInput,
  IngredientGuideReport,
  InventoryItem,
  InventoryItemListFilters,
  InventoryStaffOption,
  ParLevel,
  RestockStatusResult,
  StockLevel,
  StockCategorySummary,
  StockGapsReport,
  StockItemSizes,
  StockMovementHistory,
  StockMovementHistoryQuery,
  StockMovementList,
  StockMovementListItem,
  SubmitStockCountInput,
  SubmittedStockCount,
} from '@coffee-shop/shared';
import { sessionFetch } from '../auth/session-fetch';

export interface StockCategoryInput {
  name: string;
  sortWeight: number;
  active: boolean;
}

export interface InventoryItemInput extends Partial<StockItemSizes> {
  categoryId: string;
  name: string;
  unit: string;
  size: string | null;
  countMethod: CountMethod;
  critical: boolean;
  reconciled: boolean;
  active: boolean;
  suggestAtClosing?: boolean;
}

export type ParLevelInput =
  | {
      parQty: number;
      lowThreshold: number | null;
      urgentThreshold: number | null;
    }
  | { parLevel: StockLevel };

export class InventoryApiError extends Error {
  constructor(
    readonly status: number,
    readonly messages: string[],
    readonly field?: string,
    readonly reason?: string,
    readonly savedId?: string,
    /** With LIKELY_REPEAT: the deliveries that are already there. */
    readonly repeats?: StockMovementListItem[],
    /** With OTHER_DAY_OPEN: the day that is open now. */
    readonly openBusinessDate?: string,
  ) {
    super(messages[0] ?? 'Inventory request failed');
  }
}

async function request<T>(
  path: string,
  init?: RequestInit,
  options?: { isRepeatSafe?: boolean },
): Promise<T> {
  const response = await sessionFetch(
    path,
    {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...init?.headers,
      },
    },
    options,
  );

  if (!response.ok) {
    let messages = ['The inventory change could not be saved. Try again.'];
    let field: string | undefined;
    let reason: string | undefined;
    let savedId: string | undefined;
    let repeats: StockMovementListItem[] | undefined;
    let openBusinessDate: string | undefined;
    try {
      const body = (await response.json()) as {
        message?: unknown;
        field?: unknown;
        reason?: unknown;
        code?: unknown;
        savedId?: unknown;
        repeats?: unknown;
        openBusinessDate?: unknown;
      };
      if (Array.isArray(body.message)) {
        messages = body.message.filter(
          (message): message is string => typeof message === 'string',
        );
      } else if (typeof body.message === 'string') {
        messages = [body.message];
      }
      field = typeof body.field === 'string' ? body.field : undefined;
      // The refusals of a business day call it `code`.
      const why = body.reason ?? body.code;
      reason = typeof why === 'string' ? why : undefined;
      savedId = typeof body.savedId === 'string' ? body.savedId : undefined;
      repeats = Array.isArray(body.repeats)
        ? (body.repeats as StockMovementListItem[])
        : undefined;
      openBusinessDate =
        typeof body.openBusinessDate === 'string'
          ? body.openBusinessDate
          : undefined;
    } catch {
      // Keep the generic message when the server does not return JSON.
    }
    throw new InventoryApiError(
      response.status,
      messages,
      field,
      reason,
      savedId,
      repeats,
      openBusinessDate,
    );
  }

  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

export function listStockCategories(): Promise<StockCategorySummary[]> {
  return request('/inventory/categories');
}

export function createStockCategory(
  input: StockCategoryInput,
): Promise<StockCategorySummary> {
  return request('/inventory/categories', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function updateStockCategory(
  id: string,
  input: Partial<StockCategoryInput>,
): Promise<StockCategorySummary> {
  return request(`/inventory/categories/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export function deleteStockCategory(id: string): Promise<void> {
  return request(`/inventory/categories/${id}`, { method: 'DELETE' });
}

export function reorderStockCategories(
  categories: StockCategorySummary[],
): Promise<void> {
  return request('/inventory/categories/reorder', {
    method: 'PUT',
    body: JSON.stringify({
      items: categories.map(({ id }, index) => ({
        id,
        sortWeight: (index + 1) * 10,
      })),
    }),
  });
}

export function listInventoryItems(
  filters: InventoryItemListFilters,
): Promise<InventoryItem[]> {
  const params = new URLSearchParams();
  if (filters.search) params.set('search', filters.search);
  if (filters.categoryId) params.set('categoryId', filters.categoryId);
  if (filters.countMethod) params.set('countMethod', filters.countMethod);
  for (const key of ['reconciled', 'critical', 'active'] as const) {
    if (filters[key] !== undefined) {
      params.set(key, String(filters[key]));
    }
  }
  const query = params.size > 0 ? `?${params.toString()}` : '';
  return request(`/inventory/items${query}`);
}

export function getInventoryItem(id: string): Promise<InventoryItem> {
  return request(`/inventory/items/${id}`);
}

export function createInventoryItem(
  input: InventoryItemInput,
): Promise<InventoryItem> {
  return request('/inventory/items', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function updateInventoryItem(
  id: string,
  input: InventoryItemInput,
): Promise<InventoryItem> {
  return request(`/inventory/items/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export function deleteInventoryItem(id: string): Promise<void> {
  return request(`/inventory/items/${id}`, { method: 'DELETE' });
}

export function saveParLevel(
  itemId: string,
  dayType: DayType,
  input: ParLevelInput,
): Promise<ParLevel> {
  return request(
    `/inventory/items/${itemId}/par-levels/${dayType}`,
    { method: 'PUT', body: JSON.stringify(input) },
    { isRepeatSafe: true },
  );
}

export function getOpeningCountSheet(): Promise<CountSheet> {
  return request('/inventory/counts/opening-sheet');
}

export function getClosingCountSheet(): Promise<CountSheet> {
  return request('/inventory/counts/closing-sheet');
}

export function getClosingSuggestions(): Promise<ClosingSuggestions> {
  return request('/inventory/counts/closing-suggestions');
}

export function listActiveInventoryStaff(): Promise<InventoryStaffOption[]> {
  return request('/inventory/counts/staff');
}

export function submitStockCount(
  input: SubmitStockCountInput,
): Promise<SubmittedStockCount> {
  return request('/inventory/counts', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

/** The server keeps the answers it is asked with (ADR 0035). */
export function getExpectedAmounts(
  input: ExpectedAmountsInput,
): Promise<ExpectedAmounts> {
  return request(
    '/inventory/counts/expected-amounts',
    { method: 'POST', body: JSON.stringify(input) },
    { isRepeatSafe: true },
  );
}

export function getStockGaps(businessDate: string): Promise<StockGapsReport> {
  return request(
    `/inventory/gaps?businessDate=${encodeURIComponent(businessDate)}`,
  );
}

export function getIngredientGuide(
  businessDate: string,
): Promise<IngredientGuideReport> {
  return request(
    `/inventory/ingredient-guide?businessDate=${encodeURIComponent(businessDate)}`,
  );
}

export function listStockMovements(): Promise<StockMovementList> {
  return request('/inventory/movements');
}

export function getStockMovementHistory(
  query: StockMovementHistoryQuery,
): Promise<StockMovementHistory> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) params.set(key, String(value));
  }
  const search = params.size > 0 ? `?${params.toString()}` : '';
  return request(`/inventory/movements/history${search}`);
}

export function createStockMovement(
  input: CreateStockMovementInput,
): Promise<StockMovementListItem> {
  return request('/inventory/movements', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function correctStockMovement(
  movementId: string,
  input: CorrectStockMovementInput,
): Promise<StockMovementListItem> {
  return request(
    `/inventory/movements/${encodeURIComponent(movementId)}/corrections`,
    { method: 'POST', body: JSON.stringify(input) },
  );
}

/** Like Restock, with the cups and lids that staff did not count today. */
export function getBuyList(): Promise<RestockStatusResult> {
  return request('/inventory/buy-list');
}

export function getRestockStatus(): Promise<RestockStatusResult> {
  return request('/inventory/restock');
}
