import type {
  CashMovement,
  CashMovementList,
  AmendCashMovementInput,
  CloseBusinessDayInput,
  CreateCashMovementInput,
  CurrentOpenBusinessDay,
  DayClosing,
  InventoryStaffOption,
  LatestDayClosing,
  OpenBusinessDayInput,
  TradingDayClosingSummary,
} from '@coffee-shop/shared';
import { sessionFetch } from '../auth/session-fetch';

export class TradingDayApiError extends Error {
  constructor(
    readonly status: number,
    readonly messages: string[],
    readonly supersededByCashMovementId: string | null = null,
    readonly reason: string | null = null,
    readonly savedId: string | null = null,
  ) {
    super(messages[0] ?? 'The business day request failed.');
  }
}

async function request<T>(
  path: string,
  init?: RequestInit,
  options?: { handleUnauthorized?: boolean; isRepeatSafe?: boolean },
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
    let messages = ['The business day request could not be completed. Try again.'];
    let supersededByCashMovementId: string | null = null;
    let reason: string | null = null;
    let savedId: string | null = null;
    try {
      const body = (await response.json()) as {
        message?: unknown;
        supersededByCashMovementId?: unknown;
        reason?: unknown;
        savedId?: unknown;
      };
      if (typeof body.reason === 'string') reason = body.reason;
      if (typeof body.savedId === 'string') savedId = body.savedId;
      if (Array.isArray(body.message)) {
        messages = body.message.filter(
          (message): message is string => typeof message === 'string',
        );
      } else if (typeof body.message === 'string') {
        messages = [body.message];
      }
      if (typeof body.supersededByCashMovementId === 'string') {
        supersededByCashMovementId = body.supersededByCashMovementId;
      }
    } catch {
      // Keep the user-facing fallback when the response is not JSON.
    }
    throw new TradingDayApiError(
      response.status,
      messages,
      supersededByCashMovementId,
      reason,
      savedId,
    );
  }

  return (await response.json()) as T;
}

export function getCurrentBusinessDay(): Promise<CurrentOpenBusinessDay> {
  return request('/trading-day/current');
}

/**
 * An expired session does not sign the person out here, so a form they are
 * filling in is not lost. A changed password or PIN still does.
 */
export function refreshCurrentBusinessDay(): Promise<CurrentOpenBusinessDay> {
  return request('/trading-day/current', undefined, {
    handleUnauthorized: false,
  });
}

export function getClosingSummary(): Promise<TradingDayClosingSummary> {
  return request('/trading-day/current/closing-summary');
}

export function getLatestClosing(): Promise<LatestDayClosing> {
  return request('/trading-day/latest-closing');
}

export function getCurrentCashMovements(): Promise<CashMovementList> {
  return request('/trading-day/current/cash-movements');
}

export function listActiveTradingDayStaff(): Promise<InventoryStaffOption[]> {
  return request('/inventory/counts/staff');
}

/** Only one day can be open, so the server refuses a repeat. */
export function openBusinessDay(
  input: OpenBusinessDayInput,
): Promise<CurrentOpenBusinessDay> {
  return request(
    '/trading-day/open',
    { method: 'POST', body: JSON.stringify(input) },
    { isRepeatSafe: true },
  );
}

export function closeBusinessDay(
  input: CloseBusinessDayInput,
): Promise<DayClosing> {
  return request('/trading-day/close', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function recordCashMovement(
  input: CreateCashMovementInput,
): Promise<CashMovement> {
  return request('/trading-day/cash-movements', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function amendCashMovement(
  cashMovementId: string,
  input: AmendCashMovementInput,
): Promise<CashMovement> {
  return request(`/trading-day/cash-movements/${cashMovementId}/amendments`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}
