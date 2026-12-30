import {
  cents,
  CountMethod,
  DayType,
  NO_ITEM_SIZES,
  StockLevel,
  type ClosingSuggestion,
  type CountSheet,
  type CountSheetItem,
  type SubmitStockCountInput,
  type SubmittedStockCount,
} from '@coffee-shop/shared';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SignedInAs } from '../auth/session-test-utils';
import { readCountDraft } from './count-draft';
import { ClosingCountPage, OpeningCountPage } from './StaffInventoryPages';

const straws: CountSheetItem = {
  ...NO_ITEM_SIZES,
  id: 'straws',
  name: 'Paper straws',
  size: null,
  unit: 'pcs',
  countMethod: CountMethod.QUANTITY,
  critical: true,
  reconciled: false,
  categoryId: 'bar',
  categoryName: 'Bar',
  lastStorageQuarters: null,
  lastStoragePackQuarters: null,
  lastStorageDate: null,
  suggestAtClosing: false,
};
const syrup = {
  ...straws,
  id: 'syrup',
  name: 'Hazelnut syrup',
  unit: 'bottle',
  countMethod: CountMethod.LEVEL,
  suggestAtClosing: true,
};
const soda = {
  ...straws,
  id: 'soda',
  name: 'Soda water',
  unit: 'bottle',
  suggestAtClosing: true,
};
const milk = {
  ...straws,
  id: 'milk',
  name: 'Oat drink',
  unit: 'carton',
  openOneMeasured: true,
  suggestAtClosing: true,
};
const ALL = [syrup, soda, milk, straws];

const suggest = (
  inventoryItemId: string,
  quantity: number | null,
  level: StockLevel | null,
  mayBeTooHighFor: string[] = [],
): ClosingSuggestion => ({
  inventoryItemId,
  suggestion: { quantity, level },
  reason: null,
  mayBeTooHighFor,
});
const SUGGESTED = [
  suggest('syrup', null, StockLevel.HALF),
  suggest('soda', 12, null),
  suggest('milk', 9, StockLevel.TWO_THIRDS),
  suggest('straws', 50, null),
];

const savedCount: SubmittedStockCount = {
  id: 'count-1',
  locationId: null,
  businessDate: '2026-07-30',
  phase: 'close',
  submittedByStaffMemberId: 'maya',
  submittedByNameSnapshot: 'Maya',
  shiftLeadStaffMemberId: null,
  shiftLeadNameSnapshot: null,
  notes: null,
  recordedAt: '2026-07-30T12:00:00.000Z',
  cutOffAt: '2026-07-30T12:00:00.000Z',
  lines: [],
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

describe('Suggestions on the closing count', () => {
  const user = userEvent.setup();
  let sent: SubmitStockCountInput[];
  let asked: number;
  let answer: () => Promise<Response>;
  let refuseFirst: string[] | null;

  beforeEach(() => {
    sent = [];
    asked = 0;
    refuseFirst = null;
    answer = async () => json({ businessDate: '2026-07-30', items: SUGGESTED });
    window.localStorage.clear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  async function show({
    phase = 'close' as 'open' | 'close',
    items = ALL as CountSheetItem[],
    submittedCount = null as SubmittedStockCount | null,
    /** The day can move on while the page is open. */
    day = { date: '2026-07-30' },
    countAgain = null as CountSheet['countAgain'],
  } = {}) {
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname;
      if (path.endsWith('/staff')) return json([{ id: 'maya', displayName: 'Maya' }]);
      if (path.endsWith('/closing-suggestions')) {
        asked += 1;
        return answer();
      }
      if (path.endsWith('-sheet')) {
        return json({
          phase,
          businessDay: {
            isOpen: true,
            businessDate: day.date,
            dayType: DayType.NORMAL,
            openingFloatCents: cents(0),
            openedByDisplayName: 'Maya',
            openedAt: '2026-07-30T00:00:00.000Z',
          },
          items,
          submittedCount,
          lastClosingCount: null,
          countAgain,
        });
      }
      sent.push(JSON.parse(String(init!.body)) as SubmitStockCountInput);
      if (refuseFirst !== null && sent.length === 1) {
        return json({ message: refuseFirst }, 400);
      }
      if (sent.at(-1)!.businessDate !== day.date) {
        return json(
          {
            statusCode: 409,
            code: 'OTHER_DAY_OPEN',
            message: 'The open day is now another one.',
          },
          409,
        );
      }
      return json(savedCount);
    });
    const view = render(
      <SignedInAs staffMemberId="maya">
        <MemoryRouter>
          {phase === 'open' ? <OpeningCountPage /> : <ClosingCountPage />}
        </MemoryRouter>
      </SignedInAs>,
    );
    await screen.findByRole('heading', { name: 'Bar' });
    return view;
  }

  const looksRight = (name: string) =>
    screen.findByRole('button', { name: new RegExp(`^Looks right: ${name}`) });
  const rowOf = (name: string) =>
    screen.getByText(name).closest<HTMLElement>('.staff-count-row')!;
  const left = (steps: string) =>
    expect(screen.getByRole('button', { name: /1\. Counter/ }).closest('.staff-count-steps'))
      .toHaveTextContent(steps);
  const syrupLevel = (name: string | RegExp) =>
    within(screen.getByRole('group', { name: 'Level for Hazelnut syrup' })).getByRole(
      'radio',
      { name },
    );
  const submit = async () => {
    await user.click(screen.getByRole('button', { name: 'Submit closing count' }));
    await user.click(
      await screen.findByRole('button', { name: /Submit without|Submit anyway/ }),
    );
    await waitFor(() => expect(sent.length).toBeGreaterThan(0));
  };
  const lineOf = (id: string) =>
    sent.at(-1)!.lines.find(({ inventoryItemId }) => inventoryItemId === id);

  it('counts nothing before a tap', async () => {
    await show();
    await looksRight('Hazelnut syrup, about half');

    expect(rowOf('Hazelnut syrup')).toHaveTextContent('Suggestion: about half');
    expect(rowOf('Soda water')).toHaveTextContent('Suggestion: 12 bottles');
    expect(rowOf('Oat drink')).toHaveTextContent(
      'Suggestion: 9 full cartons, the open one two-thirds',
    );
    expect(rowOf('Paper straws')).not.toHaveTextContent('Suggestion');
    const levels = screen.getAllByRole<HTMLInputElement>('radio', {
      name: /^(Empty|Low|Quarter|One|Half|Two|Three|Full)/,
    });
    expect(levels).toHaveLength(16);
    expect(levels.filter(({ checked }) => checked)).toEqual([]);
    for (const box of screen.getAllByRole('spinbutton')) expect(box).toHaveValue(null);
    left('4 left');
    expect(screen.getByRole('button', { name: 'Submit closing count' })).toBeDisabled();
    expect(readCountDraft('close')).toBeNull();
    expect(
      screen.getByText(/The app works this out from the sales. Look at the item first./),
    ).toBeVisible();
  });

  it.each(['Words', 'Pictures'])(
    'marks the suggested level with a word in %s, until it is chosen',
    async (view) => {
      await show();
      await looksRight('Hazelnut syrup');
      await user.click(screen.getByRole('radio', { name: view }));

      const half = syrupLevel(/^Half\s*,\s*Suggested$/);
      expect(half).not.toBeChecked();
      expect(within(rowOf('Hazelnut syrup')).getAllByText('Suggested')).toHaveLength(1);

      await user.click(await looksRight('Hazelnut syrup'));
      expect(syrupLevel('Half')).toBeChecked();
      expect(within(rowOf('Hazelnut syrup')).queryByText('Suggested')).toBeNull();
      expect(rowOf('Hazelnut syrup')).toHaveTextContent('Suggestion accepted');
      // The value is for a screen reader. Others see the chosen one.
      expect(document.getElementById('close-syrup-suggestion')).toHaveFocus();
      expect(document.activeElement).toHaveTextContent(
        /^Suggestion accepted: about half$/,
      );
      expect(screen.getByText(': about half')).toHaveClass('sr-only');
    },
  );

  it('sends what staff accepted and what they changed, without amounts', async () => {
    await show();
    await user.click(await looksRight('Hazelnut syrup'));
    left('3 left');
    await user.click(await looksRight('Oat drink'));
    expect(screen.getByRole('spinbutton', { name: /Oat drink/ })).toHaveValue(9);
    await user.type(screen.getByRole('spinbutton', { name: /Soda water/ }), '11');
    expect(rowOf('Soda water')).toHaveTextContent('You entered another number.');
    left('1 left');
    await submit();

    expect(lineOf('syrup')).toEqual({
      inventoryItemId: 'syrup',
      level: 'HALF',
      notes: null,
      suggestionResponse: 'ACCEPTED',
    });
    expect(lineOf('milk')).toMatchObject({
      quantity: 9,
      openLevel: 'TWO_THIRDS',
      suggestionResponse: 'ACCEPTED',
    });
    expect(lineOf('soda')).toMatchObject({ quantity: 11, suggestionResponse: 'CHANGED' });
    expect(lineOf('straws')).toBeUndefined();
  });

  it('takes the suggested choice itself as accepted, and lets staff change it', async () => {
    await show();
    await looksRight('Hazelnut syrup');
    await user.click(syrupLevel(/Half/));
    expect(rowOf('Hazelnut syrup')).toHaveTextContent('Suggestion accepted');
    await user.click(syrupLevel('Low'));
    expect(rowOf('Hazelnut syrup')).toHaveTextContent(
      'Suggestion: about half. You chose another answer.',
    );
    expect(rowOf('Hazelnut syrup')).not.toHaveTextContent('Suggestion accepted');

    // The same number, typed. It passes 1 on its way.
    await user.type(screen.getByRole('spinbutton', { name: /Soda water/ }), '12');
    expect(rowOf('Soda water')).toHaveTextContent('Suggestion accepted');
    await submit();
    expect(lineOf('syrup')).toMatchObject({ level: 'LOW', suggestionResponse: 'CHANGED' });
    expect(lineOf('soda')).toMatchObject({ suggestionResponse: 'ACCEPTED' });
  });

  it('is open again when staff empty the box, and while milk has one answer', async () => {
    await show();
    await looksRight('Soda water');
    const soda = screen.getByRole('spinbutton', { name: /Soda water/ });
    await user.type(soda, '3');
    await user.clear(soda);
    await looksRight('Soda water');

    await user.type(screen.getByRole('spinbutton', { name: /Oat drink/ }), '9');
    await user.click(await looksRight('Oat drink'));
    expect(rowOf('Oat drink')).toHaveTextContent('Suggestion accepted');
    left('3 left');
  });

  it('still says that it may be too high when milk has one of its two answers', async () => {
    answer = async () =>
      json({
        businessDate: '2026-07-30',
        items: [suggest('milk', 9, StockLevel.TWO_THIRDS, ['Mystery latte'])],
      });
    await show();
    await looksRight('Oat drink');
    const cartons = screen.getByRole('spinbutton', { name: /Oat drink/ });
    await user.type(cartons, '9');

    expect(rowOf('Oat drink')).toHaveTextContent(
      'Suggestion: 9 full cartons, the open one two-thirds. May be too high.',
    );
    await user.clear(cartons);
    await user.type(cartons, '8');
    expect(rowOf('Oat drink')).toHaveTextContent('You chose another answer.');
  });

  it('says when it may be too high, and why there is none', async () => {
    answer = async () =>
      json({
        businessDate: '2026-07-30',
        items: [
          suggest('syrup', null, StockLevel.FULL, ['Mystery latte', 'Cloud mocha']),
          {
            inventoryItemId: 'soda',
            suggestion: null,
            reason: 'NO_STARTING_POINT',
            mayBeTooHighFor: [],
          },
        ],
      });
    await show();
    await looksRight('Hazelnut syrup, full');

    expect(rowOf('Hazelnut syrup')).toHaveTextContent(
      'Suggestion: full. May be too high.',
    );
    // A product name can be long, and staff can do nothing about it.
    expect(rowOf('Hazelnut syrup')).not.toHaveTextContent('Mystery latte');
    expect(rowOf('Soda water')).toHaveTextContent(
      'No suggestion yet. Count this item here and in storage first.',
    );
    expect(within(rowOf('Soda water')).queryByRole('button', { name: /Looks/ })).toBeNull();
  });

  it('stays the count of before when the suggestions do not load', async () => {
    answer = async () => json({ message: 'Internal server error' }, 500);
    await show();
    await waitFor(() => expect(asked).toBeGreaterThan(0));
    await user.click(syrupLevel('Low'));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button', { name: /Looks right/ })).toBeNull();
    await submit();

    expect(lineOf('syrup')).not.toHaveProperty('suggestionResponse');
  });

  it('says nothing about an answer that was there before the suggestion', async () => {
    let arrive!: (response: Response) => void;
    answer = () => new Promise((resolve) => (arrive = resolve));
    await show();
    await user.click(syrupLevel('Low'));
    await act(async () => arrive(json({ businessDate: '2026-07-30', items: SUGGESTED })));
    await looksRight('Soda water');

    expect(rowOf('Hazelnut syrup')).not.toHaveTextContent('Suggest');
    // Also when staff correct themselves: they still saw no suggestion.
    await user.click(syrupLevel('Quarter'));
    await submit();
    expect(lineOf('syrup')).toMatchObject({ level: 'QUARTER' });
    expect(lineOf('syrup')).not.toHaveProperty('suggestionResponse');
  });

  it('sends no response with only the storage of an item', async () => {
    await show();
    await looksRight('Soda water');
    const counter = screen.getByRole('spinbutton', { name: /Soda water/ });
    await user.type(counter, '3');
    await user.clear(counter);
    await user.click(await looksRight('Oat drink'));
    await user.click(screen.getByRole('button', { name: /^2\. Storage/ }));
    await user.type(screen.getByRole('spinbutton', { name: /Soda water/ }), '4');
    await submit();

    expect(lineOf('soda')).toEqual({ inventoryItemId: 'soda', storageQuarters: 16 });
    expect(lineOf('milk')).toMatchObject({ suggestionResponse: 'ACCEPTED' });
  });

  it('keeps an accepted suggestion after a reload', async () => {
    const page = await show();
    await user.click(await looksRight('Hazelnut syrup'));
    page.unmount();
    await show();
    await looksRight('Soda water');

    expect(syrupLevel('Half')).toBeChecked();
    expect(rowOf('Hazelnut syrup')).toHaveTextContent('Suggestion accepted');
    await submit();
    expect(lineOf('syrup')).toMatchObject({ suggestionResponse: 'ACCEPTED' });
  });

  it('asks again when the suggestion is another one after a reload', async () => {
    const page = await show();
    await user.click(await looksRight('Hazelnut syrup'));
    await user.type(screen.getByRole('spinbutton', { name: /Soda water/ }), '11');
    page.unmount();
    answer = async () =>
      json({
        businessDate: '2026-07-30',
        items: [
          suggest('syrup', null, StockLevel.LOW, ['Mystery latte']),
          suggest('soda', 10, null),
        ],
      });
    await show();
    await looksRight('Hazelnut syrup, low');

    expect(syrupLevel('Half')).not.toBeChecked();
    expect(rowOf('Hazelnut syrup')).toHaveTextContent(
      'New suggestion: low. Look and answer again.',
    );
    expect(rowOf('Hazelnut syrup')).not.toHaveTextContent('May be too high');
    // What staff saw for themselves stays.
    expect(screen.getByRole('spinbutton', { name: /Soda water/ })).toHaveValue(11);
    left('3 left');
  });

  it('forgets what staff saw after a submit', async () => {
    await show();
    await user.click(await looksRight('Hazelnut syrup'));
    expect(readCountDraft('close')?.suggestions).toEqual({ syrup: '|HALF' });
    await submit();

    await user.click(
      await screen.findByRole('button', { name: 'Record another closing count' }),
    );
    await user.click(syrupLevel('Low'));
    expect(readCountDraft('close')?.suggestions).toEqual({});
  });

  it('forgets what staff saw when they delete the unfinished count', async () => {
    const page = await show();
    await user.click(await looksRight('Hazelnut syrup'));
    page.unmount();
    answer = async () => json({ message: 'Internal server error' }, 500);
    await show();
    await user.click(
      screen.getByRole('button', { name: /Start again|Delete unfinished count/ }),
    );
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: /^Delete/,
      }),
    );
    await user.click(syrupLevel('Low'));
    await submit();

    expect(lineOf('syrup')).toMatchObject({ level: 'LOW' });
    expect(lineOf('syrup')).not.toHaveProperty('suggestionResponse');
  });

  it('asks for the suggestions of the new day', async () => {
    const day = { date: '2026-07-30' };
    await show({ day });
    await user.click(await looksRight('Hazelnut syrup'));
    expect(asked).toBe(1);

    day.date = '2026-07-31';
    answer = async () =>
      json({ businessDate: day.date, items: [suggest('soda', 7, null)] });
    await submit();
    await looksRight('Soda water, 7 bottles');
    expect(asked).toBe(2);
  });

  it('asks for the suggestions again for a new count of the same day', async () => {
    await show({
      submittedCount: savedCount,
      countAgain: { reopeningId: 'reopening', laterBusinessDate: null },
    });
    expect(asked).toBe(0);
    await user.click(await screen.findByRole('button', { name: 'Count again' }));
    await looksRight('Hazelnut syrup');
    expect(asked).toBe(1);
  });

  it('sends the count without them to an older server', async () => {
    refuseFirst = ['lines.0.property suggestionResponse should not exist'];
    await show();
    await user.click(await looksRight('Hazelnut syrup'));
    await submit();

    await waitFor(() => expect(sent).toHaveLength(2));
    expect(lineOf('syrup')).toEqual({
      inventoryItemId: 'syrup',
      level: 'HALF',
      notes: null,
    });
    expect(sent[1]!.clientGeneratedId).toBe(sent[0]!.clientGeneratedId);
  });

  it('has none for a correction, for the storage and at opening', async () => {
    const page = await show({ submittedCount: savedCount });
    await user.click(
      screen.getByRole('button', { name: 'Record another closing count' }),
    );
    expect(syrupLevel('Half')).toBeVisible();
    expect(screen.queryByText(/Suggest/)).toBeNull();
    page.unmount();

    const opening = await show({ phase: 'open' });
    expect(screen.queryByText(/Suggest/)).toBeNull();
    expect(asked).toBe(0);
    opening.unmount();

    window.localStorage.clear();
    await show();
    await looksRight('Hazelnut syrup');
    await user.click(screen.getByRole('button', { name: /^2\. Storage/ }));
    expect(screen.queryByText(/Suggest/)).toBeNull();
    for (const box of screen.getAllByRole('spinbutton')) expect(box).toHaveValue(null);
  });

  it('explains the suggestion in the help of the counter', async () => {
    await show();
    await user.click(screen.getByRole('button', { name: 'How to count' }));
    expect(screen.getByRole('dialog')).toHaveTextContent(
      'It is not counted yet. Look at the item first.',
    );
    expect(screen.getByRole('dialog')).toHaveTextContent(
      '"May be too high" means the app does not know every recipe. There can be less than it says. Look carefully.',
    );
  });
});
