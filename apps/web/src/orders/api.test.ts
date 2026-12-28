import { afterEach, describe, expect, it, vi } from 'vitest';
import { setUnauthorizedHandler } from '../auth/session-fetch';
import {
  decrementOrderLine,
  incrementOrderLine,
  refreshBusinessDays,
  removeOrderLine,
} from './api';

describe('order capture API client', () => {
  afterEach(() => {
    setUnauthorizedHandler(null);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('maps an empty successful decrement response to a discarded order', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(null, { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      decrementOrderLine('order/id', 'line/id', { requestId: 'tap-1' }),
    ).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:3000/orders/order%2Fid/lines/line%2Fid/decrement',
      expect.objectContaining({ method: 'POST', credentials: 'include' }),
    );
  });

  it('maps an empty successful remove response to a discarded order', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(removeOrderLine('order/id', 'line/id')).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:3000/orders/order%2Fid/lines/line%2Fid',
      expect.objectContaining({ method: 'DELETE', credentials: 'include' }),
    );
  });

  it('does not sign the person out from a background look at the days', async () => {
    const onUnauthorized = vi.fn();
    setUnauthorizedHandler(onUnauthorized);
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 401 })),
    );

    await expect(refreshBusinessDays()).rejects.toMatchObject({ status: 401 });
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('continues to parse a returned order after decrementing a larger line', async () => {
    const returnedOrder = { id: 'order-1', lines: [{ quantity: 1 }] };
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify(returnedOrder), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(decrementOrderLine('order-1', 'line-1', {})).resolves.toEqual(
      returnedOrder,
    );
  });

  it.each([
    ['plus', incrementOrderLine],
    ['minus', decrementOrderLine],
  ])('Step_Of%s_SendsTheIdOfTheTap', async (_label, step) => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response('{}'));
    vi.stubGlobal('fetch', fetchMock);
    await step('order-1', 'line-1', { requestId: 'tap-1' });
    expect(fetchMock.mock.calls[0]![1]!.body).toBe('{"requestId":"tap-1"}');
  });

  it('Refusal_WithAReason_KeepsItForThePage', async () => {
    const body = { message: 'Already saved.', reason: 'ALREADY_SAVED_DIFFERENTLY', savedId: 'order-1' };
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify(body), { status: 409 }),
    ));
    await expect(incrementOrderLine('order-1', 'line-1', {})).rejects.toMatchObject({
      status: 409,
      reason: body.reason,
      savedId: body.savedId,
    });
  });
});
