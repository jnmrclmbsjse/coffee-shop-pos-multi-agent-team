import { expect, test, type Locator, type Page } from '@playwright/test';
import { shopToday } from './fixtures/reporting-seed';
import {
  openOrderDay,
  resetOrderWorld,
  seedOrderStaff,
  seedShopCategory,
} from './fixtures/take-order';

/**
 * Take Order on the shop's iPad Air, held sideways: 1180 × 734 is what Safari
 * leaves for the page. Everything here is measured, because the fault this
 * guards against was a screen that worked and could not be read.
 */
test.use({ viewport: { width: 1180, height: 734 }, hasTouch: true });

const STAFF_USERNAME = process.env.E2E_STAFF_USERNAME ?? 'staff';
const STAFF_PASSWORD = process.env.E2E_STAFF_PASSWORD ?? 'replace-before-seeding';
const RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 10_000)}`;

let shop: ReturnType<typeof seedShopCategory>;
let openerId: string;

test.beforeAll(() => {
  shop = seedShopCategory(RUN);
  openerId = seedOrderStaff(`QA iPad Opener ${RUN}`).id;
});

test.beforeEach(async ({ page }) => {
  resetOrderWorld();
  openOrderDay({ businessDate: shopToday(), openedByStaffMemberId: openerId });
  await page.goto('/staff/sign-in');
  await page.getByRole('button', { name: 'Use Username and Password' }).click();
  const username = page.locator('#staff-username');
  await username.click();
  await username.fill(STAFF_USERNAME);
  await page.locator('#staff-password').fill(STAFF_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Take order' })).toBeVisible();
  await page.getByRole('button', { name: shop.categoryName }).tap();
});

const order = (page: Page) => page.getByRole('complementary');

function product(page: Page, index: number): Locator {
  return page.getByRole('article').filter({
    has: page.getByRole('heading', {
      name: shop.productNames[index]!,
      exact: true,
    }),
  });
}

async function add(page: Page, index: number, size: string): Promise<void> {
  await product(page, index)
    .getByRole('button', { name: new RegExp(`^${size}`) })
    .tap();
}

/** How many items sit wholly inside their scrolling list. */
async function countWhole(list: Locator, item: string): Promise<number> {
  return list.evaluate((element, selector) => {
    const frame = element.getBoundingClientRect();
    const bottom = Math.min(frame.bottom, window.innerHeight);
    return [...element.querySelectorAll(selector)].filter((child) => {
      const box = child.getBoundingClientRect();
      return box.top >= frame.top - 1 && box.bottom <= bottom + 1;
    }).length;
  }, item);
}

async function expectApart(one: Locator, other: Locator): Promise<void> {
  const [a, b] = [(await one.boundingBox())!, (await other.boundingBox())!];
  const overlaps =
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.height &&
    b.y < a.y + a.height;
  expect(overlaps, `${JSON.stringify(a)} covers ${JSON.stringify(b)}`).toBe(false);
}

test('TakeOrder_AtIpadSize_ShowsSixProducts', async ({ page }) => {
  await expect(product(page, 0)).toBeInViewport({ ratio: 1 });
  expect(
    await countWhole(page.locator('.take-order-product-scroll'), 'article'),
  ).toBeGreaterThanOrEqual(6);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(0);
});

test('Message_WhenShown_LeavesChargeAndHeaderClear', async ({ page }) => {
  const header = page.locator('header.staff-workspace-header');
  const charge = order(page).getByRole('button', { name: /^Charge/ });

  await page.getByRole('button', { name: 'Edit sold out' }).tap();
  await product(page, 1).getByRole('switch').tap();
  const saved = page.getByText('marked sold out');
  await expect(saved).toBeVisible();
  await expectApart(saved, header);
  await expectApart(saved, charge);
  // It clears by itself, and taps reach the products behind it meanwhile.
  await expect(saved).toBeHidden({ timeout: 5_000 });

  await product(page, 1).getByRole('switch').tap();
  await page.getByRole('button', { name: 'Done' }).tap();
  await page.route('**/orders', (route) => route.abort());
  await add(page, 0, '12oz');
  const failed = page.locator('.take-order-error');
  await expect(failed).toBeVisible();
  await expectApart(failed, header);
  await expectApart(failed, charge);
});
