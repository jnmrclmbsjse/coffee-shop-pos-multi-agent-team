import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import {
  CountMethod,
  DayType,
  type CountAgain,
  type CountSheet,
  type ExpectedAmountsInput,
  type SubmitStockCountInput,
  type SubmittedStockCount,
} from '@coffee-shop/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SignedInAs } from '../auth/session-test-utils';
import { ClosingCountPage } from './StaffInventoryPages';

/** A closing count of a day that an administrator opened again (ADR 0030). */
const MAYA = { id: '8ce77958-342f-4c1a-a8dd-bc3fcd71a96a', displayName: 'Maya' };
const CUP_ID = '31d7904f-7d96-44e5-a87a-c6fe9191cc23';
const MILK_ID = 'fdd09371-e3d0-4acb-a2c2-0df5cfa9686d';
const REOPENING_ID = '5b7e2f4a-5f4f-4f1a-9f2b-2f9f7f3f1a11';

const item = (id: string, name: string, reconciled: boolean) => ({
  id,
  name,
  size: null,
  unit: 'pcs',
  countMethod: CountMethod.QUANTITY,
  critical: true,
  reconciled,
  categoryId: '5b7e2f4a-5f4f-4f1a-9f2b-2f9f7f3f1a01',
  categoryName: 'Packaging',
  lastStorageQuarters: null,
  lastStorageDate: null,
});

const saved = (
  id: string,
  cups: number,
  changes: Partial<SubmittedStockCount> = {},
): SubmittedStockCount => ({
  id,
  locationId: null,
  businessDate: '2026-12-27',
  phase: 'close',
  submittedByStaffMemberId: MAYA.id,
  submittedByNameSnapshot: 'Maya',
  shiftLeadStaffMemberId: null,
  shiftLeadNameSnapshot: null,
  notes: null,
  recordedAt: '2026-12-27T12:00:00.000Z',
  cutOffAt: '2026-12-27T12:00:00.000Z',
  lines: [
    {
      inventoryItemId: CUP_ID,
      itemName: 'Cup',
      quantity: cups,
      level: null,
      openLevel: null,
      storageQuarters: 240,
      storageByPack: false,
      totalQuantity: cups + 60,
      notes: null,
      expectedQuantity: 98,
      gapReason: null,
      gapReasonNotes: null,
      numberShown: true,
    },
  ],
  ...changes,
});
const newer = saved('newer-id', 37, {
  submittedByNameSnapshot: 'Ben',
  recordedAt: '2026-12-27T12:50:00.000Z',
  cutOffAt: '2026-12-27T12:50:00.000Z',
});

const sheet = (
  submittedCount: SubmittedStockCount | null = saved('first-id', 38),
  countAgain: CountAgain | null = {
    reopeningId: REOPENING_ID,
    laterBusinessDate: null,
  },
): CountSheet => ({
  phase: 'close',
  businessDay: {
    isOpen: true,
    businessDate: '2026-12-27',
    dayType: DayType.NORMAL,
    openingFloatCents: null,
    openedByDisplayName: 'Maya',
    openedAt: '2026-12-27T00:00:00.000Z',
  },
  items: [item(CUP_ID, 'Cup', true), item(MILK_ID, 'Napkins', false)],
  submittedCount,
  lastClosingCount: null,
  countAgain,
});

describe('counting again on a reopened day', () => {
  let shown: CountSheet;
  /** The answers of the server to the next saves. The last one stays. */
  let answers: (() => Response)[];
  let posts: SubmitStockCountInput[];
  let asked: ExpectedAmountsInput[];

  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  const refuse = (code: string, message: string) => () =>
    json(409, { statusCode: 409, code, message });

  beforeEach(() => {
    window.localStorage.clear();
    vi.stubGlobal('scrollTo', vi.fn());
    shown = sheet();
    answers = [() => json(201, newer)];
    posts = [];
    asked = [];
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (url, init) => {
        const { pathname } = new URL(String(url));
        const body = init?.body ? JSON.parse(String(init.body)) : null;
        if (pathname === '/inventory/counts/staff') return json(200, [MAYA]);
        if (pathname.endsWith('-sheet')) return json(200, shown);
        if (pathname.endsWith('/expected-amounts')) {
          asked.push(body);
          return json(201, {
            lines: [{ inventoryItemId: CUP_ID, expectedQuantity: 97 }],
          });
        }
        posts.push(body);
        return (answers.length > 1 ? answers.shift()! : answers[0]!)();
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const open = () => {
    render(
      <SignedInAs staffMemberId={MAYA.id}>
        <MemoryRouter>
          <ClosingCountPage />
        </MemoryRouter>
      </SignedInAs>,
    );
    return userEvent.setup();
  };
  type User = ReturnType<typeof userEvent.setup>;

  const offer = () =>
    screen.findByRole('region', { name: 'This day was opened again' });
  const tap = async (user: User, name: string) =>
    user.click(await screen.findByRole('button', { name }));
  async function countCups(user: User, cups: string, storage = '60') {
    await user.type(screen.getByLabelText(/^Quantity for Cup/), cups);
    await tap(user, 'Go to 2. Storage');
    await user.type(screen.getByLabelText(/^Storage for Cup/), storage);
  }
  async function submit(user: User) {
    await tap(user, 'Submit closing count');
    const anyway = await screen
      .findByRole('button', { name: 'Submit anyway' }, { timeout: 1_000 })
      .catch(() => null);
    if (anyway) await user.click(anyway);
  }

  it('says in plain words when to count again and when to correct', async () => {
    open();
    const note = await offer();
    expect(note).toHaveTextContent(
      'Was something sold, delivered or thrown away since? Then count again: enter what is there now. This count stays as it is.',
    );
    expect(note).toHaveTextContent(
      /Is there a mistake in this count\? Then correct it: enter what was there at .*8:00 PM/,
    );
    expect(
      within(note)
        .getAllByRole('button')
        .map(({ textContent }) => textContent),
    ).toEqual(['Count again', 'Correct this count']);
    expect(
      screen.queryByRole('button', { name: 'Record another closing count' }),
    ).not.toBeInTheDocument();
  });

  it('saves a new count of every item, which corrects nothing', async () => {
    const user = open();
    await tap(user, 'Count again');
    expect(
      screen.getByText(/This is a new count. Count everything that is there now/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/This corrects the latest/)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/^Quantity for Cup/)).toHaveValue(null);
    expect(screen.getByLabelText(/^Quantity for Napkins/)).toHaveValue(null);

    await countCups(user, '37');
    await submit(user);
    expect(await screen.findByText('Count submitted')).toBeInTheDocument();
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({
      businessDate: '2026-12-27',
      reopeningId: REOPENING_ID,
      correctsStockCountId: null,
      lines: [{ inventoryItemId: CUP_ID, quantity: 37, storageQuarters: 240 }],
    });
    expect(asked[0]).toMatchObject({ reopeningId: REOPENING_ID });
    // The new count is the last one now, so only a correction is left.
    expect(
      screen.getByRole('button', { name: 'Record another closing count' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Count again' })).toBeNull();
  });

  it('still corrects the first count for its own time', async () => {
    const user = open();
    await tap(user, 'Correct this count');
    expect(screen.getByText(/This corrects the latest closing count/)).toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Quantity for Cup/), '39');
    await submit(user);
    await screen.findByText('Count submitted');
    expect(posts[0]).toMatchObject({ correctsStockCountId: 'first-id' });
    expect(posts[0]).not.toHaveProperty('reopeningId');
  });

  it('leaves only the correction once a later day was opened, and says why', async () => {
    shown = sheet(undefined, {
      reopeningId: REOPENING_ID,
      laterBusinessDate: '2026-12-28',
    });
    open();
    const note = await offer();
    expect(note).toHaveTextContent(
      'You cannot count this day again. 28 Dec 2026 was already opened, so what is there now is not the stock of this day.',
    );
    expect(within(note).getAllByRole('button')).toHaveLength(1);
    expect(
      within(note).getByRole('button', { name: 'Correct this count' }),
    ).toBeInTheDocument();
  });

  it.each([
    ['an ordinary day', null],
    ['an older server', undefined],
  ])('changes nothing on %s', async (_case, countAgain) => {
    shown = { ...sheet(), countAgain };
    open();
    expect(
      await screen.findByRole('button', { name: 'Record another closing count' }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/opened again/)).not.toBeInTheDocument();
  });

  describe('when another till counted again first', () => {
    const second = refuse(
      'NEWER_COUNT_SAVED',
      'Someone saved a newer closing count. This count was not saved.',
    );

    it('keeps the numbers and lets staff decide', async () => {
      answers = [second, () => json(201, newer)];
      const user = open();
      await tap(user, 'Count again');
      await countCups(user, '36');
      shown = sheet(newer, null);
      await submit(user);

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Someone saved a newer closing count. This count was not saved.',
      );
      expect(screen.getByText(/Ben saved the closing count below on/)).toHaveTextContent(
        'This device also has an unfinished closing count',
      );
      expect(screen.getByText(/its values replace the saved ones/)).toHaveTextContent(
        /Use it only if it is right for what was there at .*8:50 PM/,
      );

      await tap(user, 'Use unfinished count');
      expect(screen.getByText(/This corrects the latest closing count/)).toBeInTheDocument();
      await submit(user);
      await screen.findByText('Count submitted');
      const [first, again] = posts;
      expect(again).toMatchObject({
        correctsStockCountId: 'newer-id',
        lines: [{ inventoryItemId: CUP_ID, quantity: 36, storageQuarters: 240 }],
      });
      expect(again).not.toHaveProperty('reopeningId');
      expect(again!.clientGeneratedId).not.toBe(first!.clientGeneratedId);
    });

    it('still has the numbers after a reload, and can delete them', async () => {
      answers = [second];
      const user = open();
      await tap(user, 'Count again');
      await countCups(user, '36');
      shown = sheet(newer, null);
      await submit(user);
      await screen.findByRole('button', { name: 'Use unfinished count' });

      cleanup();
      open();
      await tap(user, 'Delete unfinished count');
      await user.click(
        within(screen.getByRole('alertdialog')).getByRole('button', {
          name: 'Delete unfinished count',
        }),
      );
      expect(
        await screen.findByRole('button', { name: 'Record another closing count' }),
      ).toBeInTheDocument();
      expect(posts).toHaveLength(1);
    });

    it('asks nothing when both counted the same', async () => {
      answers = [second];
      const user = open();
      await tap(user, 'Count again');
      await countCups(user, '37');
      shown = sheet(newer, null);
      await submit(user);
      expect(
        await screen.findByText(
          'Ben already saved the same numbers. You do not have to do anything.',
        ),
      ).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Use unfinished count' })).toBeNull();
    });
  });

  it('says why when a later day was opened in the meantime', async () => {
    const why =
      '28 Dec 2026 was already opened, so what is there now is not the stock of 27 Dec 2026. This count was not saved. You can only correct the saved closing count.';
    answers = [refuse('LATER_DAY_OPENED', why)];
    const user = open();
    await tap(user, 'Count again');
    await countCups(user, '37');
    shown = sheet(undefined, {
      reopeningId: REOPENING_ID,
      laterBusinessDate: '2026-12-28',
    });
    await submit(user);
    expect(await screen.findByRole('alert')).toHaveTextContent(why);
    expect(screen.queryByRole('button', { name: 'Count again' })).toBeNull();
  });

  it('sends the same new count again after a lost answer, also after a reload', async () => {
    answers = [
      () => {
        throw new TypeError('Failed to fetch');
      },
      () => json(201, newer),
    ];
    const user = open();
    await tap(user, 'Count again');
    await countCups(user, '37');
    await submit(user);
    await screen.findByText(/We could not confirm that the count was saved/);

    cleanup();
    open();
    expect(await screen.findByText(/This is a new count/)).toBeInTheDocument();
    await submit(user);
    await screen.findByText('Count submitted');
    const [first, again] = posts;
    expect(again).toEqual(first);
    expect(again).toMatchObject({ reopeningId: REOPENING_ID });
  });
});
