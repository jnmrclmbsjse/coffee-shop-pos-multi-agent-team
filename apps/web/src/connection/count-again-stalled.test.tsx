import { act, fireEvent, render, screen } from '@testing-library/react';
import {
  CountMethod,
  DayType,
  type CountSheet,
  type SubmitStockCountInput,
} from '@coffee-shop/shared';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SignedInAs } from '../auth/session-test-utils';
import { ClosingCountPage } from '../inventory/StaffInventoryPages';

const CUP_ID = '20000000-0000-4000-8000-000000000001';
const REOPENING_ID = '50000000-0000-4000-8000-000000000001';
const MAYA = { id: '30000000-0000-4000-8000-000000000001', displayName: 'Maya' };

const saved = (id: string, cups: number) => ({
  id,
  phase: 'close',
  submittedByStaffMemberId: MAYA.id,
  submittedByNameSnapshot: 'Ben',
  shiftLeadStaffMemberId: null,
  shiftLeadNameSnapshot: null,
  notes: null,
  correctsStockCountId: null,
  recordedAt: '2026-12-27T12:00:00.000Z',
  cutOffAt: '2026-12-27T12:00:00.000Z',
  lines: [
    {
      inventoryItemId: CUP_ID,
      itemName: 'Cup',
      itemSize: '12oz',
      unit: 'pcs',
      categoryName: 'Cups',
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
});
const sheet = {
  phase: 'close',
  businessDay: {
    isOpen: true,
    businessDate: '2026-12-27',
    dayType: DayType.NORMAL,
    openingFloatCents: null,
    openedByDisplayName: 'Maya',
    openedAt: '2026-12-27T00:00:00.000Z',
  },
  items: [
    {
      id: CUP_ID,
      name: 'Cup',
      size: '12oz',
      unit: 'pcs',
      categoryId: 'cups',
      categoryName: 'Cups',
      lastStorageQuarters: null,
      lastStorageDate: null,
      countMethod: CountMethod.QUANTITY,
      critical: false,
      reconciled: true,
    },
  ],
  submittedCount: saved('first-id', 38),
  lastClosingCount: null,
  countAgain: { reopeningId: REOPENING_ID, laterBusinessDate: null },
} as unknown as CountSheet;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
const never = () => new Promise<Response>(() => undefined);
const after = (ms: number, response: Response) =>
  new Promise<Response>((resolve) => setTimeout(() => resolve(response), ms));
const refusal = (code: string) =>
  json(409, { code, message: 'Someone saved a newer closing count. This count was not saved.' });

/** The time limit is real here, and only the clock is not. */
describe('counting again without an answer', () => {
  let readSheet: () => Promise<Response>;
  let expected: () => Promise<Response>;
  let save: () => Promise<Response>;
  let posts: SubmitStockCountInput[];
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  async function press(name: string) {
    fireEvent.click(screen.getByRole('button', { name }));
    await pass(0);
  }

  beforeEach(() => {
    vi.useFakeTimers({ now: Date.parse('2026-12-27T14:00:00Z') });
    window.localStorage.clear();
    vi.stubGlobal('scrollTo', vi.fn());
    posts = [];
    readSheet = async () => json(200, sheet);
    expected = async () =>
      json(201, { lines: [{ inventoryItemId: CUP_ID, expectedQuantity: 97 }] });
    save = never;
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (url, init) => {
        const { pathname } = new URL(String(url));
        if (pathname === '/inventory/counts/staff') return json(200, [MAYA]);
        if (pathname.endsWith('-sheet')) return readSheet();
        if (pathname.endsWith('/expected-amounts')) return expected();
        posts.push(JSON.parse(String(init?.body)));
        return save();
      }),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  async function countAgain() {
    render(
      <SignedInAs staffMemberId={MAYA.id}>
        <MemoryRouter>
          <ClosingCountPage />
        </MemoryRouter>
      </SignedInAs>,
    );
    await pass(0);
    await press('Count again');
    fireEvent.change(screen.getByLabelText(/^Quantity for Cup/), {
      target: { value: '37' },
    });
    await press('Go to 2. Storage');
    fireEvent.change(screen.getByLabelText(/^Storage for Cup/), {
      target: { value: '60' },
    });
    await pass(0);
    await press('Submit closing count');
  }
  const UNKNOWN = /^We could not confirm that the count was saved\. Your entries are still here\. Submit again: it will not be saved twice\./;

  it('NewCount_AnsweredAfterNineSeconds_IsSaved', async () => {
    save = () => after(9_000, json(201, saved('second-id', 37)));
    await countAgain();
    await pass(9_000);
    expect(screen.getByText('Count submitted')).toBeInTheDocument();
  });

  it('NewCount_WithoutAnAnswer_KeepsTheNumbersAndSendsTheSameAgain', async () => {
    await countAgain();
    await pass(9_999);
    expect(screen.queryByText(UNKNOWN)).not.toBeInTheDocument();
    await pass(1);
    expect(screen.getByText(UNKNOWN)).toBeInTheDocument();
    expect(screen.queryByText(/not saved/)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/^Storage for Cup/)).toHaveValue(60);

    save = async () => json(201, saved('second-id', 37));
    await press('Submit closing count');
    expect(screen.getByText('Count submitted')).toBeInTheDocument();
    expect(posts).toHaveLength(2);
    expect(posts[1]).toEqual(posts[0]);
    expect(posts[1]).toMatchObject({ reopeningId: REOPENING_ID });
  });

  it.each(['NEWER_COUNT_SAVED', 'LATER_DAY_OPENED', 'DAY_OPENED_AGAIN'])(
    'NewCount_RefusedWith%s_KeepsTheNumbersWhenTheSavedCountDoesNotLoad',
    async (code) => {
      await countAgain();
      await pass(10_000);
      save = async () => refusal(code);
      readSheet = never;
      await press('Submit closing count');
      await pass(10_000);
      expect(
        screen.getByText(
          /This count was not saved\. The saved count could not be loaded\. Your entries are still here\. Submit again to load it\./,
        ),
      ).toBeInTheDocument();
      expect(screen.getByLabelText(/^Storage for Cup/)).toHaveValue(60);

      // Refused, so the next try is a new one, and the server is asked again.
      readSheet = async () => json(200, sheet);
      await press('Submit closing count');
      expect(posts[2]!.clientGeneratedId).not.toBe(posts[1]!.clientGeneratedId);
    },
  );

  it('ExpectedNumber_WithoutAnAnswer_HoldsTheCountForFiveSecondsOnly', async () => {
    expected = never;
    save = async () => json(201, saved('second-id', 37));
    await countAgain();
    expect(posts).toHaveLength(0);
    await pass(5_000);
    expect(screen.getByText('Count submitted')).toBeInTheDocument();
  });
});
