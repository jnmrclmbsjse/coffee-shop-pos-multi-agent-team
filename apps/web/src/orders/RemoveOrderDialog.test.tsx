import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RemoveOrderDialog } from './RemoveOrderDialog';

const target = { clientGeneratedId: 'order-client-id', dayOrderNumber: 3 };
const fetchMock = vi.fn<typeof fetch>();
const onClose = vi.fn();
const onFinish = vi.fn();

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status });
const sent = () =>
  fetchMock.mock.calls.map(([url, init]) => ({
    path: new URL(String(url)).pathname,
    method: init?.method,
    body: JSON.parse(String(init?.body)) as Record<string, string>,
  }));
const removeButton = () => screen.getByRole('button', { name: 'Remove order' });

function open() {
  render(
    <RemoveOrderDialog order={target} onClose={onClose} onFinish={onFinish} />,
  );
}

async function removeWith(reason: string) {
  await userEvent.type(screen.getByRole('textbox', { name: /Reason/ }), reason);
  await userEvent.click(removeButton());
}

describe('Remove order window', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  it('Remove_WithAReason_SendsItsOwnIdAndSaysSo', async () => {
    fetchMock.mockResolvedValue(reply(201, { cashierNameSnapshot: 'Ana' }));
    open();
    expect(
      screen.getByRole('dialog', { name: 'Remove order #3?' }),
    ).toHaveTextContent(
      'This order has not been paid. It stays in the order history as "Removed, not paid".',
    );
    await removeWith('  Customer left  ');

    await waitFor(() =>
      expect(onFinish).toHaveBeenCalledWith('removed', 'Order #3 removed.'),
    );
    const [request] = sent();
    expect(request).toEqual({
      path: '/orders/order-client-id/remove',
      method: 'POST',
      body: {
        clientGeneratedId: expect.any(String),
        deviceId: expect.any(String),
        voidReason: 'Customer left',
      },
    });
    expect(request!.body.clientGeneratedId).not.toBe('order-client-id');
  });

  it('Remove_WithoutAReason_AsksForOne', async () => {
    open();
    await removeWith('   ');
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Enter a reason before removing the order.',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('Remove_WithoutAnAnswer_TriesAgainWithTheSameIdAndReason', async () => {
    fetchMock
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(reply(201, { cashierNameSnapshot: 'Ana' }));
    open();
    await removeWith('Customer left');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Tap Remove order again: it will not be removed twice.',
    );
    expect(screen.getByRole('textbox', { name: /Reason/ })).toHaveAttribute(
      'readonly',
    );
    const leaving = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(leaving);
    expect(leaving.defaultPrevented).toBe(true);

    await userEvent.click(removeButton());
    await waitFor(() => expect(onFinish).toHaveBeenCalledOnce());
    expect(sent()[1]).toEqual(sent()[0]);
  });

  it('KeepOrder_AfterNoAnswer_SaysThatItMayBeRemoved', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    open();
    await removeWith('Customer left');
    await screen.findByRole('alert');
    await userEvent.click(screen.getByRole('button', { name: 'Keep order' }));
    expect(onFinish).toHaveBeenCalledWith(
      'unknown',
      'Order #3 may already be removed. Check the list.',
    );
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each([
    [409, 'This order was already voided.', 'This order was already voided.'],
    [404, 'Order not found', 'Order #3 is no longer on the list.'],
  ])('Remove_RefusedWith%i_ClosesAndSaysWhy', async (status, message, told) => {
    fetchMock.mockResolvedValue(reply(status, { message }));
    open();
    await removeWith('Customer left');
    await waitFor(() => expect(onFinish).toHaveBeenCalledWith('refused', told));
  });
});
