import { expect, test, type Locator, type Page } from '@playwright/test';
import { shopToday } from './fixtures/reporting-seed';
import { lookFirst } from './fixtures/tap-guard';
import {
  closeOrderDay,
  openOrderDay,
  readOrders,
  resetOrderWorld,
  seedOrderStaff,
  seedShopCategory,
} from './fixtures/take-order';

/**
 * A second tap that comes at once was meant for what was there before. Every
 * tap here is by place, because that is how one lands on the wrong button.
 */
const STAFF_USERNAME = process.env.E2E_STAFF_USERNAME ?? 'staff';
const STAFF_PASSWORD = process.env.E2E_STAFF_PASSWORD ?? 'replace-before-seeding';
const RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 10_000)}`;
const QUICK_MS = 250;

let shop: ReturnType<typeof seedShopCategory>;
let openerId: string;
let day: ReturnType<typeof openOrderDay>;

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

test.beforeAll(() => {
  shop = seedShopCategory(RUN);
  openerId = seedOrderStaff(`QA Tap Opener ${RUN}`).id;
});

test.beforeEach(async ({ page }) => {
  resetOrderWorld();
  day = openOrderDay({ businessDate: shopToday(), openedByStaffMemberId: openerId });
  await page.goto('/staff/sign-in');
  await page.getByRole('button', { name: 'Use Username and Password' }).click();
  const username = page.locator('#staff-username');
  await username.click();
  await username.fill(STAFF_USERNAME);
  await page.locator('#staff-password').fill(STAFF_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Take order');
});

const order = (page: Page) => page.getByRole('complementary');
const charge = (page: Page) => order(page).getByRole('button', { name: /^Charge/ });
const payment = (page: Page) => page.getByRole('dialog', { name: /^Amount due/ });
const complete = (page: Page) => payment(page).getByRole('button', { name: 'Complete cash payment' });
const size = (page: Page, index: number) =>
  page
    .getByRole('group', { name: `Sizes for ${shop.productNames[index]!}`, exact: true })
    .getByRole('button', { name: /^12oz/ });

type Point = { x: number; y: number };
const tapAt = (page: Page, { x, y }: Point) => page.touchscreen.tap(x, y);

async function middleOf(target: Locator): Promise<Point> {
  const box = (await target.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** The middle of the part of the screen that both take. */
async function sharedPlace(one: Locator, openOther: () => Promise<Locator>): Promise<Point> {
  const a = (await one.boundingBox())!;
  const b = (await (await openOther()).boundingBox())!;
  const [left, right] = [Math.max(a.x, b.x), Math.min(a.x + a.width, b.x + b.width)];
  const [top, bottom] = [Math.max(a.y, b.y), Math.min(a.y + a.height, b.y + b.height)];
  expect(right - left, 'they share no place').toBeGreaterThan(4);
  expect(bottom - top, 'they share no place').toBeGreaterThan(4);
  return { x: (left + right) / 2, y: (top + bottom) / 2 };
}

function countRequests(page: Page, path: RegExp): () => number {
  let count = 0;
  page.on('request', (request) => {
    if (request.method() === 'POST' && path.test(request.url())) count += 1;
  });
  return () => count;
}

for (const [what, viewport] of [
  ['a small phone', { width: 360, height: 640 }],
  ['a phone', { width: 390, height: 640 }],
  ['a tablet with a zoomed page', { width: 787, height: 489 }],
] as const) {
  test(`DoubleTap_OnChargeOn${what.replace(/ (.)/g, (_, first: string) => first.toUpperCase()).replace(/^a/, 'A')}_PaysNothing @browsers`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await size(page, 0).tap();
    await expect(charge(page)).toHaveText('Charge ₱99.00');
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const place = await sharedPlace(charge(page), async () => {
      await charge(page).tap();
      return complete(page);
    });
    await payment(page).getByRole('button', { name: 'Cancel' }).tap();
    await expect(payment(page)).toHaveCount(0);
    const payments = countRequests(page, /\/complete$/);

    await tapAt(page, place);
    await page.waitForTimeout(QUICK_MS);
    await tapAt(page, place);
    // Longer than the guard: the lost tap is not kept for later.
    await page.waitForTimeout(1_000);
    expect(payments()).toBe(0);
    await expect(complete(page)).toBeEnabled();

    await tapAt(page, place);
    await expect(page.getByRole('dialog', { name: 'Order #1 completed' })).toBeVisible();
    expect(payments()).toBe(1);
    expect(readOrders()[0].payments).toHaveLength(1);
  });
}

for (const gap of [200, 400]) {
  test(`TripleTap_OnViewOrderWith${gap}MsBetween_PaysNothing @browsers`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await size(page, 0).tap();
    const place = await middleOf(page.getByRole('button', { name: 'View order' }));
    const payments = countRequests(page, /\/complete$/);
    for (let tap = 0; tap < 3; tap += 1) {
      await tapAt(page, place);
      await page.waitForTimeout(gap);
    }
    await page.waitForTimeout(1_000);
    expect(payments()).toBe(0);
    expect(readOrders()[0].status).not.toBe('COMPLETED');
  });
}

for (const [taps, gap] of [
  [3, 400],
  [4, 250],
  [5, 200],
] as const) {
  test(`${taps}Taps_OnCharge${gap}MsApart_PayNothing_AndOneAfterAPausePaysOnce @browsers`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await size(page, 0).tap();
    await expect(charge(page)).toHaveText('Charge ₱99.00');
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const place = await sharedPlace(charge(page), async () => {
      await charge(page).tap();
      return complete(page);
    });
    await payment(page).getByRole('button', { name: 'Cancel' }).tap();
    await expect(payment(page)).toHaveCount(0);
    const payments = countRequests(page, /\/complete$/);

    // From start to start: a slow machine must not turn a run into pauses.
    const from = Date.now();
    for (let tap = 0; tap < taps; tap += 1) {
      await page.waitForTimeout(Math.max(0, from + tap * gap - Date.now()));
      await tapAt(page, place);
    }
    await page.waitForTimeout(1_000);
    expect(payments()).toBe(0);
    await expect(complete(page)).toBeEnabled();

    await tapAt(page, place);
    await expect(page.getByRole('dialog', { name: 'Order #1 completed' })).toBeVisible();
    expect(payments()).toBe(1);
    expect(readOrders()[0].payments).toHaveLength(1);
  });
}

test('HeldEnter_OnCharge_PaysNothing @browsers', async ({ page }) => {
  await size(page, 0).tap();
  await expect(charge(page)).toHaveText('Charge ₱99.00');
  const payments = countRequests(page, /\/complete$/);
  await charge(page).focus();
  await page.keyboard.down('Enter');
  await expect(payment(page)).toBeVisible();
  await complete(page).focus();
  for (let repeat = 0; repeat < 20; repeat += 1) {
    await page.keyboard.down('Enter');
    await page.waitForTimeout(50);
  }
  expect(payments()).toBe(0);
  await page.keyboard.up('Enter');
  await lookFirst(page);

  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Order #1 completed' })).toBeVisible();
  expect(payments()).toBe(1);
});

test('SecondTap_OnAnErrorThatJustCame_DoesNotCloseIt @browsers', async ({ page }) => {
  closeOrderDay(day.id);
  await size(page, 0).tap();
  const box = page.locator('.take-order-messages .take-order-error');
  const dismiss = box.getByRole('button', { name: 'Dismiss' });
  await expect(dismiss).toBeVisible();
  const place = await middleOf(dismiss);
  await tapAt(page, place);
  await page.waitForTimeout(1_000);
  await expect(box).toBeVisible();
  await tapAt(page, place);
  await expect(box).toHaveCount(0);
});

test('SecondTap_OnTryAgainThatJustCame_SendsNothing @browsers', async ({ page }) => {
  await size(page, 0).tap();
  await expect(charge(page)).toHaveText('Charge ₱99.00');
  // The change, and the read that would tell what is stored.
  const thisOrder = /\/orders\/[0-9a-f-]{36}(\/lines)?$/;
  await page.route(thisOrder, (route) => route.abort());
  await size(page, 1).tap();
  const retry = page.locator('.take-order-messages').getByRole('button', { name: 'Try again' });
  // The app tries by itself first.
  await expect(retry).toBeVisible({ timeout: 20_000 });
  const retries = countRequests(page, /\/lines$/);
  const place = await middleOf(retry);
  await tapAt(page, place);
  await page.waitForTimeout(1_000);
  expect(retries()).toBe(0);

  await page.unroute(thisOrder);
  await tapAt(page, place);
  await expect(charge(page)).toHaveText('Charge ₱198.00');
  expect(retries()).toBe(1);
});

test('SecondTap_OnDone_AddsNothing @browsers', async ({ page }) => {
  await page.getByRole('button', { name: 'Edit sold out' }).tap();
  const done = page.getByRole('button', { name: 'Done' });
  const target = size(page, 8);
  await target.evaluate((button) => {
    const over = document.querySelector('.take-order-edit-bar button')!.getBoundingClientRect();
    const box = button.getBoundingClientRect();
    window.scrollBy(0, box.y + box.height / 2 - (over.y + over.height / 2));
  });
  // The size of the product on the right lies under Done.
  const place = await middleOf(done);
  const saves = countRequests(page, /\/orders$/);
  await tapAt(page, place);
  await page.waitForTimeout(150);
  await tapAt(page, place);
  await lookFirst(page);
  expect(saves()).toBe(0);
  await tapAt(page, place);
  await expect(charge(page)).toHaveText(/^Charge ₱[1-9]/);
  expect(saves()).toBe(1);
});
