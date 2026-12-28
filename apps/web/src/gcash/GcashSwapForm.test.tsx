import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CashMovementKind,
  CashMovementPurpose,
  cents,
  type CashMovement,
} from '@coffee-shop/shared';
import { SignedInAs } from '../auth/session-test-utils';
import { NoAnswerError } from '../connection/fetch-answer';
import { GcashSwapForm } from './GcashSwapForm';

const staff = [
  { id: 'maya', displayName: 'Maya' },
  { id: 'bruno', displayName: 'Bruno' },
];

const saved = (values: Partial<CashMovement> = {}): CashMovement => ({
  id: 'swap-1',
  tradingDayId: 'day-1',
  amendsCashMovementId: null,
  supersededByCashMovementId: null,
  kind: CashMovementKind.CASH_IN,
  purpose: CashMovementPurpose.GCASH_SENT,
  amountCents: cents(50_000),
  description: '',
  category: null,
  recordedByStaffMemberId: 'maya',
  recordedByNameSnapshot: 'Maya',
  recordedAt: '2026-12-28T01:00:00.000Z',
  ...values,
});
const received = (values: Partial<CashMovement> = {}) =>
  saved({
    kind: CashMovementKind.CASH_OUT,
    purpose: CashMovementPurpose.GCASH_RECEIVED,
    ...values,
  });

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status });

describe('GcashSwapForm', () => {
  const user = userEvent.setup();
  const onChanged = vi.fn();
  const findEntry = vi.fn();
  const onSavedBeforeClose = vi.fn();
  const onDayClosed = vi.fn();
  const onClose = vi.fn();
  const onBusyChange = vi.fn();
  const scrollIntoView = vi.fn();
  const isBusy = () => onBusyChange.mock.lastCall?.[0] ?? false;
  let saves: Array<() => Response | Promise<Response>>;
  let sent: Array<{ path: string; body: Record<string, unknown> }>;

  beforeEach(() => {
    vi.resetAllMocks();
    findEntry.mockResolvedValue({ isLoaded: false, entry: undefined });
    Element.prototype.scrollIntoView = scrollIntoView;
    saves = [];
    sent = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        sent.push({
          path: new URL(url).pathname,
          body: JSON.parse(String(init.body)),
        });
        const next = saves.shift();
        if (!next) throw new Error('A save was not expected');
        return next();
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const open = (correcting?: CashMovement) =>
    render(
      <SignedInAs staffMemberId="maya">
        <GcashSwapForm
          staff={staff}
          correcting={correcting}
          onChanged={onChanged}
          findEntry={findEntry}
          onSavedBeforeClose={onSavedBeforeClose}
          onDayClosed={onDayClosed}
          onClose={onClose}
          onBusyChange={onBusyChange}
        />
      </SignedInAs>,
    );

  const cash = () => screen.getByRole('radio', { name: /^Customer gave cash/ });
  const gcash = () =>
    screen.getByRole('radio', { name: /^Customer sent GCash/ });
  /** A form that just opened takes no direction for a moment. */
  const choose = (side: () => HTMLElement) =>
    waitFor(async () => {
      await user.click(side());
      expect(side()).toBeChecked();
    });
  const amount = () => screen.getByRole('textbox', { name: /^Amount/ });
  const note = () => screen.getByRole('textbox', { name: /^Note/ });
  const save = () => user.click(screen.getByRole('button', { name: 'Save swap' }));
  /** A button of a view that just opened does nothing for a moment. */
  async function press(name: string) {
    const button = screen.getByRole('button', { name });
    await waitFor(() =>
      expect(button).not.toHaveAttribute('aria-disabled', 'true'),
    );
    await user.click(button);
  }
  const refuse = (reason: string | null, status = 400, extra = {}) => () =>
    reply(status, { message: `Not saved. ${reason}`, reason, ...extra });
  const lost = () => Promise.reject(new TypeError('Failed to fetch'));

  it('asks what the customer gave, with nothing chosen, and says which way both move', () => {
    open();
    const group = screen.getByRole('radiogroup', {
      name: /What did the customer give us\?/,
    });
    expect(group).toHaveTextContent(
      'Customer gave cash We sent GCash. The drawer goes up.',
    );
    expect(group).toHaveTextContent(
      'Customer sent GCash We gave cash. The drawer goes down.',
    );
    expect(cash()).not.toBeChecked();
    expect(gcash()).not.toBeChecked();
    expect(amount()).toHaveValue('');
    expect(screen.getByRole('combobox', { name: /Recorded by/ })).toHaveValue(
      'maya',
    );
  });

  it.each([
    [
      'cash',
      cash,
      saved(),
      'CASH_IN',
      'GCASH_SENT',
      'Customer gave ₱500.00 cash. We sent ₱500.00 GCash. The drawer goes up.',
      'Saved. ₱500.00 added to the drawer. ₱500.00 GCash sent to the customer.',
    ],
    [
      'GCash',
      gcash,
      received(),
      'CASH_OUT',
      'GCASH_RECEIVED',
      'Customer sent ₱500.00 GCash. We gave ₱500.00 cash. The drawer goes down.',
      'Saved. ₱500.00 taken from the drawer. ₱500.00 GCash received from the customer.',
    ],
  ])('saves a customer who gave %s', async (_name, side, answer, kind, purpose, before, after) => {
    saves = [() => reply(201, answer)];
    open();
    await choose(side);
    const effect = document.querySelector('.gcash-effect')!;
    expect(effect).toBeVisible();
    await user.type(amount(), '500');
    // The same box, so nothing moves when the amount arrives.
    expect(effect).toHaveTextContent(before);
    expect(effect.querySelector('strong')).toHaveTextContent(/cash\.$/i);
    expect(amount().closest('.ui-field')!.nextElementSibling).toBe(effect);
    await save();
    expect(await screen.findByRole('status')).toHaveTextContent(after);
    expect(sent).toEqual([
      {
        path: '/trading-day/cash-movements',
        body: {
          clientGeneratedId: expect.any(String),
          kind,
          purpose,
          amountCents: 50_000,
          description: null,
          recordedByStaffMemberId: 'maya',
        },
      },
    ]);
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(isBusy()).toBe(false);
  });

  it('saves nothing without a direction and an amount, and says what is missing', async () => {
    open();
    await save();
    expect(screen.getByRole('radiogroup')).toHaveAccessibleDescription(
      'Choose what the customer gave us.',
    );
    expect(cash()).toHaveFocus();
    await choose(cash);
    for (const wrong of ['0', '1.234', 'abc', '1,500', '99999999']) {
      await user.clear(amount());
      await user.type(amount(), wrong);
      expect(screen.queryByText(/We sent ₱/)).toBeNull();
      await save();
      expect(amount()).toBeInvalid();
      expect(amount()).toHaveFocus();
    }
    expect(amount()).toHaveAccessibleDescription(
      'The amount can be at most ₱1,000,000.00.',
    );
    await user.clear(amount());
    await user.type(amount(), '5');
    expect(amount()).toHaveFocus();
    expect(amount()).toBeValid();
    expect(sent).toHaveLength(0);
  });

  it('starts empty for another swap, with a new ID', async () => {
    saves = [() => reply(201, saved()), () => reply(201, saved())];
    open();
    await choose(cash);
    await user.type(amount(), '500');
    await user.type(note(), 'For Bruno');
    await save();
    await screen.findByRole('status');
    await press('Add another');
    expect(cash()).not.toBeChecked();
    expect(amount()).toHaveValue('');
    expect(note()).toHaveValue('');
    await choose(cash);
    await user.type(amount(), '500');
    await save();
    await screen.findByRole('status');
    expect(sent[0]!.body.description).toBe('For Bruno');
    expect(sent[1]!.body.clientGeneratedId).not.toBe(
      sent[0]!.body.clientGeneratedId,
    );
  });

  it('chooses nothing with the second half of a double tap, and does not look locked', () => {
    vi.useFakeTimers();
    open();
    fireEvent.click(cash());
    act(() => void vi.advanceTimersByTime(400));
    fireEvent.click(gcash());
    expect(cash()).not.toBeChecked();
    expect(gcash()).not.toBeChecked();
    expect(gcash()).toBeEnabled();
    act(() => void vi.advanceTimersByTime(200));
    fireEvent.click(gcash());
    expect(gcash()).toBeChecked();
  });

  it('brings the first question into view when it opens', () => {
    open();
    expect(scrollIntoView.mock.contexts).toEqual([
      screen.getByRole('radiogroup'),
    ]);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
  });

  it('brings Save into view with the message after a lost answer', async () => {
    saves = [lost];
    open();
    await choose(cash);
    await user.type(amount(), '500');
    await save();
    await screen.findByRole('alert');
    expect(scrollIntoView.mock.contexts.at(-1)).toContainElement(
      screen.getByRole('button', { name: 'Save swap' }),
    );
  });

  it('Swap_ThatWaitedTheWholeLimit_IsReportedWithoutALookUp', async () => {
    saves = [() => Promise.reject(new NoAnswerError(false, true))];
    open();
    await choose(cash);
    await user.type(amount(), '500');
    await save();
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not confirm/);
    expect(findEntry).not.toHaveBeenCalled();
  });

  it('does not blame the values while the server does not know the swap yet', async () => {
    saves = [
      () =>
        reply(400, {
          message: ['property purpose should not exist'],
          error: 'Bad Request',
        }),
    ];
    open();
    await choose(cash);
    await user.type(amount(), '500');
    await save();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /^Not saved\. The app is being updated\. Try again in a few minutes\.$/,
    );
    expect(amount()).toHaveValue('500');
    expect(isBusy()).toBe(false);
  });

  it('sends one save for a double tap, and does not open the next form with it', async () => {
    let finish: (value: Response) => void = () => undefined;
    saves = [() => new Promise<Response>((resolve) => (finish = resolve))];
    open();
    await choose(cash);
    await user.type(amount(), '500');
    await save();
    await user.click(screen.getByRole('button', { name: 'Saving…' }));
    expect(sent).toHaveLength(1);
    expect(isBusy()).toBe(true);
    finish(reply(201, saved()));
    await user.click(await screen.findByRole('button', { name: 'Add another' }));
    expect(screen.getByRole('status')).toHaveTextContent('Saved.');
  });

  it.each([
    ['no answer', lost],
    ['a gateway error', () => new Response('Bad gateway', { status: 502 })],
  ])('keeps everything after %s, and sends the same ID again', async (_name, fail) => {
    saves = [fail, () => reply(201, received())];
    open();
    await choose(gcash);
    await user.type(amount(), '500');
    await user.type(note(), 'Regular');
    await save();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /could not confirm.*will not be saved twice/,
    );
    expect(screen.queryByText(/^Saved/)).toBeNull();
    expect(gcash()).toBeChecked();
    expect(amount()).toHaveValue('500');
    expect(note()).toHaveValue('Regular');
    expect(isBusy()).toBe(true);
    await user.type(note(), '!');
    expect(screen.getByRole('alert')).toHaveTextContent(/could not confirm/);
    await user.type(note(), '{Backspace}');

    await save();
    await screen.findByText('Saved.');
    expect(isBusy()).toBe(false);
    expect(sent[1]).toEqual(sent[0]);
  });

  it('says so when the first try was saved and the values changed since', async () => {
    saves = [
      lost,
      refuse('ALREADY_SAVED_DIFFERENTLY', 409, { savedId: 'swap-1' }),
    ];
    open();
    await choose(cash);
    await user.type(amount(), '500');
    await save();
    await screen.findByRole('alert');
    await choose(gcash);
    await save();
    expect(await screen.findByText('Your first try was saved.')).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Your later changes were not saved.',
    );
    expect(isBusy()).toBe(false);
  });

  it('says only that the day is full when that is the answer to the second try', async () => {
    const message =
      'Not saved. The money out of the drawer on one day can be at most ₱10,000,000.00.';
    saves = [lost, () => reply(409, { message, reason: 'DAY_TOTAL_TOO_LARGE' })];
    open();
    await choose(cash);
    await user.type(amount(), '500');
    await save();
    expect(await screen.findByText(/could not confirm/)).toBeVisible();
    await save();
    expect(await screen.findByText(message)).toBeVisible();
    expect(screen.queryByText(/could not confirm/)).not.toBeInTheDocument();
    expect(isBusy()).toBe(false);
  });

  it('shows the refusal of the server, or tells that the day was closed', async () => {
    saves = [
      refuse('GCASH_PURPOSE_NOT_ALLOWED'),
      () => reply(401, { message: 'Unauthorized' }),
      () => reply(400, { message: ['purpose must be'] }),
      () => reply(409, { message: 'No business day is open' }),
    ];
    open();
    await choose(cash);
    await user.type(amount(), '500');
    await save();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Not saved. GCASH_PURPOSE_NOT_ALLOWED',
    );
    await save();
    expect(await screen.findByText(/Sign in again/)).toBeVisible();
    await save();
    expect(await screen.findByText(/Check the values/)).toBeVisible();
    expect(onDayClosed).not.toHaveBeenCalled();
    await save();
    await waitFor(() => expect(onDayClosed).toHaveBeenCalledTimes(1));
    expect(new Set(sent.map(({ body }) => body.clientGeneratedId)).size).toBe(4);
  });

  describe('a correction', () => {
    const check = () =>
      user.click(screen.getByRole('button', { name: 'Check correction' }));
    const row = (name: string) =>
      screen.getByRole('row', { name: new RegExp(`^${name}`) });

    it('starts with the saved direction and keeps it', async () => {
      saves = [() => reply(201, received({ amountCents: cents(30_000) }))];
      open(received({ description: 'Regular' }));
      expect(gcash()).toBeChecked();
      expect(amount()).toHaveValue('500.00');
      expect(note()).toHaveValue('Regular');
      await check();
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Nothing is different yet.',
      );
      await user.clear(amount());
      await user.type(amount(), '300');
      await check();
      expect(screen.getByText('Nothing is saved yet.')).toBeVisible();
      expect(row('Drawer')).toHaveTextContent(
        'Goes down by ₱500.00Goes down by ₱300.00Changed',
      );
      expect(row('GCash')).toHaveTextContent(
        'Goes up by ₱500.00Goes up by ₱300.00Changed',
      );
      expect(screen.queryByRole('row', { name: /^Type/ })).toBeNull();
      await press('Save correction');
      expect(await screen.findByRole('status')).toHaveTextContent(
        'Correction saved. ₱300.00 taken from the drawer. ₱300.00 GCash received from the customer. The old entry stays in the list, but only the new one counts.',
      );
      expect(sent).toEqual([
        {
          path: '/trading-day/cash-movements/swap-1/amendments',
          body: expect.objectContaining({
            kind: 'CASH_OUT',
            purpose: 'GCASH_RECEIVED',
            amountCents: 30_000,
            description: 'Regular',
          }),
        },
      ]);
      await press('Done');
      expect(onClose).toHaveBeenCalled();
    });

    it('can turn the direction, and shows both effects before it is saved', async () => {
      open(saved());
      await choose(gcash);
      await check();
      expect(row('Drawer')).toHaveTextContent(
        'Goes up by ₱500.00Goes down by ₱500.00',
      );
      expect(row('GCash')).toHaveTextContent(
        'Goes down by ₱500.00Goes up by ₱500.00',
      );
      await press('Back');
      expect(gcash()).toBeChecked();
    });

    it('chooses no direction for an entry that was no swap', async () => {
      open(
        saved({
          purpose: CashMovementPurpose.ORDINARY,
          description: 'Coins',
        }),
      );
      expect(cash()).not.toBeChecked();
      expect(gcash()).not.toBeChecked();
      await choose(cash);
      await check();
      expect(row('Type')).toHaveTextContent('Add cash to drawerGCash swap');
      expect(row('GCash')).toHaveTextContent('No changeGoes down by ₱500.00');
    });

    it('ignores the second half of a double tap on Check correction', async () => {
      vi.useFakeTimers();
      saves = [() => reply(201, saved())];
      open(saved());
      fireEvent.change(amount(), { target: { value: '300' } });
      fireEvent.click(screen.getByRole('button', { name: 'Check correction' }));
      const confirm = screen.getByRole('button', { name: 'Save correction' });
      fireEvent.click(confirm);
      act(() => void vi.advanceTimersByTime(400));
      fireEvent.click(confirm);
      expect(sent).toHaveLength(0);
      act(() => void vi.advanceTimersByTime(200));
      fireEvent.click(confirm);
      expect(sent).toHaveLength(1);
      await act(async () => void (await vi.runAllTimersAsync()));
    });

    it('says when someone else corrected the entry first', async () => {
      saves = [refuse(null, 409, { supersededByCashMovementId: 'other' })];
      open(saved());
      await choose(gcash);
      await check();
      await press('Save correction');
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Not saved. Someone else corrected this entry first.',
      );
      expect(onDayClosed).not.toHaveBeenCalled();
    });

    it('stays busy on the review after a lost answer', async () => {
      saves = [lost, () => reply(201, received())];
      open(saved());
      await choose(gcash);
      await check();
      await press('Save correction');
      expect(await screen.findByRole('alert')).toHaveTextContent(
        /could not confirm/,
      );
      expect(screen.queryByText('Nothing is saved yet.')).toBeNull();
      expect(isBusy()).toBe(true);
      await press('Save correction');
      await screen.findByText('Correction saved.');
      expect(sent[1]).toEqual(sent[0]);
      expect(isBusy()).toBe(false);
    });
  });
});
