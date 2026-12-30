import { expect, test, type Locator, type Page } from '@playwright/test';
import { contrast } from './fixtures/contrast';
import { choosePosScreen, openPosMenu } from './fixtures/pos-menu';
import { shopToday } from './fixtures/reporting-seed';
import { lookFirst } from './fixtures/tap-guard';
import { THEMES, showTheme } from './fixtures/theme';
import {
  openOrderDay,
  readOrders,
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

async function signIn(page: Page): Promise<void> {
  await page.goto('/staff/sign-in');
  await page.getByRole('button', { name: 'Use Username and Password' }).click();
  const username = page.locator('#staff-username');
  await username.click();
  await username.fill(STAFF_USERNAME);
  await page.locator('#staff-password').fill(STAFF_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Take order', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: shop.categoryName }).tap();
}

test.beforeEach(async ({ page }) => {
  resetOrderWorld();
  openOrderDay({ businessDate: shopToday(), openedByStaffMemberId: openerId });
  await signIn(page);
});

const order = (page: Page) => page.getByRole('complementary');

function product(page: Page, index: number): Locator {
  return page.locator('.take-order-product-scroll').getByRole('article').filter({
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

function line(page: Page, index: number): Locator {
  return order(page)
    .getByRole('article')
    .filter({ hasText: shop.productNames[index]! });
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

test('TakeOrder_AtIpadSize_ShowsSixProductsAndFourLines', async ({ page }) => {
  for (let index = 0; index < 5; index += 1) {
    await add(page, index, '12oz');
    await expect(order(page).getByRole('article')).toHaveCount(index + 1);
  }
  await expect(order(page)).toContainText('₱495.00');
  expect(
    await countWhole(page.locator('.current-order-lines'), 'article'),
  ).toBeGreaterThanOrEqual(4);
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

test('OrderLine_WhenAddedOrChanged_ScrollsIntoView', async ({ page }) => {
  // The server may put a new line anywhere in the list, so try several.
  for (let index = 0; index < 8; index += 1) {
    await add(page, index, '12oz');
    await expect(order(page).getByRole('article')).toHaveCount(index + 1);
    await expect(line(page, index)).toBeInViewport({ ratio: 0.99 });
  }
  const lines = page.locator('.current-order-lines');
  for (const end of [0, 10_000]) {
    await lines.evaluate((element, top) => (element.scrollTop = top), end);
    const hidden = order(page).getByRole('article').nth(end === 0 ? 7 : 0);
    // Tapping the product again changes a line that is out of sight.
    const name = await hidden.getByRole('heading').textContent();
    const index = shop.productNames.indexOf(name!);
    await add(page, index, '12oz');
    await expect(line(page, index).getByLabel('Quantity 2')).toBeVisible();
    await expect(line(page, index)).toBeInViewport({ ratio: 0.99 });
  }
});

test('OrderLine_WithLongNote_ShowsWholeNote', async ({ page }) => {
  const note = 'No straw, extra ice, separate cup. '.repeat(8).slice(0, 254) + '!';
  await add(page, 0, '12oz');
  await line(page, 0).getByRole('button', { name: /^Edit/ }).tap();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('checkbox', { name: 'Less ice' }).check();
  await dialog.getByLabel('Preparation note (optional)').fill(note);
  await dialog.getByRole('radio', { name: 'Senior' }).check();
  await dialog.getByRole('button', { name: 'Save line' }).tap();
  await expect(dialog).toBeHidden();

  await expect(line(page, 0)).toContainText('Less ice · Senior −₱19.80');
  const shown = line(page, 0).getByText(`Note: ${note}`);
  await expect(shown).toBeVisible();
  // Nothing between the note and the list cuts it off.
  expect(
    await shown.evaluate((element) => {
      const cut = (node: Element) =>
        node.scrollHeight > node.clientHeight + 1 ||
        node.scrollWidth > node.clientWidth + 1;
      let node: Element | null = element;
      while (node && !node.classList.contains('current-order-lines')) {
        if (cut(node)) return node.className || node.tagName;
        node = node.parentElement;
      }
      return null;
    }),
  ).toBeNull();
});

/** J1: a five-item order, changed, parked, resumed and charged. */
test('TakeOrder_WithFiveItems_ChargesTheRightAmount', async ({ page }) => {
  for (const index of [0, 1, 2, 3, 4]) {
    await add(page, index, '16oz');
    await expect(order(page).getByRole('article')).toHaveCount(index + 1);
  }
  // Leaving the name field saves it, and the tap that leaves it still counts.
  await order(page).getByRole('textbox', { name: /Customer name/ }).fill('Mina');
  await line(page, 1).getByRole('button', { name: /^Increase/ }).tap();
  await expect(line(page, 1)).toContainText('₱129.00 each');

  await line(page, 1).getByRole('button', { name: /^Edit/ }).tap();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('checkbox', { name: 'Less sweet' }).check();
  await dialog.getByLabel('Preparation note (optional)').fill('Extra hot');
  await dialog.getByRole('radio', { name: 'Senior' }).check();
  await dialog.getByRole('button', { name: 'Increase free upsize count' }).tap();
  await dialog.getByRole('button', { name: 'Save line' }).tap();
  await expect(dialog).toBeHidden();

  // 2 × ₱129.00 = ₱258.00, less ₱30.00, less 20% of ₱228.00 = ₱182.40.
  await expect(line(page, 1)).toContainText('₱182.40');
  await expect(order(page)).toContainText('Amount due₱698.40');

  await order(page).getByRole('button', { name: 'Park', exact: true }).tap();
  await expect(order(page)).toContainText('Order is empty');
  await page.getByRole('button', { name: 'Parked (1)' }).tap();
  await expect(page.getByRole('dialog')).toContainText('Mina');
  await page.getByRole('button', { name: /^Resume/ }).tap();
  await expect(line(page, 1)).toContainText('Note: Extra hot');

  await lookFirst(page);
  await order(page).getByRole('button', { name: 'Charge ₱698.40' }).tap();
  await page.getByLabel('Cash received (optional)').fill('1000');
  await expect(page.getByRole('dialog')).toContainText('Change due₱301.60');
  await lookFirst(page);
  await page.getByRole('button', { name: 'Complete cash payment' }).tap();
  await expect(
    page.getByRole('dialog', { name: 'Order #1 completed' }),
  ).toBeVisible();

  const [stored] = readOrders();
  expect(stored.status).toBe('COMPLETED');
  expect(stored.customerName).toBe('Mina');
  expect(stored.subtotalCents).toBe(77_400);
  expect(stored.freeUpsizeCents).toBe(3_000);
  expect(stored.discountCents).toBe(4_560);
  expect(stored.totalCents).toBe(69_840);
  expect(stored.payments).toEqual([{ method: 'CASH', amountCents: 69_840 }]);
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
  await lookFirst(page);
  await page.route('**/orders', (route) => route.abort());
  await add(page, 0, '12oz');
  const failed = page.locator('.take-order-error');
  await expect(failed).toBeVisible();
  await expectApart(failed, header);
  await expectApart(failed, charge);
});

test('PaymentReplyLost_ThenCompleteAgain_ChargesOnce', async ({ page }) => {
  await add(page, 0, '12oz');
  await order(page).getByRole('button', { name: /^Charge ₱[1-9]/ }).tap();
  await page.getByLabel('Cash received (optional)').fill('1000');
  // The server stores the payment, but the tablet never hears of it.
  await page.route(
    '**/complete',
    async (route) => {
      await route.fetch();
      await route.abort();
    },
    { times: 1 },
  );
  await lookFirst(page);
  await page.getByRole('button', { name: 'Complete cash payment' }).tap();
  await expect(page.getByRole('alert')).toContainText('It will not charge twice.');
  expect(readOrders()[0].status).toBe('COMPLETED');

  await page.getByRole('button', { name: 'Complete cash payment' }).tap();
  await expect(page.getByRole('dialog', { name: 'Order #1 completed' })).toBeVisible();
  expect(readOrders()[0].payments).toHaveLength(1);
});

test('PaymentReplyLost_ThenCancel_ShowsTheOrderAsCompleted', async ({ page }) => {
  await add(page, 0, '12oz');
  await order(page).getByRole('button', { name: /^Charge ₱[1-9]/ }).tap();
  await page.route(
    '**/complete',
    async (route) => {
      await route.fetch();
      await route.abort();
    },
    { times: 1 },
  );
  await lookFirst(page);
  await page.getByRole('button', { name: 'Complete cash payment' }).tap();
  await expect(page.getByRole('alert')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).tap();
  await expect(page.getByRole('dialog', { name: 'Order #1 completed' })).toBeVisible();
});

test('PaymentReplyLost_WithSplit_ShowsTheWholeWarning', async ({ page }) => {
  await add(page, 0, '12oz');
  await order(page).getByRole('button', { name: /^Charge ₱[1-9]/ }).tap();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('tab', { name: 'Split' }).tap();
  await dialog.getByLabel('Cash portion').fill('49');
  await expect(dialog.getByLabel('Online portion')).toHaveValue('50.00');
  await page.route(
    '**/complete',
    async (route) => {
      await route.fetch();
      await route.abort();
    },
    { times: 1 },
  );
  // Split is the tallest window, and this is its last field.
  await dialog.getByLabel('Tip amount').scrollIntoViewIfNeeded();
  await lookFirst(page);
  await dialog.getByRole('button', { name: 'Complete split payment' }).tap();
  const warning = dialog.getByRole('alert');
  await expect(warning).toContainText('It will not charge twice.');
  await expect(warning).toBeInViewport({ ratio: 1 });
  await expectApart(warning, dialog.locator('.ui-dialog-actions'));

  await dialog.getByRole('button', { name: 'Complete split payment' }).tap();
  await expect(page.getByRole('dialog', { name: 'Order #1 completed' })).toBeVisible();
  expect(readOrders()[0].payments).toEqual([
    { method: 'CASH', amountCents: 4_900 },
    { method: 'ONLINE', amountCents: 5_000 },
  ]);
});

/**
 * Loses the next payment and every read of an order, until the returned
 * function is called. Both stops start before the payment: Playwright turns its
 * request handling off in the background after the last one-time stop, and a
 * stop that is added at that moment is lost.
 */
async function loseThePayment(page: Page): Promise<() => Promise<void>> {
  const orderRead = /\/orders\/[0-9a-f-]{36}$/;
  await page.route(orderRead, (route) => route.abort());
  await page.route('**/complete', (route) => route.abort(), { times: 1 });
  return () => page.unroute(orderRead);
}

test('MaybePaid_AfterAnotherScreen_StaysUntilSignOut', async ({ page }) => {
  await add(page, 0, '12oz');
  await order(page).getByRole('button', { name: /^Charge ₱[1-9]/ }).tap();
  const allowReads = await loseThePayment(page);
  await lookFirst(page);
  await page.getByRole('button', { name: 'Complete cash payment' }).tap();
  await expect(page.getByRole('alert')).toContainText('It will not charge twice.');
  await page.getByRole('button', { name: 'Cancel' }).tap();
  const warning = page.getByText(
    /^Order #1 of \w{3} \d{1,2} \w{3} may already be paid/,
  );
  await expect(warning).toBeVisible();
  await allowReads();

  await choosePosScreen(page, 'Order History');
  await expect(page).toHaveURL(/\/pos\/orders/);
  await choosePosScreen(page, 'Take Order');
  await expect(warning).toBeVisible();

  const menu = await openPosMenu(page);
  await menu.getByRole('button', { name: 'Sign out' }).tap();
  page.once('dialog', (question) => {
    expect(question.message()).toContain('A payment may already be saved.');
    void question.accept();
  });
  await page
    .getByRole('dialog', { name: 'Sign out of this session?' })
    .getByRole('button', { name: 'Sign out' })
    .tap();
  await expect(page).toHaveURL(/\/staff\/sign-in/);
  await signIn(page);
  await expect(product(page, 0)).toBeVisible();
  await expect(warning).toHaveCount(0);
});

for (const [name, viewport] of [
  ['Sideways', { width: 1180, height: 734 }],
  ['Upright', { width: 820, height: 1100 }],
] as const) {
  test(`MaybePaid_${name}_CoversNoProduct`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const warnings = page.locator('.take-order-error').filter({ hasText: 'may already be paid' });
    const lastSize = page.locator('.take-order-product').last().getByRole('button').last();

    for (const count of [1, 2]) {
      await add(page, 0, '12oz');
      await order(page).getByRole('button', { name: /^Charge ₱[1-9]/ }).tap();
      const allowReads = await loseThePayment(page);
      await lookFirst(page);
      await page.getByRole('button', { name: 'Complete cash payment' }).tap();
      await expect(page.getByRole('dialog').getByRole('alert')).toContainText('It will not charge twice.');
      await page.getByRole('button', { name: 'Cancel' }).tap();
      await expect(warnings).toHaveCount(count);
      await allowReads();

      const amount = order(page).locator('.is-due');
      const before = await amount.textContent();
      for (const warning of await warnings.all()) {
        await expect(warning).toBeInViewport({ ratio: 1 });
        await warning.locator('p').tap();
      }
      await lastSize.scrollIntoViewIfNeeded();
      await expect(lastSize).toBeInViewport({ ratio: 1 });
      for (const warning of await warnings.all()) await expectApart(warning, lastSize);
      // Long enough for a drink to be added.
      await page.waitForTimeout(500);
      expect(await amount.textContent()).toBe(before);
      expect(readOrders()).toHaveLength(count);

      await order(page).getByRole('button', { name: 'Park', exact: true }).tap();
      await expect(page.getByRole('heading', { name: 'New order' })).toBeVisible();
      await expect(warnings).toHaveCount(count);
      await page.getByRole('button', { name: shop.categoryName }).tap();
    }
  });
}

test('ChangeOwedBox_InEveryState_HasAClearEdge', async ({ page }) => {
  await add(page, 0, '12oz');
  await order(page).getByRole('button', { name: /^Charge ₱[1-9]/ }).tap();
  await page.getByLabel('Cash received (optional)').fill('200');
  const box = page.getByRole('checkbox', { name: /Record change still owed/ });
  for (const theme of THEMES) {
    await showTheme(page, theme);
    await expect.poll(() => contrast(box, 'edge')).toBeGreaterThanOrEqual(3);
  }
  await page.getByText('Record change still owed').tap();
  await expect(box).toBeChecked();
  for (const theme of THEMES) {
    await showTheme(page, theme);
    await expect.poll(() => contrast(box, 'edge')).toBeGreaterThanOrEqual(3);
  }
});

test('Placeholders_CanBeRead', async ({ page }) => {
  const name = page.getByLabel('Customer name (optional)');
  for (const theme of THEMES) {
    await showTheme(page, theme);
    await expect
      .poll(() => contrast(name, '::placeholder'))
      .toBeGreaterThanOrEqual(4.5);
  }
});
