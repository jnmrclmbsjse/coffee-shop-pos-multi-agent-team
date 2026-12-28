import { randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { isoShift } from './fixtures/reporting-seed';
import {
  balanceDrawers,
  clearAlertsWorld,
  recordEverything,
  seedAlertsWorld,
  type AlertsWorld,
} from './fixtures/dashboard-alerts';

/**
 * The owner opens the Dashboard and sees what needs attention. The panel is
 * `AttentionPanel`, placed at the top of the Dashboard.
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
    .poll(() => page.evaluate(() => location.pathname + location.search))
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
  const cash = panel(page).getByRole('link', { name: /^Cash/ });
  const salary = panel(page).getByRole('link', { name: /^Salary/ });
  const journal = panel(page).getByRole('link', { name: /^Journal/ });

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

  await cash.click();
  await expectAddress(
    page,
    `/reports?from=${isoShift(world.days[0], -6)}&to=${world.days[0]}`,
  );
  const newestDay = page
    .getByRole('table', { name: /Daily reconciliation/ })
    .getByRole('row')
    .nth(1);
  await expect(newestDay).toContainText('₱120.00');
  await expect(newestDay).toContainText('Short');

  await page.goBack();
  await salary.click();
  await expectAddress(page, `/compensation?day=${world.days[2]}`);
  await expect(
    page.getByRole('heading', { name: 'Compensation', level: 1 }),
  ).toBeVisible();

  await page.goBack();
  await journal.click();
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
  await expect(panel(page).getByRole('link', { name: /^Cash/ })).toBeVisible();
  await expect(panel(page).getByRole('link', { name: /^Salary/ })).toBeVisible();

  await page.unroute(`${API_BASE_URL}/alerts/journal`);
  await panel(page).getByRole('button', { name: 'Try again: Journal' }).click();
  await expect(panel(page).getByRole('link', { name: /^Journal/ })).toBeVisible();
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

  const cups = panel(page).getByRole('link', { name: /^Cups and lids/ });
  await expect(cups).toContainText(
    `${dayAndMonth(newest)}: cups were not counted`,
  );
  await expect(cups).toContainText(`Open ${dayAndMonth(older)}`);
  await cups.click();
  await expectAddress(page, `/reports/daily-inventory?date=${older}`);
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

  const buy = panel(page).getByRole('link', { name: /^Buy/ });
  await expect(buy).toContainText('Napkins, Straws');
  await buy.click();
  await expectAddress(page, '/buy-list');
  await expect(
    page.getByRole('heading', { name: 'Buy list', level: 1 }),
  ).toBeVisible();
  await expect(page.getByRole('region', { name: /^Buy/ })).toContainText(
    'Napkins',
  );
});

test('on a phone the words wrap and each row is easy to tap', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInAsAdmin(page);
  await answerPayday(page, { date: '2026-12-31', daysAway: 3 });
  await answerCups(page, [
    {
      businessDate: world.days[0],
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
  await answerStock(page, [
    'Chocolate powder',
    'Condensed milk',
    'Evaporated milk',
    'Napkins',
    'Oat milk',
    'Straws',
  ]);
  await page.reload();

  const rows = panel(page).getByRole('link');
  await expect(rows).toHaveCount(6);
  for (const row of await rows.all()) {
    expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  const words = await rows.first().getByText('7 days to').boundingBox();
  const action = await rows.first().getByText('Open report').boundingBox();
  expect(action!.y).toBeGreaterThanOrEqual(words!.y + words!.height);
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBe(0);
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
