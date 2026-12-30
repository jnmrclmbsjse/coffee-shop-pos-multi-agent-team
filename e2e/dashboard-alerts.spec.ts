import { randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { isoShift, shopToday } from './fixtures/reporting-seed';
import {
  balanceDrawers,
  clearAlertsWorld,
  recordEverything,
  seedAlertsWorld,
  type AlertsWorld,
} from './fixtures/dashboard-alerts';

/**
 * The owner opens the Dashboard and sees what needs attention. The panel is
 * `AttentionPanel`, below the figures of the trading day.
 */

const ADMIN_USERNAME = process.env.E2E_ADMIN_USERNAME ?? 'admin';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? 'replace-before-seeding';
const STAFF_USERNAME = process.env.E2E_STAFF_USERNAME ?? 'staff';
const STAFF_PASSWORD = process.env.E2E_STAFF_PASSWORD ?? 'replace-before-seeding';
const API_BASE_URL = process.env.E2E_API_URL ?? 'http://localhost:3000';

test.describe.configure({ mode: 'serial' });

let world: AlertsWorld;

async function signInAsAdmin(page: Page): Promise<void> {
  await page.goto('/sign-in');
  await page.locator('#username').fill(ADMIN_USERNAME);
  await page.locator('#password').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

function panel(page: Page): Locator {
  return page.getByRole('region', { name: 'Needs your attention' });
}

/** The cell of one alert: its words, its link and its buttons. */
function alert(page: Page, label: string): Locator {
  return panel(page)
    .getByRole('listitem')
    .filter({ has: page.getByRole('heading', { name: label, exact: true }) });
}

/** `26 Dec`, as the panel writes it. */
function dayAndMonth(isoDate: string): string {
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  const month = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ][date.getUTCMonth()];
  return `${date.getUTCDate()} ${month}`;
}

async function expectAddress(page: Page, address: string): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => location.pathname + location.search + location.hash))
    .toBe(address);
}

async function answer(page: Page, path: string, json: unknown): Promise<void> {
  await page.route(`${API_BASE_URL}${path}`, (route) =>
    route.fulfill({
      json,
      headers: {
        'Access-Control-Allow-Origin': new URL(page.url()).origin,
        'Access-Control-Allow-Credentials': 'true',
      },
    }),
  );
}

/** The real reminder depends on today, and has its own tests. */
const answerPayday = (page: Page, payday: unknown) =>
  answer(page, '/alerts/payday', { payday });

const answerCups = (page: Page, days: unknown[]) =>
  answer(page, '/alerts/cups', { days });

/** The stock of the shared database depends on the specs that ran before. */
const answerStock = (
  page: Page,
  namesToBuy: string[],
  changes: object = {},
) =>
  answer(page, '/inventory/buy-list', {
    businessDay: { isOpen: false, businessDate: null, dayType: null },
    hasCount: true,
    selectedPhase: 'close',
    selectedCountId: randomUUID(),
    selectedCountRecordedAt: new Date().toISOString(),
    rows: namesToBuy.map((itemName) => ({
      inventoryItemId: randomUUID(),
      itemName,
      size: null,
      unit: 'pcs',
      critical: false,
      countMethod: 'QUANTITY',
      quantity: 0,
      level: null,
      storageQuarters: 0,
      totalQuantity: 0,
      par: 5,
      parLevel: null,
      status: 'URGENT',
      refill: null,
      buy: { quantity: 5, unit: 'ITEM', status: 'URGENT' },
      buyReason: 'BELOW_TARGET',
      reason: null,
      notes: null,
      ...changes,
    })),
  });

test.beforeEach(() => {
  world = seedAlertsWorld();
});

test.afterAll(() => clearAlertsWorld());

test('each alert matches its own page and opens it', async ({ page }) => {
  await signInAsAdmin(page);
  const [yesterday, second, third] = world.days.map(dayAndMonth);
  const cash = alert(page, 'Cash');
  const salary = alert(page, 'Salary');
  const journal = alert(page, 'Journal');

  await expect(cash).toContainText(`${yesterday}: ₱120.00 short`);
  await expect(cash).toContainText(
    `7 days to ${yesterday}: ₱205.00 short, ₱120.00 over`,
  );
  await expect(salary).toContainText(`${third}: no salary recorded`);
  await expect(salary).toContainText(`${second}: no salary recorded`);
  await expect(salary).toContainText(
    `${yesterday}: no salary recorded for Bruno, Maya`,
  );
  await expect(journal).toContainText('Chair: 3 days not recorded');
  await expect(journal).toContainText('Rent: 3 days not recorded');

  await cash.getByRole('link').click();
  await expectAddress(
    page,
    `/reports?from=${isoShift(world.days[0], -6)}&to=${world.days[0]}#daily-reconciliation`,
  );
  const newestDay = page
    .getByRole('table', { name: /Daily reconciliation/ })
    .getByRole('row')
    .nth(1);
  await expect(newestDay).toContainText('₱120.00');
  await expect(newestDay).toContainText('Short');

  await page.goBack();
  await salary.getByRole('link').click();
  await expectAddress(page, `/compensation?day=${world.days[2]}`);
  await expect(
    page.getByRole('heading', { name: 'Compensation', level: 1 }),
  ).toBeVisible();

  await page.goBack();
  await journal.getByRole('link').click();
  await expectAddress(page, `/journal?ledger=${world.chairId}`);
  await page.getByRole('button', { name: /^Bulk add/ }).click();
  await expect(page.getByRole('checkbox', { name: /^Include/ })).toHaveCount(3);
});

test('one alert that cannot load leaves the others, and can be tried again', async ({
  page,
}) => {
  await page.route(`${API_BASE_URL}/alerts/journal`, (route) => route.abort());
  await signInAsAdmin(page);

  await expect(
    panel(page).getByText('Could not check the Journal.'),
  ).toBeVisible();
  await expect(alert(page, 'Cash').getByRole('link')).toBeVisible();
  await expect(alert(page, 'Salary').getByRole('link')).toBeVisible();

  await page.unroute(`${API_BASE_URL}/alerts/journal`);
  await panel(page).getByRole('button', { name: 'Try again: Journal' }).click();
  await expect(alert(page, 'Journal').getByRole('link')).toBeVisible();
});

test('nothing is left to do only when every alert is clear', async ({ page }) => {
  await signInAsAdmin(page);
  await answerPayday(page, null);
  await answerStock(page, []);
  await answerCups(page, []);
  balanceDrawers();
  recordEverything(world);

  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(`${API_BASE_URL}/alerts/journal`, async (route) => {
    await held;
    await route.continue();
  });
  await page.reload();

  await expect(panel(page).getByRole('listitem')).toHaveCount(1);
  await expect(panel(page).getByRole('listitem')).toContainText('Checking…');
  await expect(
    panel(page).getByText('Nothing needs your attention'),
  ).toBeHidden();

  release();
  await expect(panel(page).getByRole('status')).toHaveText(
    /Nothing needs your attention\. ?Checked: cash, cups and lids, stock, payday, salary for the last 15 days, and the Journal\./,
  );
  await expect(panel(page).getByRole('listitem')).toHaveCount(0);
});

test('a small space separates two cups', async ({ page }) => {
  await signInAsAdmin(page);
  const cup = (size: string) => ({
    itemName: 'PET cup',
    size,
    phase: 'close',
    state: 'COUNTED',
    gapQty: -1,
    atCount: { gapQty: -3, isEarlierCount: true },
    newCountGapQty: -2,
  });
  await answerCups(page, [
    {
      businessDate: world.days[0],
      uncounted: null,
      withoutNumber: 0,
      items: [cup('12oz'), cup('16oz')],
    },
  ]);
  await page.reload();
  const line = (size: string) =>
    alert(page, 'Cups and lids').getByText(`PET cup ${size}: 1 short on`);
  await expect(line('16oz')).toContainText(
    'It was 3 short at an earlier count, then 2 short at the new count.',
  );
  const gap = (await boxOf(line('16oz'))).y - (await bottomOf(line('12oz')));
  expect(gap).toBeGreaterThanOrEqual(3);
  expect(gap).toBeLessThanOrEqual(8);
});

test('the cups row opens the day of the gap, not the day without a count', async ({
  page,
}) => {
  await signInAsAdmin(page);
  const [newest, older] = world.days;
  await answerCups(page, [
    { businessDate: newest, uncounted: 'DAY', withoutNumber: 0, items: [] },
    {
      businessDate: older,
      uncounted: null,
      withoutNumber: 0,
      items: [
        {
          itemName: 'PET cup',
          size: '16oz',
          phase: 'close',
          state: 'COUNTED',
          gapQty: -4,
        },
      ],
    },
  ]);
  await page.reload();

  const cups = alert(page, 'Cups and lids');
  await expect(cups).toContainText(
    `${dayAndMonth(newest)}: cups were not counted`,
  );
  await expect(cups).toContainText(`Open ${dayAndMonth(older)}`);
  await cups.getByRole('link').click();
  await expectAddress(page, `/reports/daily-inventory?date=${older}#cup-gaps`);
  await expect(page.getByLabel('Business date')).toHaveValue(older);
});

test('on a phone each item without an answer has its own line', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInAsAdmin(page);
  await answerStock(page, ['Caramel', 'Honey', 'Vanilla'], {
    buy: null,
    reason: 'SIZE_MISSING',
  });
  await page.goto('/buy-list');

  const links = page
    .getByRole('region', { name: /^Cannot tell yet/ })
    .getByRole('link');
  await expect(links).toHaveCount(3);
  let below = 0;
  for (const link of await links.all()) {
    const box = (await link.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.y).toBeGreaterThanOrEqual(below);
    below = box.y + box.height;
  }
});

test('the owner opens the Buy list from the Dashboard', async ({ page }) => {
  await signInAsAdmin(page);
  await answerStock(page, ['Straws', 'Napkins']);
  await page.reload();

  const buy = alert(page, 'Buy');
  await expect(buy).toContainText('Napkins, Straws');
  await buy.getByRole('link').click();
  await expectAddress(page, '/buy-list');
  await expect(
    page.getByRole('heading', { name: 'Buy list', level: 1 }),
  ).toBeVisible();
  await expect(page.getByRole('region', { name: /^Buy/ })).toContainText(
    'Napkins',
  );
});

const LONG_CUPS = (day: string) => [
  {
    businessDate: day,
    uncounted: null,
    withoutNumber: 0,
    items: ['16oz', '22oz', '12oz', '8oz', '6oz'].map((size, index) => ({
      itemName: 'PET cup',
      size,
      phase: 'close',
      state: 'COUNTED',
      gapQty: index - 9,
    })),
  },
];

const LONG_NAME = 'Iced Salted Caramel Macchiato with Oat Milk and Extra Vanilla';

/** Large amounts, so that a figure that does not fit is seen here. */
const answerSales = (page: Page) =>
  answer(page, '/reporting/dashboard', {
    summary: {
      date: shopToday(),
      status: 'open',
      orderCount: 870,
      grossSalesCents: 17_345_600,
      cashSalesCents: 12_345_600,
      onlineSalesCents: 5_000_000,
      averageOrderValueCents: 14_190,
      cashTipsCents: 142_000,
    },
    salesTrend: Array.from({ length: 14 }, (_, index) => ({
      date: isoShift(shopToday(), index - 13),
      cashSalesCents: 1_000_000 + index * 10_000,
      onlineSalesCents: 500_000,
    })),
    topProducts: [LONG_NAME, 'Americano', 'Matcha', 'Mocha', 'Cocoa'].map(
      (productName, index) => ({
        productId: productName,
        productName,
        quantitySold: 90 - index,
        cupsSold: 90 - index,
        revenueCents: 900_000 - index * 100_000,
      }),
    ),
  });

async function openWithSixAlerts(page: Page): Promise<void> {
  await signInAsAdmin(page);
  await answerSales(page);
  await answerPayday(page, { date: '2026-12-20', daysAway: 3 });
  await answerCups(page, LONG_CUPS(world.days[0]));
  await answerStock(page, [
    'Chocolate powder',
    'Condensed milk',
    'Evaporated milk',
    'Napkins',
    'Oat milk',
    'Straws',
  ]);
  await page.reload();
  await expect(panel(page).getByRole('listitem')).toHaveCount(6);
  await expect(page.getByText(LONG_NAME)).toBeVisible();
}

const boxOf = async (part: Locator) => (await part.boundingBox())!;
const bottomOf = async (part: Locator) => {
  const { y, height } = await boxOf(part);
  return y + height;
};

/** What is too small, cut off or too wide, by name. */
const faults = (page: Page) =>
  page.locator('.ui-page').evaluate((main) => {
    const found: string[] = [];
    const name = (element: Element) =>
      `${element.tagName} ${element.className} "${element.textContent?.trim().slice(0, 30)}"`;
    const { scrollWidth, clientWidth } = document.documentElement;
    if (scrollWidth > clientWidth) found.push('the page scrolls sideways');
    for (const element of main.querySelectorAll<HTMLElement>('*')) {
      if (!element.checkVisibility()) continue;
      const text = Array.from(element.childNodes).some(
        (node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim(),
      );
      if (text && parseFloat(getComputedStyle(element).fontSize) < 14) {
        found.push(`small text: ${name(element)}`);
      }
      if (
        element.matches('a, button, summary') &&
        element.getBoundingClientRect().height < 44
      ) {
        found.push(`small target: ${name(element)}`);
      }
      if (
        element.matches('.sales-bars, .product-bar-label strong') &&
        element.scrollWidth > element.clientWidth
      ) {
        found.push(`cut off: ${name(element)}`);
      }
      // The amount can be wider than its cell without a scroll width to show it.
      if (
        element.matches('.report-metric dd') &&
        element.getBoundingClientRect().right >
          element.parentElement!.getBoundingClientRect().right
      ) {
        found.push(`too wide: ${name(element)}`);
      }
    }
    return found;
  });

const setMenuWidth = (page: Page, width: number) =>
  page.addStyleTag({
    content: `
      .catalog-admin-shell { grid-template-columns: ${width}px minmax(0, 1fr); }
      .admin-sidebar { overflow: hidden; }
    `,
  });

for (const [width, height, inARow] of [
  [1440, 900, 3],
  [1180, 820, 3],
  [1080, 810, 3],
  [820, 1180, 2],
  [375, 812, 1],
] as const) {
  test(`at ${width} wide the widgets fit, and are easy to read and tap`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await openWithSixAlerts(page);

    const cells = panel(page).getByRole('listitem');
    if (width >= 1080) {
      const figures = page.locator('.report-metric');
      await expect(figures).toHaveCount(6);
      for (const figure of await figures.all()) {
        expect(await bottomOf(figure)).toBeLessThanOrEqual(height);
      }
      for (const cell of (await cells.all()).slice(0, inARow)) {
        expect(await bottomOf(cell)).toBeLessThanOrEqual(height);
      }
    }
    const cellsInARow = async () => {
      const tops = await Promise.all(
        (await cells.all()).map(async (cell) => Math.round((await boxOf(cell)).y)),
      );
      return tops.filter((top) => top === tops[0]).length;
    };
    expect(await cellsInARow()).toBe(inARow);

    await alert(page, 'Cups and lids')
      .getByRole('button', { name: 'Show 2 more: Cups and lids' })
      .click();
    await expect(alert(page, 'Cups and lids')).toContainText('PET cup 6oz');

    expect(await faults(page)).toEqual([]);

    const bars = page.locator('.sales-bar-column');
    await expect(bars).toHaveCount(14);
    const chart = await boxOf(page.locator('.sales-bars'));
    const days = page.locator('.sales-bar-day');
    const first = await boxOf(days.first());
    const last = await boxOf(days.last());
    const leftSpace = first.x - chart.x;
    const rightSpace = chart.x + chart.width - last.x - last.width;
    expect(Math.abs(leftSpace - rightSpace)).toBeLessThan(1);
    // The last day sold the most, so its two colours fill its column.
    const [cash, online] = await Promise.all(
      ['.sales-bar-cash', '.sales-bar-online'].map(async (part) =>
        (await boxOf(bars.last().locator(part))).height,
      ),
    );
    expect(cash! + online!).toBeGreaterThan(100);

    const products = page.getByRole('region', { name: 'Top base products' });
    const name = await boxOf(products.getByText(LONG_NAME));
    const title = await boxOf(products.getByRole('heading'));
    expect(Math.abs(name.x - title.x)).toBeLessThan(1);

    if (width === 375) {
      const words = alert(page, 'Cash').getByText('7 days to');
      const action = alert(page, 'Cash').getByRole('link');
      expect((await boxOf(action)).y).toBeGreaterThanOrEqual(await bottomOf(words));
      return;
    }

    // The widgets follow the room beside the menu, also when it is closed.
    await setMenuWidth(page, 88);
    expect(await cellsInARow()).toBe(inARow);
    expect(await faults(page)).toEqual([]);
    if (width === 1440) {
      // 837px for the card is the least room with six figures in one row.
      await setMenuWidth(page, width - 837 - 64);
      const figures = page.locator('.report-metric');
      expect(Math.round((await boxOf(page.locator('.summary-metrics'))).width)).toBe(835);
      expect((await boxOf(figures.first())).y).toBe((await boxOf(figures.last())).y);
      expect(await faults(page)).toEqual([]);
    }
    await setMenuWidth(page, width - 640);
    expect(await cellsInARow()).toBe(2);
    expect(await faults(page)).toEqual([]);
  });
}

for (const [width, count, rows] of [
  [1440, 5, [3, 2]],
  [1440, 4, [2, 2]],
  [820, 5, [2, 2, 1]],
  [1440, 1, [1]],
] as const) {
  test(`at ${width} wide ${count} alerts fill their rows`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await signInAsAdmin(page);
    const shown = ['cups', 'buy', 'payday', 'salary', 'journal'].slice(0, count);
    const has = (id: string) => shown.includes(id);
    await answer(page, '/alerts/cash', { lastClosedDay: null, recentDays: null });
    await answerCups(page, LONG_CUPS(world.days[0]));
    await answerStock(page, has('buy') ? ['Straws'] : []);
    await answerPayday(page, has('payday') ? { date: '2026-12-20', daysAway: 3 } : null);
    await answer(page, '/alerts/salary', {
      days: has('salary') ? [{ businessDate: world.days[0], staff: [] }] : [],
    });
    if (!has('journal')) await answer(page, '/alerts/journal', { ledgers: [] });
    await page.reload();

    const cells = panel(page).getByRole('listitem');
    await expect(cells).toHaveCount(count);
    const list = await boxOf(panel(page).getByRole('list'));
    const boxes = await Promise.all((await cells.all()).map(boxOf));
    let first = 0;
    for (const inRow of rows) {
      const row = boxes.slice(first, first + inRow);
      expect(new Set(row.map(({ y }) => Math.round(y))).size).toBe(1);
      const last = row.at(-1)!;
      expect(Math.abs(last.x + last.width - (list.x + list.width))).toBeLessThan(2);
      first += inRow;
    }
    if (count === 1) {
      const words = await boxOf(cells.getByText(/^PET cup 16oz/));
      const action = await boxOf(cells.getByRole('link'));
      expect(action.x - (words.x + words.width)).toBeLessThan(120);
      expect(action.y).toBeLessThan(await bottomOf(cells));
    }
  });
}

test('failed sales figures leave the alerts working, and come back together', async ({
  page,
}) => {
  await signInAsAdmin(page);
  const sales = `${API_BASE_URL}/reporting/dashboard`;
  await page.route(sales, (route) => route.abort());
  await page.reload();

  await expect(page.getByRole('alert')).toHaveText('The trading day could not be loaded.');
  await expect(page.getByText('The sales trend could not be loaded.')).toBeVisible();
  await expect(page.getByText('The top products could not be loaded.')).toBeVisible();
  const main = page.locator('.ui-page');
  await expect(main.getByRole('term')).toHaveCount(0);
  await expect(
    main.getByText(/^(No trading day data|No sales trend data|No sales in the last)/),
  ).toHaveCount(0);
  await expect(alert(page, 'Cash').getByRole('link')).toBeVisible();

  await page.unroute(sales);
  await answerSales(page);
  await page.getByRole('button', { name: 'Try again: top products' }).click();
  await expect(page.getByText(LONG_NAME)).toBeVisible();
  await expect(page.locator('.report-metric')).toHaveCount(6);
  await expect(page.getByRole('heading', { name: 'Top base products' })).toBeFocused();
});

test('the Cash and Cups links land on their part of the report', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await signInAsAdmin(page);
  const day = world.days[0];
  await answerCups(page, LONG_CUPS(day));
  await answer(page, `/reporting/daily-inventory?date=${day}`, {
    businessDate: day,
    locationId: null,
    hasInventoryInformation: true,
    reconciliation: Array.from({ length: 16 }, (_, index) => ({
      inventoryItemId: `cup-${index}`,
      itemName: `Cup ${index}`,
      openingQty: 12,
      deliveriesQty: 0,
      wastageQty: 0,
      soldQty: 2,
      expectedQty: 10,
      actualQty: 10,
      varianceQty: 0,
    })),
    countNotes: [],
    restock: {
      businessDay: {
        isOpen: false,
        businessDate: day,
        dayType: 'NORMAL',
        openingFloatCents: 0,
        openedByDisplayName: 'Maya',
        openedAt: `${day}T00:30:00.000Z`,
      },
      hasCount: false,
      selectedPhase: null,
      selectedCountId: null,
      selectedCountRecordedAt: null,
      rows: [],
    },
  });
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(`${API_BASE_URL}/inventory/gaps?*`, async (route) => {
    await held;
    await route.continue();
  });
  await page.reload();

  await alert(page, 'Cups and lids').getByRole('link').click();
  const gaps = page.getByRole('heading', { name: 'Gaps in cups and lids' });
  await expect(page.getByText('Loading gaps…')).toBeAttached();
  await expect(gaps).not.toBeFocused();
  release();
  await expect(gaps).toBeFocused();
  await expect(gaps).toBeInViewport({ ratio: 1 });

  await page.goBack();
  await alert(page, 'Cash').getByRole('link').click();
  const days = page.getByRole('heading', { name: 'Daily reconciliation' });
  await expect(days).toBeFocused();
  await expect(days).toBeInViewport({ ratio: 1 });
});

test('staff are refused every alert', async ({ request }) => {
  const signedIn = await request.post(`${API_BASE_URL}/auth/staff/login`, {
    data: {
      username: STAFF_USERNAME,
      password: STAFF_PASSWORD,
      deviceId: randomUUID(),
    },
  });
  expect(signedIn.ok()).toBeTruthy();
  const buyList = await request.get(`${API_BASE_URL}/inventory/buy-list`);
  expect(buyList.status()).toBe(403);
  for (const alert of ['cash', 'cups', 'payday', 'salary', 'journal']) {
    const response = await request.get(`${API_BASE_URL}/alerts/${alert}`);
    expect(response.status(), alert).toBe(403);
  }
});
