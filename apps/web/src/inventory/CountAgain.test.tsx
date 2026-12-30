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
import { ClosingCountPage, OpeningCountPage } from './StaffInventoryPages';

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

  const open = (page = <ClosingCountPage />) => {
    render(
      <SignedInAs staffMemberId={MAYA.id}>
        <MemoryRouter>
          {page}
        </MemoryRouter>
      </SignedInAs>,
    );
    return userEvent.setup();
  };
  type User = ReturnType<typeof userEvent.setup>;

  const COUNT_LAST =
    'Enter all sales, deliveries and wastage first. Count last, then close the day.';
  const offer = () =>
    screen.findByRole('region', { name: 'This day was opened again' });
  const tap = async (user: User, name: string) =>
    user.click(await screen.findByRole('button', { name }));
  async function countCups(user: User, cups: string, storage = '60') {
    await user.type(screen.getByLabelText(/^Quantity for Cup/), cups);
    await tap(user, 'Go to 2. Storage');
    await user.type(screen.getByLabelText(/^Storage for Cup/), storage);
  }
  async function submit(user: User, name = 'Submit closing count') {
    await tap(user, name);
    const anyway = await screen
      .findByRole('button', { name: 'Submit anyway' }, { timeout: 1_000 })
      .catch(() => null);
    if (anyway) await user.click(anyway);
  }

  it('says in plain words when to count again and when to correct', async () => {
    open();
    const note = await offer();
    expect(note).toHaveTextContent(
      'This day was opened again after this count. Did somebody enter a sale, a delivery or wastage since, also a forgotten one? Then count again: enter what is there now. This count stays as it is.',
    );
    expect(note).toHaveTextContent(
      /Is a number in this count wrong\? Then correct it: enter what was there at .*8:00 PM\. If both are true, count again\./,
    );
    expect(note).toHaveTextContent(COUNT_LAST);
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
    expect(screen.getByText(COUNT_LAST)).toBeInTheDocument();
    expect(screen.queryByText(/This corrects the latest/)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/^Quantity for Cup/)).toHaveValue(null);
    expect(screen.getByLabelText(/^Quantity for Napkins/)).toHaveValue(null);

    await countCups(user, '37');
    await submit(user);
    expect(await screen.findByText('Count submitted')).toBeInTheDocument();
    expect(screen.getByText('27 Dec 2026, 8:50 PM by Ben')).toBeInTheDocument();
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({
      businessDate: '2026-12-27',
      reopeningId: REOPENING_ID,
      correctsStockCountId: null,
      lines: [{ inventoryItemId: CUP_ID, quantity: 37, storageQuarters: 240 }],
    });
    // The reopening says enough, also when someone corrected the first count.
    expect(posts[0]).not.toHaveProperty('seenStockCountId');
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
    expect(screen.getByText(/This corrects the latest closing count/)).toHaveTextContent(
      /Enter what was there at .*8:00 PM, not what is there now\./,
    );
    await user.type(screen.getByLabelText(/^Quantity for Cup/), '39');
    await submit(user);
    await screen.findByText('Count submitted');
    expect(posts[0]).toMatchObject({ correctsStockCountId: 'first-id' });
    expect(posts[0]).not.toHaveProperty('reopeningId');
  });

  it('goes back to the saved count, and asks first when numbers were typed', async () => {
    const user = open();
    await tap(user, 'Count again');
    await tap(user, 'Back to the saved count');
    await offer();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

    await tap(user, 'Count again');
    await user.type(screen.getByLabelText(/^Quantity for Cup/), '37');
    await tap(user, 'Back to the saved count');
    const dialog = screen.getByRole('alertdialog', {
      name: 'Delete the unfinished count?',
    });
    await user.click(within(dialog).getByRole('button', { name: 'Keep it' }));
    expect(screen.getByLabelText(/^Quantity for Cup/)).toHaveValue(37);
    await tap(user, 'Back to the saved count');
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', {
        name: 'Delete unfinished count',
      }),
    );
    await offer();
    expect(posts).toHaveLength(0);

    await tap(user, 'Count again');
    expect(screen.getByLabelText(/^Quantity for Cup/)).toHaveValue(null);
  });

  it('goes back from a correction, and asks first when numbers were typed', async () => {
    const user = open();
    await tap(user, 'Correct this count');
    await tap(user, 'Back to the saved count');
    await offer();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

    await tap(user, 'Correct this count');
    await user.type(screen.getByLabelText(/^Quantity for Cup/), '37');
    await tap(user, 'Back to the saved count');
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', {
        name: 'Delete unfinished count',
      }),
    );
    await offer();
    expect(posts).toHaveLength(0);
  });

  it('goes back from a correction on an ordinary day', async () => {
    shown = sheet(undefined, null);
    const user = open();
    await tap(user, 'Record another closing count');
    await tap(user, 'Back to the saved count');
    expect(
      await screen.findByRole('button', { name: 'Record another closing count' }),
    ).toBeInTheDocument();
  });

  it('asks before it drops a note whose number is gone', async () => {
    const napkins = item(MILK_ID, 'Napkins', false);
    const last = saved('last-id', 38);
    const opening = (items: CountSheet['items']): CountSheet => ({
      ...sheet(null, null),
      phase: 'open',
      items,
      lastClosingCount: {
        ...last,
        lines: [
          { ...last.lines[0]!, inventoryItemId: MILK_ID, itemName: 'Napkins', quantity: 5 },
        ],
      },
    });
    shown = opening([napkins]);
    answers = [
      () =>
        json(409, {
          message: 'This entry was already saved, with different values.',
          reason: 'ALREADY_SAVED_DIFFERENTLY',
          savedId: 'first-id',
        }),
    ];
    const user = open(<OpeningCountPage />);
    await tap(user, 'Fill Napkins from last closing count');
    await tap(user, 'Add a note for Napkins');
    await user.type(screen.getByLabelText(/^Note for Napkins/), 'Wet box');
    // The owner has them compared from now on, so the page takes 5 out.
    shown = {
      ...opening([{ ...napkins, reconciled: true }]),
      submittedCount: saved('first-id', 38, { phase: 'open' }),
    };
    await submit(user, 'Submit opening count');
    await screen.findByText(/An earlier try was saved/);
    expect(screen.getByLabelText(/^Quantity for Napkins/)).toHaveValue(null);
    expect(screen.getByLabelText(/^Note for Napkins/)).toHaveValue('Wet box');

    await tap(user, 'Back to the saved count');
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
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

  /** The paragraphs of the message about the count that waits. */
  const decision = async () => {
    const use = await screen.findByRole('button', { name: 'Use unfinished count' });
    const message = use.closest('.staff-inventory-message')!;
    return [...message.querySelectorAll('p')].map(({ textContent }) =>
      textContent!.replace(/\s+/g, ' '),
    );
  };
  const useNumbers = (time?: string) =>
    `To use your numbers, tap Use unfinished count, check them and submit. They then replace the saved ones.${time ? ` Do this only if they are right for 27 Dec 2026, ${time}, the time of the count below.` : ''} Nothing is saved until you submit.`;
  const KEEP_SAVED =
    'To keep the count below, tap Delete unfinished count. This removes only your numbers from this device.';
  const OPENS_FIRST =
    'Use unfinished count opens your numbers first. Nothing is saved until you submit.';
  /** As if staff typed the last number at 8:34 PM. */
  const typedAt834 = (phase: 'open' | 'close') => {
    const key = `ucm.stock-count.${phase}.v1`;
    const draft = JSON.parse(window.localStorage.getItem(key)!);
    window.localStorage.setItem(
      key,
      JSON.stringify({ ...draft, changedAt: '2026-12-27T12:34:00.000Z' }),
    );
  };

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
      expect((await decision()).slice(2)).toEqual([useNumbers('8:50 PM'), KEEP_SAVED]);

      await tap(user, 'Use unfinished count');
      expect(screen.getByText(/This corrects the latest closing count/)).toBeInTheDocument();
      // 98 is of the count that is corrected. 97 was for the refused one.
      expect(screen.getByText(/96 counted · 98 expected/)).toBeInTheDocument();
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

  describe.each(['opening', 'closing'] as const)(
    'when another till saved an ordinary %s count first',
    (name) => {
      const phase = name === 'opening' ? 'open' : 'close';
      const why = `Someone saved a newer ${name} count. This count was not saved.`;
      const plain = (submittedCount: SubmittedStockCount | null) => ({
        ...sheet(submittedCount, null),
        phase,
      }) satisfies CountSheet;
      const theirs = { ...newer, phase } satisfies SubmittedStockCount;
      const first = { ...saved('first-id', 38), phase } satisfies SubmittedStockCount;
      const page = name === 'opening' ? <OpeningCountPage /> : <ClosingCountPage />;
      const send = (user: User) => submit(user, `Submit ${name} count`);

      beforeEach(() => {
        shown = plain(null);
        answers = [refuse('NEWER_COUNT_SAVED', why), () => json(201, theirs)];
      });

      it('keeps every number, says who saved when, and can use them', async () => {
        const user = open(page);
        await screen.findByLabelText(/^Quantity for Napkins/);
        await user.type(screen.getByLabelText(/^Quantity for Napkins/), '12');
        await countCups(user, '36');
        typedAt834(phase);
        shown = plain(theirs);
        await send(user);

        // Those numbers were counted at another time than Ben's. The time of the
        // last change is not the time of the tap on Submit.
        expect(await decision()).toEqual([
          why,
          `Ben saved the ${name} count below on 27 Dec 2026, 8:50 PM. Your numbers are still on this device as an unfinished count, last changed 27 Dec 2026, 8:34 PM.`,
          useNumbers('8:50 PM'),
          KEEP_SAVED,
        ]);
        expect(screen.getByRole('alert')).toHaveTextContent(why);

        await tap(user, 'Use unfinished count');
        expect(screen.queryByText(why)).not.toBeInTheDocument();
        expect(screen.getByLabelText(/^Storage for Cup/)).toHaveValue(60);
        await tap(user, '1. Counter');
        expect(screen.getByLabelText(/^Quantity for Cup/)).toHaveValue(36);
        expect(screen.getByLabelText(/^Quantity for Napkins/)).toHaveValue(12);
        expect(posts).toHaveLength(1);
        await send(user);
        await screen.findByText('Count submitted');
        const [first, second] = posts;
        expect(first).toMatchObject({
          correctsStockCountId: null,
          seenStockCountId: null,
        });
        expect(second).toMatchObject({
          correctsStockCountId: 'newer-id',
          seenStockCountId: 'newer-id',
        });
        expect(second!.lines).toEqual(first!.lines);
        expect(second!.clientGeneratedId).not.toBe(first!.clientGeneratedId);
      });

      it('can go to the newer count', async () => {
        const user = open(page);
        await screen.findByLabelText(/^Quantity for Cup/);
        await countCups(user, '36');
        shown = plain(theirs);
        await send(user);
        await tap(user, 'Delete unfinished count');
        await user.click(
          within(screen.getByRole('alertdialog')).getByRole('button', {
            name: 'Delete unfinished count',
          }),
        );
        expect(
          await screen.findByRole('button', { name: `Record another ${name} count` }),
        ).toBeInTheDocument();
        expect(screen.queryByText(why)).not.toBeInTheDocument();
        expect(posts).toHaveLength(1);
      });

      it('hears it too when the count that it corrects was corrected', async () => {
        shown = plain(first);
        const user = open(page);
        await tap(user, `Record another ${name} count`);
        await user.type(screen.getByLabelText(/^Quantity for Cup/), '36');
        typedAt834(phase);
        // A correction keeps the time of the count that it corrects.
        shown = plain({ ...theirs, cutOffAt: first.cutOffAt });
        await send(user);
        expect(await screen.findByText(why)).toBeInTheDocument();
        expect(posts[0]).toMatchObject({
          correctsStockCountId: 'first-id',
          seenStockCountId: 'first-id',
        });
        expect(await decision()).toEqual([
          why,
          `Ben saved the ${name} count below on 27 Dec 2026, 8:50 PM. Your numbers are still on this device as an unfinished count, last changed 27 Dec 2026, 8:34 PM.`,
          useNumbers(),
          KEEP_SAVED,
        ]);

        cleanup();
        open(page);
        expect(await decision()).toEqual([
          `Ben saved the ${name} count below on 27 Dec 2026, 8:50 PM. This device also has an unfinished ${name} count, last changed 27 Dec 2026, 8:34 PM.`,
          useNumbers(),
          KEEP_SAVED,
        ]);
      });
    },
  );

  it('names the time when somebody counted again during a correction', async () => {
    answers = [
      refuse(
        'NEWER_COUNT_SAVED',
        'Someone saved a newer closing count. This count was not saved.',
      ),
    ];
    const user = open();
    await tap(user, 'Correct this count');
    await user.type(screen.getByLabelText(/^Quantity for Cup/), '39');
    // The correction is for 8:00 PM, and the new count for 8:50 PM.
    shown = sheet(newer, null);
    await submit(user);
    expect((await decision()).slice(2)).toEqual([useNumbers('8:50 PM'), KEEP_SAVED]);

    cleanup();
    open();
    expect((await decision()).slice(1)).toEqual([useNumbers('8:50 PM'), KEEP_SAVED]);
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
    const expectAdvice = async () => {
      expect(await screen.findByRole('alert')).toHaveTextContent(
        /^28 Dec 2026 was already opened, so what is there now is not the stock of 27 Dec 2026\. This count was not saved\.$/,
      );
      expect(screen.getByText(/You counted later/)).toHaveTextContent(
        /your numbers are probably not right for .*8:00 PM\. Delete the unfinished count\. Use it only if you know that it shows what was there at .*8:00 PM/,
      );
      expect((await decision()).at(1)).toMatch(
        /^Maya saved the closing count below on .*8:00 PM\. This device also has an unfinished closing count, last changed /,
      );
      expect((await decision()).slice(3)).toEqual([OPENS_FIRST]);
      // The safe way out comes first.
      expect(
        screen
          .getAllByRole('button', { name: /unfinished count$/ })
          .map(({ textContent }) => textContent),
      ).toEqual(['Delete unfinished count', 'Use unfinished count']);
      expect(screen.queryByRole('button', { name: 'Count again' })).toBeNull();
    };
    await expectAdvice();
    cleanup();
    open();
    await expectAdvice();
  });

  describe('when the day was closed and opened again during the count', () => {
    const NEXT_ID = '5b7e2f4a-5f4f-4f1a-9f2b-2f9f7f3f1a12';
    const openedAgain = () =>
      sheet(undefined, { reopeningId: NEXT_ID, laterBusinessDate: null });

    it('asks before the numbers go on as the new count', async () => {
      answers = [
        refuse(
          'DAY_OPENED_AGAIN',
          'The day was closed and opened again. This count was not saved.',
        ),
        () => json(201, newer),
      ];
      const user = open();
      await tap(user, 'Count again');
      await countCups(user, '37');
      shown = openedAgain();
      await submit(user);

      expect(await screen.findByRole('alert')).toHaveTextContent(
        /^This count was not saved\.$/,
      );
      expect(screen.getByText(/was closed and opened again since/)).toHaveTextContent(
        'The day was closed and opened again since. Count the items again if something was sold, delivered or thrown away since.',
      );
      expect((await decision()).at(1)).toMatch(
        /This device also has an unfinished closing count, last changed /,
      );
      expect((await decision()).slice(3)).toEqual([OPENS_FIRST]);
      const askedBefore = asked.length;
      await tap(user, 'Use unfinished count');
      expect(screen.getByText(/This is a new count/)).toBeInTheDocument();
      await vi.waitFor(() => expect(asked).toHaveLength(askedBefore + 1));
      expect(asked.at(-1)).toMatchObject({ reopeningId: NEXT_ID });
      await submit(user);
      await screen.findByText('Count submitted');
      expect(posts[1]).toMatchObject({
        reopeningId: NEXT_ID,
        correctsStockCountId: null,
        lines: [{ inventoryItemId: CUP_ID, quantity: 37 }],
      });
      expect(posts[1]!.clientGeneratedId).not.toBe(posts[0]!.clientGeneratedId);
    });

    it('asks the same when the page is opened later, also for the same numbers', async () => {
      const user = open();
      await tap(user, 'Count again');
      await countCups(user, '38');
      shown = openedAgain();
      cleanup();
      open();
      expect(
        await screen.findByText(/was closed and opened again since/),
      ).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Use unfinished count' }),
      ).toBeInTheDocument();
    });
  });

  it('keeps the numbers when the next day opens at the same moment', async () => {
    answers = [
      refuse('LATER_DAY_OPENED', '28 Dec 2026 was already opened.'),
      () => json(201, newer),
    ];
    const user = open();
    await tap(user, 'Count again');
    await countCups(user, '37');
    shown = {
      ...sheet(null, null),
      businessDay: { ...sheet().businessDay, businessDate: '2026-12-28' },
    };
    await submit(user);
    expect(
      await screen.findByText(
        'This was not saved. The open day is now 28 Dec 2026.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/^Storage for Cup/)).toHaveValue(60);
    await tap(user, '1. Counter');
    expect(screen.getByLabelText(/^Quantity for Cup/)).toHaveValue(37);
    expect(posts).toHaveLength(1);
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
