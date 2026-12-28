import type {
  BusinessDayList,
  CompleteOrderInput,
  CreateOrderInput,
  Order,
  OrderLineInput,
  OrderLineStepInput,
  StaffOrderLedgerQuery,
  StaffOrderLedgerWithVoids,
  UpdateOrderInput,
  UpdateOrderLineInput,
  VoidOrderInput,
  VoidedOrder,
} from '@coffee-shop/shared';
import { sessionFetch } from '../auth/session-fetch';
import { noteCashierOf } from '../cashier/saved-without-cashier';

export class StaffOrderLedgerApiError extends Error {
  constructor(
    readonly status: number,
    readonly messages: string[],
  ) {
    super(messages[0] ?? 'The order history request failed.');
  }
}

export class OrderCaptureApiError extends Error {
  constructor(
    readonly status: number,
    readonly messages: string[],
    readonly reason: string | null = null,
    readonly savedId: string | null = null,
  ) {
    super(messages[0] ?? 'The order change could not be saved.');
  }
}

/** The change may be stored: the server gave no clear answer. */
export function gotNoAnswer(error: unknown): boolean {
  return !(error instanceof OrderCaptureApiError) || error.status >= 500;
}

async function request<T>(
  path: string,
  options?: { handleUnauthorized?: boolean },
): Promise<T> {
  const response = await sessionFetch(
    path,
    { headers: { 'Content-Type': 'application/json' } },
    options,
  );

  if (!response.ok) {
    let messages = ['Order history could not be loaded. Try again.'];
    try {
      const body = (await response.json()) as { message?: unknown };
      if (Array.isArray(body.message)) {
        messages = body.message.filter(
          (message): message is string => typeof message === 'string',
        );
      } else if (typeof body.message === 'string') {
        messages = [body.message];
      }
    } catch {
      // Keep the user-facing fallback for non-JSON responses.
    }
    throw new StaffOrderLedgerApiError(response.status, messages);
  }

  return (await response.json()) as T;
}

async function captureRequest<T>(
  path: string,
  init?: RequestInit,
  emptyResponse?: T,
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
    let messages = ['The order change could not be saved. Try again.'];
    let reason: string | null = null;
    let savedId: string | null = null;
    try {
      const body = (await response.json()) as {
        message?: unknown;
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
    } catch {
      // Keep the actionable fallback when a response has no JSON body.
    }
    throw new OrderCaptureApiError(
      response.status,
      messages,
      reason,
      savedId,
    );
  }

  const body = await response.text();
  if (body.trim() === '') return emptyResponse as T;
  return JSON.parse(body) as T;
}

export function listBusinessDays(): Promise<BusinessDayList> {
  return request('/trading-day');
}

/**
 * For a background check: an expired session does not take the person away from
 * their work. A changed password or PIN still signs them out.
 */
export function refreshBusinessDays(): Promise<BusinessDayList> {
  return request('/trading-day', { handleUnauthorized: false });
}

export function getStaffOrderLedger(
  businessDayId: string,
  query: StaffOrderLedgerQuery,
): Promise<StaffOrderLedgerWithVoids> {
  const params = new URLSearchParams();
  if (query.status) params.set('status', query.status);
  if (query.paymentMethod) {
    params.set('paymentMethod', query.paymentMethod);
  }
  if (query.search) params.set('search', query.search);
  const queryString = params.toString();

  return request(
    `/reporting/staff-order-ledger/${encodeURIComponent(businessDayId)}${
      queryString ? `?${queryString}` : ''
    }`,
  );
}

export function createOrder(input: CreateOrderInput): Promise<Order> {
  return captureRequest<Order>('/orders', {
    method: 'POST',
    body: JSON.stringify(input),
  }).then(noteCashierOf);
}

export function listParkedOrders(): Promise<Order[]> {
  return captureRequest('/orders/parked');
}

export function getOrder(clientGeneratedId: string): Promise<Order> {
  return captureRequest(`/orders/${encodeURIComponent(clientGeneratedId)}`);
}

export function updateOrder(
  clientGeneratedId: string,
  input: UpdateOrderInput,
): Promise<Order> {
  return captureRequest<Order>(
    `/orders/${encodeURIComponent(clientGeneratedId)}`,
    { method: 'PATCH', body: JSON.stringify(input) },
    undefined,
    { isRepeatSafe: true },
  );
}

export function addOrderLine(
  clientGeneratedId: string,
  input: OrderLineInput,
): Promise<Order> {
  return captureRequest(
    `/orders/${encodeURIComponent(clientGeneratedId)}/lines`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
}

export function updateOrderLine(
  clientGeneratedId: string,
  lineId: string,
  input: UpdateOrderLineInput,
): Promise<Order> {
  return captureRequest<Order>(
    `/orders/${encodeURIComponent(clientGeneratedId)}/lines/${encodeURIComponent(lineId)}`,
    { method: 'PATCH', body: JSON.stringify(input) },
    undefined,
    { isRepeatSafe: true },
  );
}

export function incrementOrderLine(
  clientGeneratedId: string,
  lineId: string,
  input: OrderLineStepInput,
): Promise<Order> {
  return captureRequest(
    `/orders/${encodeURIComponent(clientGeneratedId)}/lines/${encodeURIComponent(lineId)}/increment`,
    { method: 'POST', body: JSON.stringify(input) },
  );
}

export function decrementOrderLine(
  clientGeneratedId: string,
  lineId: string,
  input: OrderLineStepInput,
): Promise<Order | null> {
  return captureRequest<Order | null>(
    `/orders/${encodeURIComponent(clientGeneratedId)}/lines/${encodeURIComponent(lineId)}/decrement`,
    { method: 'POST', body: JSON.stringify(input) },
    null,
  );
}

export function removeOrderLine(
  clientGeneratedId: string,
  lineId: string,
): Promise<Order | null> {
  return captureRequest<Order | null>(
    `/orders/${encodeURIComponent(clientGeneratedId)}/lines/${encodeURIComponent(lineId)}`,
    { method: 'DELETE' },
    null,
    { isRepeatSafe: true },
  );
}

export function completeOrder(
  clientGeneratedId: string,
  input: CompleteOrderInput,
): Promise<Order> {
  return captureRequest(
    `/orders/${encodeURIComponent(clientGeneratedId)}/complete`,
    { method: 'POST', body: JSON.stringify(input) },
  );
}

export function voidOrder(
  clientGeneratedId: string,
  input: VoidOrderInput,
): Promise<VoidedOrder> {
  return captureRequest<VoidedOrder>(
    `/orders/${encodeURIComponent(clientGeneratedId)}/void`,
    { method: 'POST', body: JSON.stringify(input) },
  ).then(noteCashierOf);
}

/** For an order that nobody paid. It stays in the history. */
export function removeParkedOrder(
  clientGeneratedId: string,
  input: VoidOrderInput,
): Promise<Order> {
  return captureRequest<Order>(
    `/orders/${encodeURIComponent(clientGeneratedId)}/remove`,
    { method: 'POST', body: JSON.stringify(input) },
  ).then(noteCashierOf);
}

export function settleOrderChange(
  clientGeneratedId: string,
): Promise<Order> {
  return captureRequest<Order>(
    `/orders/${encodeURIComponent(clientGeneratedId)}/change-settlement`,
    { method: 'POST' },
    undefined,
    { isRepeatSafe: true },
  );
}
