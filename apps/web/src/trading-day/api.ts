import type {
  CashMovement,
  CashMovementList,
  AmendCashMovementInput,
  CloseBusinessDayInputWithScreen,
  CreateCashMovementInput,
  CurrentOpenBusinessDay,
  DayClosing,
  DayClosingHistory,
  DayReopening,
  InventoryStaffOption,
  LatestDayClosing,
  OpenBusinessDayInput,
  ReopenBusinessDayInput,
  TradingDayClosingSummaryWithReopening,
} from '@coffee-shop/shared';
import { sessionFetch } from '../auth/session-fetch';

export class TradingDayApiError extends Error {
  constructor(
    readonly status: number,
    readonly messages: string[],
    readonly supersededByCashMovementId: string | null = null,
    readonly reason: string | null = null,
    readonly savedId: string | null = null,
    /** Names the refusal. Read this, never the text of the message. */
    readonly code: string | null = null,
    /** Everything else the server sent with the refusal. */
    readonly details: Record<string, unknown> = {},
  ) {
    super(messages[0] ?? 'The business day request failed.');
  }

  /** The day that is open now, when that is why the server refused. */
  get openBusinessDate(): string | null {
    const date = this.details.openBusinessDate;
    return typeof date === 'string' ? date : null;
  }
}

/** The change may be stored: the server gave no clear answer. */
export function gotNoAnswer(error: unknown): boolean {
  return !(error instanceof TradingDayApiError) || error.status >= 500;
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
    let code: string | null = null;
    let details: Record<string, unknown> = {};
    try {
      const body = (await response.json()) as Record<string, unknown> & {
        message?: unknown;
        supersededByCashMovementId?: unknown;
        reason?: unknown;
        savedId?: unknown;
      };
      details = body;
      if (typeof body.code === 'string') code = body.code;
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
      code,
      details,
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

export function getClosingSummary(): Promise<TradingDayClosingSummaryWithReopening> {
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
  input: CloseBusinessDayInputWithScreen,
): Promise<DayClosing> {
  return request('/trading-day/close', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

/** For an admin only, as the next one. */
export function getClosingHistory(
  tradingDayId: string,
): Promise<DayClosingHistory> {
  return request(`/trading-day/${encodeURIComponent(tradingDayId)}/closings`);
}

export function reopenBusinessDay(
  tradingDayId: string,
  input: ReopenBusinessDayInput,
): Promise<DayReopening> {
  return request(`/trading-day/${encodeURIComponent(tradingDayId)}/reopen`, {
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
