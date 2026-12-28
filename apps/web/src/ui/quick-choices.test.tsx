import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { NavigationType } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { ProductsPage } from '../catalog/ProductsPage';
import { CompensationPage } from '../compensation/CompensationPage';
import { JournalPage } from '../journal/JournalPage';
import { OrderHistoryPage } from '../pages/OrderHistoryPage';
import { ExpensesReportPage } from '../reporting/ExpensesReportPage';
import { ReportsPage } from '../reporting/ReportsPage';
import { useReportRange } from '../reporting/useReportRange';
import { lateRouter } from './late-router';
import { useTab } from './Tabs';
import { withArrivalNotice } from './use-arrival-notice';

/** Every page here keeps its choices when they are made before the address shows. */
const ledgers = ['rent', 'meals'].map((id) => ({
  id,
  name: id,
  startDate: '2026-09-01',
  startingBalanceCents: 0,
  balanceCents: 0,
  suggestionKind: 'NONE',
  isBuiltIn: false,
  locationId: null,
  createdAt: '2026-09-01T00:00:00.000Z',
}));

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      const path = new URL(String(url), 'http://shop.test').pathname;
      if (path.endsWith('/journal/ledgers')) {
        return Promise.resolve(Response.json(ledgers));
      }
      const ledger = ledgers.find(({ id }) => path.endsWith(`/ledgers/${id}`));
      return ledger
        ? Promise.resolve(
            Response.json({ ...ledger, deposits: [], withdrawals: [] }),
          )
        : new Promise(() => undefined);
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function open(page: ReactNode, address: string) {
  const router = lateRouter(address);
  render(<router.LateRouter>{page}</router.LateRouter>);
  return {
    ...router,
    last: () => Object.fromEntries(new URLSearchParams(router.waiting().at(-1))),
  };
}
const press = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole('button', { name }));
const choose = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('Quick choices on one page', () => {
  function openTabbedReport() {
    const router = lateRouter('/report?from=2026-12-01&to=2026-12-15');
    const { result } = renderHook(
      () => {
        const [, setTab, address] = useTab(['first', 'second']);
        const load = () => new Promise<never>(() => undefined);
        return { setTab, range: useReportRange(address, load, '') };
      },
      { wrapper: router.LateRouter },
    );
    return {
      waiting: router.waiting,
      tab: () => act(() => result.current.setTab('second')),
      period: () => act(() => result.current.range.setFrom('2026-12-05')),
    };
  }

  it.each([
    ['tab', 'period'],
    ['period', 'tab'],
  ] as const)('TabAndPeriod_%sFirst_KeepsBoth', (first, second) => {
    const page = openTabbedReport();
    page[first]();
    page[second]();
    const last = new URLSearchParams(page.waiting().at(-1));
    expect(last.get('tab')).toBe('second');
    expect(last.get('from')).toBe('2026-12-05');
  });

  it('Compensation_TabThenPeriods_KeepsAll', () => {
    const page = open(<CompensationPage />, '/compensation?from=2026-12-01&to=2026-12-15');
    press('Adjustments');
    choose('From', '2026-12-05');
    page.showNext();
    choose('To', '2026-12-10');
    expect(page.last()).toEqual({ tab: 'adjustments', from: '2026-12-05', to: '2026-12-10' });
  });

  it('Compensation_PeriodThenTab_KeepsAll', () => {
    const page = open(<CompensationPage />, '/compensation?from=2026-12-01&to=2026-12-15');
    choose('From', '2026-12-05');
    press('Adjustments');
    page.showNext();
    choose('To', '2026-12-10');
    expect(page.last()).toEqual({ tab: 'adjustments', from: '2026-12-05', to: '2026-12-10' });
  });

  it('Journal_LedgerThenTab_KeepsBoth', async () => {
    const page = open(<JournalPage />, '/journal?ledger=rent');
    await screen.findByRole('button', { name: 'Bulk add' });
    press(/^meals/);
    press('Bulk add');
    page.showNext();
    press(/^rent/);
    expect(page.last()).toEqual({ ledger: 'rent', tab: 'bulk' });
  });

  it('Journal_TabThenLedger_KeepsBoth', async () => {
    const page = open(<JournalPage />, '/journal?ledger=rent');
    await screen.findByRole('button', { name: 'Bulk add' });
    press('Bulk add');
    press(/^meals/);
    page.showNext();
    press('Activity');
    expect(page.last()).toEqual({ ledger: 'meals' });
  });

  it('OrderHistory_ThreeFilters_KeepsAll', () => {
    const page = open(<OrderHistoryPage />, '/order-history');
    choose('Status', 'Completed');
    choose('Payment', 'Cash');
    page.showNext();
    choose('Service', 'DINE_IN');
    expect(page.last()).toEqual({ status: 'Completed', paymentMethod: 'Cash', serviceType: 'DINE_IN' });
  });

  it('Products_SearchThenFilters_KeepsAll', () => {
    const page = open(<ProductsPage />, '/catalog/products?category=drinks');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'latte' } });
    choose('On the menu', 'active');
    page.showNext();
    choose('Category', '');
    expect(page.last()).toEqual({ search: 'latte', status: 'active' });
  });

  it('Products_QuickChoiceAfterASave_IsKept', () => {
    const page = open(<ProductsPage />, '/other');
    page.showOutside(
      '/catalog/products',
      NavigationType.Push,
      withArrivalNotice('Latte was saved.'),
    );
    choose('On the menu', 'active');
    page.showNext();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'latte' } });
    expect(page.last()).toEqual({ search: 'latte', status: 'active' });
  });

  it.each([
    ['Sales', <ReportsPage key="sales" />],
    ['Expenses', <ExpensesReportPage key="expenses" />],
  ])('%sReport_BothDates_AreKept', (_name, reportPage) => {
    const page = open(reportPage, '/reports?from=2026-12-01&to=2026-12-15&keep=1');
    choose('From', '2026-12-05');
    choose('To', '2026-12-10');
    page.showNext();
    choose('From', '2026-12-06');
    expect(page.last()).toEqual({ from: '2026-12-06', to: '2026-12-10', keep: '1' });
  });
});
