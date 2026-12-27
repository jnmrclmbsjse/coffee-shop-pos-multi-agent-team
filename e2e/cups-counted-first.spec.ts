import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import {
  openPackagingDay,
  resetPackagingWorld,
  seedPackagingCatalog,
  seedPackagingStaff,
  type PackagingCatalog,
  type SeededItem,
} from './fixtures/packaging-servings';

/**
 * Cups and lids are counted first (ADR 0035). The unit and API tests cover the
 * rules. This suite covers what only the whole app can show: the expected
 * number is in no network answer of the count screen before both answers, and a
 * gap with its reason and first value reaches the owner.
 */

const STAFF_USERNAME = process.env.E2E_STAFF_USERNAME ?? 'staff';
const STAFF_PASSWORD = process.env.E2E_STAFF_PASSWORD ?? 'replace-before-seeding';
const ADMIN_USERNAME = process.env.E2E_ADMIN_USERNAME ?? 'admin';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? 'replace-before-seeding';

const TAG = `cups-${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const DAY = '2027-07-01';

let catalog: PackagingCatalog;
let staff: SeededItem;

test.describe.configure({ mode: 'serial' });

test.beforeAll(() => {
  staff = seedPackagingStaff(`Maya ${TAG}`);
  catalog = seedPackagingCatalog(TAG);
});

test.beforeEach(() => {
  resetPackagingWorld();
  openPackagingDay({ businessDate: DAY, openedByStaffMemberId: staff.id });
});

test.afterAll(() => {
  resetPackagingWorld();
  openPackagingDay({ businessDate: DAY, openedByStaffMemberId: staff.id });
});

function apiOrigin(baseURL: string | undefined): string {
  if (process.env.E2E_API_URL) return process.env.E2E_API_URL;
  const hostname = baseURL ? new URL(baseURL).hostname : '127.0.0.1';
  return `http://${hostname}:3000`;
}

async function signInAsStaff(page: Page) {
  await page.goto('/staff/sign-in');
  await page.getByRole('button', { name: 'Use Username and Password' }).click();
  await expect(page.locator('#staff-username')).toBeFocused();
  await page.locator('#staff-username').fill(STAFF_USERNAME);
  await page.locator('#staff-password').fill(STAFF_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/pos(\/order)?$/);
}

async function post(page: Page, url: string, data: unknown) {
  const response = await page.request.post(url, { data });
  expect(response.ok(), `${url}: ${await response.text()}`).toBe(true);
  return (await response.json()) as Record<string, unknown>;
}

/** 130 cups and lids in the morning, then one order: 128 are expected. */
async function countInTheMorningAndSell(page: Page, api: string) {
  await post(page, `${api}/inventory/counts`, {
    clientGeneratedId: randomUUID(),
    phase: 'open',
    submittedByStaffMemberId: staff.id,
    lines: [catalog.items.cup!, catalog.items.lid!].map(({ id }) => ({
      inventoryItemId: id,
      quantity: 30,
      storageQuarters: 400,
    })),
  });
  // Two drinks in one: this order takes two cups and two lids.
  const variant = Object.values(catalog.products).find(({ name }) =>
    name.startsWith('QA Buy One Take One'),
  )!.variants.regular!;
  const orderId = randomUUID();
  const order = await post(page, `${api}/orders`, {
    clientGeneratedId: orderId,
    deviceId: `cups-${randomUUID()}`,
    productVariantId: variant.id,
    quantity: 1,
    serviceType: 'TAKE_OUT',
  });
  await post(page, `${api}/orders/${orderId}/complete`, {
    payments: [{ method: 'CASH', amountCents: order.totalCents }],
  });
}

test('the expected number comes only after both answers, and the gap reaches the owner', async ({
  page,
  browser,
  baseURL,
}) => {
  const api = apiOrigin(baseURL);
  await signInAsStaff(page);
  await countInTheMorningAndSell(page, api);

  const answers: { url: string; body: string }[] = [];
  page.on('response', async (response) => {
    if (response.url().startsWith(api)) {
      answers.push({
        url: response.url(),
        body: await response.text().catch(() => ''),
      });
    }
  });
  const asked = () =>
    answers.filter(({ url }) => url.endsWith('/expected-amounts'));

  await page.goto('/pos/closing');
  const cup = catalog.items.cup!;
  const row = page.locator('.staff-count-row', { hasText: cup.name });
  await page.getByLabel(`Quantity for ${cup.name}`).fill('27');
  await page.getByRole('button', { name: '2. Storage', exact: true }).click();
  await page.waitForLoadState('networkidle');
  await expect(row).not.toContainText('expected');
  expect(answers.length).toBeGreaterThan(0);
  expect(asked()).toEqual([]);
  for (const { url, body } of answers) {
    expect(body, url).not.toMatch(/expected(Qty|Quantity)"\s*:\s*\d/);
  }

  await page.getByLabel(`Storage for ${cup.name}`).fill('100');
  await expect(row).not.toContainText('expected');
  await page.keyboard.press('Tab');
  await expect(row).toContainText('127 counted · 128 expected');
  await expect(row).toContainText('1 piece short');
  expect(asked()).toHaveLength(1);

  // A new count after seeing the number, with a reason for the rest.
  await page.getByRole('button', { name: '1. Counter', exact: true }).click();
  await page.getByLabel(`Quantity for ${cup.name}`).fill('26');
  await expect(row).toContainText('2 pieces short');
  await row.getByText('Cracked or damaged').click();
  await page.locator('#close-submitted-by').selectOption(staff.id);
  await page.getByRole('button', { name: 'Submit closing count' }).click();
  await page.getByRole('button', { name: 'Submit anyway' }).click();
  await expect(page.getByText('Count submitted')).toBeVisible();
  await expect(
    page.getByText('Reason: Cracked or damaged'),
  ).toBeVisible();

  const gapsUrl = `${api}/inventory/gaps?businessDate=${DAY}`;
  expect((await page.request.get(gapsUrl)).status()).toBe(403);

  const owner = await (await browser.newContext({ baseURL })).newPage();
  await owner.goto('/sign-in');
  await owner.locator('#username').fill(ADMIN_USERNAME);
  await owner.locator('#password').fill(ADMIN_PASSWORD);
  await owner.getByRole('button', { name: 'Sign in' }).click();
  await expect(owner).toHaveURL(/\/dashboard$/);
  const report = (await (await owner.request.get(gapsUrl)).json()) as {
    counts: { phase: string; rows: Record<string, unknown>[] }[];
  };
  const closing = report.counts.find(({ phase }) => phase === 'close')!;
  const rowOf = (item: SeededItem) =>
    closing.rows.find(({ inventoryItemId }) => inventoryItemId === item.id);
  expect(rowOf(cup)).toMatchObject({
    state: 'COUNTED',
    countedQty: 126,
    expectedQty: 128,
    gapQty: -2,
    reason: 'DAMAGED',
    firstQty: 127,
  });
  // Skipped, and not zero.
  expect(rowOf(catalog.items.lid!)).toMatchObject({
    state: 'NOT_COUNTED',
    countedQty: null,
    gapQty: null,
  });
  await owner.context().close();
});

test('staff can submit when the expected number cannot be loaded', async ({
  page,
  baseURL,
}) => {
  await signInAsStaff(page);
  await countInTheMorningAndSell(page, apiOrigin(baseURL));
  await page.route('**/inventory/counts/expected-amounts', (route) =>
    route.abort(),
  );
  await page.goto('/pos/closing');
  const cup = catalog.items.cup!;
  await page.getByLabel(`Quantity for ${cup.name}`).fill('27');
  await page.getByRole('button', { name: '2. Storage', exact: true }).click();
  await page.getByLabel(`Storage for ${cup.name}`).fill('100');
  await page.keyboard.press('Tab');
  await expect(
    page.getByText('The expected number could not be loaded.'),
  ).toBeVisible();
  await page.locator('#close-submitted-by').selectOption(staff.id);
  await page.getByRole('button', { name: 'Submit closing count' }).click();
  await page.getByRole('button', { name: 'Submit anyway' }).click();
  await expect(page.getByText('Count submitted')).toBeVisible();
  // The saved count has the number, and still no reason.
  await expect(page.getByText('No reason given')).toBeVisible();
});
