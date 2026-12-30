import type {
  CashMovement,
  CreateCashMovementInput,
  CreateExpenseCategoryInput,
  ExpenseCategory,
  ManagedExpenseCategory,
  OldExpenseList,
  SortOldExpensesInput,
  UpdateExpenseCategoryInput,
} from '@coffee-shop/shared';
import { sessionFetch } from '../auth/session-fetch';

export class ExpensesApiError extends Error {
  constructor(
    readonly status: number,
    /** The server's own sentence, or empty when it sent none. */
    message: string,
    readonly reason: string | null = null,
    /** The entry that an earlier try of this save made. */
    readonly savedId: string | null = null,
    /** The entry that already corrects the one being corrected. */
    readonly correctedById: string | null = null,
    /** The server is older than this page, and does not know a field. */
    readonly isOlderServer = false,
    /** Names a refusal that is not about the values. */
    readonly code: string | null = null,
    /** The day that is open now, when that is why the save was refused. */
    readonly openBusinessDate: string | null = null,
  ) {
    super(message);
  }

  /** Refused before the server looked at the save. */
  get needsSignIn(): boolean {
    return this.status === 401 || this.status === 403;
  }
}

async function request<T>(
  path: string,
  method = 'GET',
  body?: unknown,
  options?: { isRepeatSafe?: boolean },
): Promise<T> {
  const response = await sessionFetch(
    path,
    {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    options,
  );
  if (response.ok) return (await response.json()) as T;

  // The reply of a gateway is not JSON.
  const problem = (await response.json().catch(() => ({}))) as Record<
    string,
    unknown
  >;
  const problems = Array.isArray(problem.message) ? problem.message : [];
  const text = (key: string) =>
    typeof problem[key] === 'string' ? problem[key] : null;
  throw new ExpensesApiError(
    response.status,
    text('message') ?? '',
    text('reason'),
    text('savedId'),
    text('supersededByCashMovementId'),
    problems.some((line) => /^property .+ should not exist$/.test(String(line))),
    text('code'),
    text('openBusinessDate'),
  );
}

export function listExpenseCategories(): Promise<ExpenseCategory[]> {
  return request('/expense-categories');
}

export function listAllExpenseCategories(): Promise<ManagedExpenseCategory[]> {
  return request('/expense-categories/all');
}

export function createExpenseCategory(
  input: CreateExpenseCategoryInput,
): Promise<ManagedExpenseCategory> {
  return request('/expense-categories', 'POST', input);
}

export function updateExpenseCategory(
  id: string,
  input: UpdateExpenseCategoryInput,
): Promise<ManagedExpenseCategory> {
  return request(`/expense-categories/${id}`, 'PATCH', input, {
    isRepeatSafe: true,
  });
}

export function orderExpenseCategories(
  ids: string[],
): Promise<ManagedExpenseCategory[]> {
  return request('/expense-categories/order', 'PUT', { ids }, {
    isRepeatSafe: true,
  });
}

export function listOldExpenses(): Promise<OldExpenseList> {
  return request('/old-expenses');
}

export function sortOldExpenses(
  input: SortOldExpensesInput,
): Promise<OldExpenseList> {
  return request('/old-expenses/categories', 'PUT', input, {
    isRepeatSafe: true,
  });
}

/** Saves a new expense, or the correction of the entry `correctedId`. */
export function saveExpense(
  input: CreateCashMovementInput,
  correctedId?: string,
): Promise<CashMovement> {
  return request(
    correctedId
      ? `/trading-day/cash-movements/${correctedId}/amendments`
      : '/trading-day/cash-movements',
    'POST',
    input,
  );
}
