import {
  expect,
  test,
  type Browser,
  type Locator,
  type Page,
} from '@playwright/test';
import {
  openBusinessDayDirect,
  readCashMovements,
  readDayClosings,
  readTradingDays,
  resetBusinessDayWorld,
} from './fixtures/business-day';
import { clearReopenedDays } from './fixtures/reopened-days';
import { isoShift, shopToday } from './fixtures/reporting-seed';
import {
  readOrders,
  seedOrderStaff,
  seedShopCategory,
} from './fixtures/take-order';

/**
 * Closing a day, reopening it and voiding an order, on the shop's iPad Air held
 * both ways. The rules of each refusal are in the unit tests: these follow the
 * whole path to the database, and check that every step fits the screen.
 */
const RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 10_000)}`;
const YESTERDAY = isoShift(shopToday(), -1);
const API = process.env.E2E_API_URL ?? 'http://localhost:3000';

let shop: ReturnType<typeof seedShopCategory>;
let openerId: string;

function startYesterday(): void {
  clearReopenedDays();
  resetBusinessDayWorld();
  openBusinessDayDirect({
    businessDate: YESTERDAY,
    dayType: 'NORMAL',
    openingFloatCents: 100_000,
    openedByStaffMemberId: openerId,
  });
}

test.beforeAll(() => {
  shop = seedShopCategory(RUN);
  openerId = seedOrderStaff(`QA Rules Opener ${RUN}`).id;
});

test.beforeEach(() => startYesterday());

test.afterAll(() => startYesterday());

async function signInAsStaff(page: Page): Promise<void> {
  await page.goto('/staff/sign-in');
  await page.getByRole('button', { name: 'Use Username and Password' }).click();
  const username = page.locator('#staff-username');
  await expect(username).toBeFocused();
  await username.fill(process.env.E2E_STAFF_USERNAME ?? 'staff');
  await page
    .locator('#staff-password')
    .fill(process.env.E2E_STAFF_PASSWORD ?? 'replace-before-seeding');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/pos(\/order)?$/);
}

async function signInAsAdmin(page: Page): Promise<void> {
  await page.goto('/sign-in');
  await page.locator('#username').fill(process.env.E2E_ADMIN_USERNAME ?? 'admin');
  await page
    .locator('#password')
    .fill(process.env.E2E_ADMIN_PASSWORD ?? 'replace-before-seeding');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

/** The first size of the first product, ₱99.00. */
async function startOrder(page: Page): Promise<void> {
  await page.goto('/pos/order');
  await page.getByRole('button', { name: shop.categoryName }).tap();
  await page
    .locator('.take-order-product-scroll')
    .getByRole('article')
    .filter({ has: page.getByRole('heading', { name: shop.productNames[0]!, exact: true }) })
    .getByRole('button', { name: /₱/ })
    .first()
    .tap();
  await expect(page.getByRole('heading', { name: 'Order #1' })).toBeVisible();
}

const closeButton = (page: Page) =>
  page.locator('.staff-close-day-form').getByRole('button', { name: 'Close day' });

async function countAndClose(page: Page, amount: string): Promise<void> {
  await page.locator('#actualCash').fill(amount);
  await page.locator('#closedBy').selectOption(openerId);
  await closeButton(page).tap();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText(
    'After you close, staff cannot change this day. Only an admin can reopen it.',
  );
  await expectOnScreen(page, dialog);
  await dialog.getByRole('button', { name: /^Close day/ }).tap();
}

async function expectOnScreen(page: Page, item: Locator): Promise<void> {
  const box = (await item.boundingBox())!;
  const { width, height } = page.viewportSize()!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(width);
  expect(box.y + box.height).toBeLessThanOrEqual(height);
}

async function expectNoSideScroll(page: Page): Promise<void> {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(0);
}

async function expectTouchable(buttons: Locator): Promise<void> {
  for (const button of await buttons.all()) {
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
}

/** `Mon 28 Dec` */
function dayName(isoDate: string): string {
  const part = (options: Intl.DateTimeFormatOptions) =>
    new Date(`${isoDate}T00:00:00Z`).toLocaleDateString('en-AU', { ...options, timeZone: 'UTC' });
  return `${part({ weekday: 'short' })} ${part({ day: 'numeric' })} ${part({ month: 'short' })}`;
}

/** Yesterday is closed and today is open, as on an ordinary day. */
async function moveOnToToday(page: Page): Promise<void> {
  await closeOnAnotherTill(page);
  const opened = await page.request.post(`${API}/trading-day/open`, {
    data: {
      dayType: 'NORMAL',
      openingFloatCents: 50_000,
      openedByStaffMemberId: openerId,
    },
  });
  expect(opened.status()).toBe(201);
}

async function closeOnAnotherTill(page: Page): Promise<void> {
  const closed = await page.request.post(`${API}/trading-day/close`, {
    data: {
      clientGeneratedId: crypto.randomUUID(),
      actualCashCents: 50_000,
      closedByStaffMemberId: openerId,
    },
  });
  expect(closed.status()).toBe(201);
}

/** Another till closes today, and an admin opens yesterday again. */
async function goBackToYesterday(page: Page, browser: Browser): Promise<void> {
  await closeOnAnotherTill(page);
  const context = await browser.newContext();
  try {
    const admin = await context.newPage();
    await signInAsAdmin(admin);
    const yesterday = dayOn(YESTERDAY);
    const reopened = await admin.request.post(
      `${API}/trading-day/${yesterday.id}/reopen`,
      { data: { clientGeneratedId: crypto.randomUUID(), reason: 'Late expense' } },
    );
    expect(reopened.status()).toBe(201);
  } finally {
    await context.close();
  }
}

const dayOn = (date: string) =>
  readTradingDays().find(({ businessDate }) => businessDate === date)!;

async function typeCashEntry(page: Page): Promise<void> {
  await page.goto('/pos/cash');
  await page.getByRole('radio', { name: /^Add cash to drawer/ }).check();
  await page.locator('#cash-amount').fill('222');
  await page.getByLabel(/^Reason/).fill(`Coins ${RUN}`);
}

for (const [held, viewport] of [
  ['sideways', { width: 1180, height: 734 }],
  ['upright', { width: 820, height: 1106 }],
] as const) {
  test.describe(`iPad held ${held}`, () => {
    test.use({ viewport, hasTouch: true });

    test('an unpaid order blocks closing until it is paid or removed', async ({ page }) => {
      await signInAsStaff(page);
      await startOrder(page);
      await page.getByRole('button', { name: 'Park', exact: true }).tap();
      await expect(page.getByRole('heading', { name: 'New order' })).toBeVisible();

      await page.goto('/pos/close');
      const block = page.getByRole('region', { name: 'Finish these orders first' });
      await expect(block).toContainText('#1 · Walk-in');
      await expect(closeButton(page)).toBeDisabled();
      await expectTouchable(block.getByRole('button').or(block.getByRole('link')));
      await expectNoSideScroll(page);

      await block.getByRole('link', { name: 'Take payment for order #1' }).tap();
      await expect(page.getByRole('heading', { name: 'Order #1' })).toBeVisible();

      await page.goto('/pos/close');
      await block.getByRole('button', { name: 'Remove order #1' }).tap();
      const dialog = page.getByRole('dialog', { name: 'Remove order #1?' });
      await dialog.getByRole('textbox').fill('Customer left');
      await expectOnScreen(page, dialog);
      await dialog.getByRole('button', { name: 'Remove order' }).tap();
      await expect(page.getByText('Order #1 removed.')).toBeVisible();
      await expect(block).toHaveCount(0);

      await countAndClose(page, '1000');
      await expect(page.getByText('Business day closed.')).toBeVisible();
      expect(readDayClosings()).toHaveLength(1);
    });

    test('a close whose reply is lost is saved once', async ({ page }) => {
      const ids: string[] = [];
      await page.route('**/trading-day/close', async (route) => {
        ids.push(route.request().postDataJSON().clientGeneratedId);
        // The API saves the first one, but its answer never arrives.
        const response = await route.fetch();
        if (ids.length === 1) await route.abort('connectionreset');
        else await route.fulfill({ response });
      });
      await signInAsStaff(page);
      await page.goto('/pos/close');
      await countAndClose(page, '1000');

      await expect(page.getByText('Business day closed.')).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Last closed day' })).toBeVisible();
      expect(ids.length).toBeGreaterThan(1);
      expect(new Set(ids).size).toBe(1);
      expect(readDayClosings().map(({ id }) => id)).toEqual([ids[0]]);
      expect(readTradingDays().map(({ status }) => status)).toEqual(['CLOSED']);
    });

    test('a close that never arrives waits for the person, and closes once', async ({ page }) => {
      const ids: string[] = [];
      await page.route('**/trading-day/close', async (route) => {
        ids.push(route.request().postDataJSON().clientGeneratedId);
        if (ids.length === 1) await route.abort('connectionreset');
        else await route.continue();
      });
      await signInAsStaff(page);
      await page.goto('/pos/close');
      await countAndClose(page, '1000');

      const message = page.getByText(/^We could not confirm that the day was closed\./);
      await expect(message).toBeVisible();
      await expect(closeButton(page)).toBeFocused();
      await expect(message).toBeInViewport();
      expect(readDayClosings()).toHaveLength(0);

      await closeButton(page).tap();
      await page.getByRole('dialog').getByRole('button', { name: /^Close day/ }).tap();
      await expect(page.getByText('Business day closed.')).toBeVisible();
      expect(new Set(ids).size).toBe(1);
      expect(readDayClosings()).toHaveLength(1);
    });

    test('checking again after a close brings Close day into view', async ({ page }) => {
      await signInAsStaff(page);
      await page.goto('/pos/close');
      await expect(closeButton(page)).toBeEnabled();
      await page.route('**/trading-day/**', (route) => route.abort('connectionreset'));
      await countAndClose(page, '1000');
      const check = page.getByRole('button', { name: 'Check again' });
      await expect(check).toBeInViewport({ ratio: 1 });
      await page.unroute('**/trading-day/**');
      await check.tap();
      await expect(page.getByText(/^We could not confirm that the day was closed\. Check the figures/)).toBeInViewport({ ratio: 1 });
      await expect(closeButton(page)).toBeInViewport({ ratio: 1 });
      await expect(closeButton(page)).toBeFocused();
    });

    test('an admin reopens a day, every till says so, and it closes again', async ({
      page,
      browser,
    }) => {
      const reason = `The milk expense was missing ${RUN}`;
      await signInAsStaff(page);
      await page.goto('/pos/close');
      await countAndClose(page, '1000');
      await expect(page.getByText('Business day closed.')).toBeVisible();

      const context = await browser.newContext({ viewport, hasTouch: true });
      try {
        const admin = await context.newPage();
        await signInAsAdmin(admin);
        await admin.goto('/reports');
        await admin.getByRole('button', { name: /^Details for/ }).tap();
        await admin.getByRole('button', { name: /^Closing record of/ }).tap();
        await admin.getByRole('button', { name: 'Reopen this day' }).tap();
        const reopen = admin.getByRole('dialog', { name: /^Reopen / });
        await expect(reopen).toContainText('today cannot be open');
        await expect(reopen).toContainText('payslips do not change by themselves');
        await expectOnScreen(admin, reopen);
        await reopen.getByRole('textbox').fill(reason);
        await reopen.getByRole('button', { name: 'Reopen day' }).tap();
        await expect(admin.getByText(/is open again\.$/)).toBeVisible();

        // The till still shows the closed day. It looks again when it is used.
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        const notice = page.locator('.open-day-notice');
        await expect(notice).toContainText('Everything you save goes into that day, not today.');
        await expect(notice).toContainText(reason);
        await expect(page.locator('#actualCash')).toHaveValue('');

        for (const path of ['/pos/order', '/pos/cash', '/pos/orders']) {
          await page.goto(path);
          await expect(notice).toBeInViewport();
          await page.mouse.wheel(0, 2_000);
          await expect(notice).toBeInViewport();
          await expectNoSideScroll(page);
        }

        await page.goto('/pos/close');
        await countAndClose(page, '990');
        await expect(page.getByText('Business day closed.')).toBeVisible();
        expect(readDayClosings().map((closing) => closing.actualCashCents)).toEqual([
          100_000, 99_000,
        ]);

        await admin.reload();
        await expect(admin.getByText('Reopened once')).toBeVisible();
        await admin.getByRole('button', { name: /^Details for/ }).tap();
        await admin.getByRole('button', { name: /^Closing record of/ }).tap();
        const record = admin.getByRole('dialog');
        await expect(record).toContainText('Closed 2 times');
        await expect(record).toContainText(reason);
        await expect(
          record.getByRole('row').filter({ hasText: 'Counted cash' }),
        ).toContainText('Changed');
        await expectOnScreen(admin, record);
      } finally {
        await context.close();
      }
    });

    test('a typed cash entry goes into no day that was not on the screen', async ({
      page,
      browser,
    }) => {
      await signInAsStaff(page);
      await moveOnToToday(page);
      await typeCashEntry(page);
      await goBackToYesterday(page, browser);

      const record = page.getByRole('button', { name: 'Record entry' });
      await record.tap();
      const note = page.getByText(
        /^This entry is not recorded yet\. The open day is now .*\. This entry goes into that day\./,
      );
      await expect(note).toBeInViewport();
      await expect(page.locator('#cash-amount')).toHaveValue('222');
      await expect(page.getByRole('heading', { name: /^Entries of / })).toBeVisible();
      await expect(page.getByText(/may be saved|could not confirm/)).toHaveCount(0);
      await expectNoSideScroll(page);
      expect(readCashMovements()).toHaveLength(0);

      await record.tap();
      await expect(page.getByText(/^Entry recorded in /)).toBeVisible();
      expect(readCashMovements()).toMatchObject([
        { tradingDayId: dayOn(YESTERDAY).id, amountCents: 22_200 },
      ]);
    });

    test('the cash page follows the open day while an amount is typed', async ({
      page,
      browser,
    }) => {
      await signInAsStaff(page);
      await moveOnToToday(page);
      await typeCashEntry(page);
      await goBackToYesterday(page, browser);

      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await expect(
        page.getByText(/^The open day is now .*\. This entry goes into that day\./),
      ).toBeVisible();
      await expect(page.locator('#cash-amount')).toHaveValue('222');
      expect(readCashMovements()).toHaveLength(0);
    });

    test('a cash entry whose reply is lost is found after the open day changed', async ({
      page,
      browser,
    }) => {
      const ids: string[] = [];
      await page.route('**/trading-day/cash-movements', async (route) => {
        ids.push(route.request().postDataJSON().clientGeneratedId);
        // The API saves the first one, but its answer never arrives.
        const response = await route.fetch();
        if (ids.length === 1) await route.abort('connectionreset');
        else await route.fulfill({ response });
      });
      // The page cannot look for the entry in the list either.
      let isOffline = false;
      await page.route('**/trading-day/current/cash-movements', (route) =>
        isOffline ? route.abort('connectionreset') : route.continue(),
      );
      await signInAsStaff(page);
      await moveOnToToday(page);
      await typeCashEntry(page);
      const record = page.getByRole('button', { name: 'Record entry' });
      isOffline = true;
      await record.tap();
      await expect(
        page.getByText(/^We could not confirm that this was saved/),
      ).toBeVisible();

      isOffline = false;
      await goBackToYesterday(page, browser);
      await record.tap();
      await expect(
        page.getByText(
          /^₱222\.00 was saved in .*, before that day closed\. Do not record it again\. Ask the owner to check /,
        ),
      ).toBeVisible();
      expect(new Set(ids).size).toBe(1);
      expect(readCashMovements()).toMatchObject([
        { id: ids[0], tradingDayId: dayOn(shopToday()).id, amountCents: 22_200 },
      ]);
    });

    test('an order that blocks closing leads back once it is paid', async ({ page }) => {
      await signInAsStaff(page);
      await startOrder(page);
      await page.getByRole('button', { name: 'Park', exact: true }).tap();
      await expect(page.getByRole('heading', { name: 'New order' })).toBeVisible();

      await page.goto('/pos/close');
      await page.getByRole('link', { name: 'Take payment for order #1' }).tap();
      await page.getByRole('button', { name: /^Charge/ }).tap();
      await page.getByRole('dialog').getByRole('button', { name: /^Complete/ }).tap();
      const completed = page.getByRole('dialog', { name: 'Order #1 completed' });
      await expectOnScreen(page, completed);
      const back = completed.getByRole('link', { name: 'Back to Close Day' });
      await expectTouchable(back);
      await back.tap();
      await expect(closeButton(page)).toBeEnabled();
    });

    test('staff cannot reopen a day', async ({ page }) => {
      await signInAsStaff(page);
      const [day] = readTradingDays();
      const answer = await page.request.post(
        `${API}/trading-day/${day!.id}/reopen`,
        { data: { clientGeneratedId: crypto.randomUUID(), reason: 'Staff attempt' } },
      );
      expect(answer.status()).toBe(403);
    });

    test('a void says how much cash and tip to hand back', async ({ page }) => {
      await signInAsStaff(page);
      await startOrder(page);
      await page.getByRole('button', { name: /^Charge/ }).tap();
      const charge = page.getByRole('dialog');
      await charge.getByLabel('Tip amount').fill('20');
      await charge.getByRole('button', { name: /^Complete/ }).tap();
      await expect(page.getByRole('dialog', { name: 'Order #1 completed' })).toBeVisible();

      const { totalCents } = readOrders()[0]!;
      const total = `₱${((totalCents + 2_000) / 100).toFixed(2)}`;
      await page.goto('/pos/orders');
      await page.getByRole('main').getByRole('button', { name: 'Void order' }).tap();
      const dialog = page.getByRole('dialog', { name: 'Void this order?' });
      await expect(dialog).toContainText(`This void will give back ${total} in cash`);
      await expect(dialog).toContainText('Cash tip₱20.00');
      await expectOnScreen(page, dialog);
      await dialog.getByRole('textbox').fill('Wrong order');
      await dialog.getByRole('button', { name: 'Void completed order' }).tap();
      await expect(
        page.getByText(`Order #1 marked void. Hand back ${total} in cash.`),
      ).toBeVisible();
      await expect(
        page.getByRole('article').getByText(`Cash back for this void: ${total} (`),
      ).toBeInViewport();
    });

    test('the reminder of a void leaves the next order alone', async ({ page }) => {
      await signInAsStaff(page);
      await startOrder(page);
      await page.getByRole('button', { name: /^Charge/ }).tap();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('button', { name: /^Complete/ }).tap();
      await dialog.getByRole('button', { name: 'Void order' }).tap();
      await expect(dialog.getByText(/^This void will give back/)).toBeVisible();
      await dialog.getByRole('textbox').fill('Wrong order');
      await page.route('**/orders/*/void', (route) => route.abort());
      await dialog.getByRole('button', { name: 'Void completed order' }).tap();
      await expect(dialog.getByText(/could not confirm/)).toBeVisible();
      await dialog.getByRole('button', { name: 'Cancel' }).tap();
      await dialog.getByRole('button', { name: 'Start new order' }).tap();

      const reminder = page.locator('.take-order-error', { hasText: `Order #1 of ${dayName(YESTERDAY)} may already be void.` });
      await expect(reminder).toBeInViewport({ ratio: 1 });
      const size = page
        .locator('.take-order-product-scroll')
        .getByRole('article')
        .filter({ has: page.getByRole('heading', { name: shop.productNames[0]!, exact: true }) })
        .getByRole('button', { name: /₱/ })
        .first();
      await page.getByRole('button', { name: shop.categoryName }).tap();
      await expect(size).toBeInViewport({ ratio: 1 });
      const charge = page.getByRole('button', { name: /^Charge/ });
      const reminderBox = (await reminder.boundingBox())!;
      const sizeBox = (await size.boundingBox())!;
      expect(reminderBox.y + reminderBox.height).toBeLessThanOrEqual(sizeBox.y);
      await size.tap();
      await expect(page.getByRole('heading', { name: 'Order #2' })).toBeVisible();
      await size.tap();
      expect(await size.boundingBox()).toEqual(sizeBox);
      expect(await reminder.boundingBox()).toEqual(reminderBox);
      await expect(charge).toBeInViewport({ ratio: 1 });
      await charge.tap();
      await dialog.getByRole('button', { name: /^Complete/ }).tap();
      await expect(page.getByRole('dialog', { name: 'Order #2 completed' })).toBeVisible();
      await dialog.getByRole('button', { name: 'Start new order' }).tap();
      await reminder.getByRole('button', { name: 'Dismiss' }).tap();
      await expect(reminder).toHaveCount(0);
    });

    test('the reminder of a void of yesterday does not point at the order of today', async ({ page }) => {
      await signInAsStaff(page);
      await startOrder(page);
      await page.getByRole('button', { name: /^Charge/ }).tap();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('button', { name: /^Complete/ }).tap();
      await dialog.getByRole('button', { name: 'Void order' }).tap();
      await expect(dialog.getByText(/^This void will give back/)).toBeVisible();
      await dialog.getByRole('textbox').fill('Wrong order');
      await page.route('**/orders/*/void', (route) => route.abort());
      await dialog.getByRole('button', { name: 'Void completed order' }).tap();
      await expect(dialog.getByText(/could not confirm/)).toBeVisible();
      await dialog.getByRole('button', { name: 'Cancel' }).tap();
      await dialog.getByRole('button', { name: 'Start new order' }).tap();
      await expect(page.getByText(/tap Void order again\. Then tap Dismiss\.$/)).toBeVisible();

      await moveOnToToday(page);
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      const yesterday = dayName(YESTERDAY);
      const text = page.getByText(
        `Order #1 of ${yesterday} may already be void. Do not void order #1 of today. Ask the owner to check order #1 of ${yesterday}.`,
      );
      await expect(text).toBeVisible();
      await page.getByRole('button', { name: shop.categoryName }).tap();
      await page
        .locator('.take-order-product-scroll')
        .getByRole('article')
        .filter({ has: page.getByRole('heading', { name: shop.productNames[0]!, exact: true }) })
        .getByRole('button', { name: /₱/ })
        .first()
        .tap();
      await expect(page.getByRole('heading', { name: 'Order #1' })).toBeVisible();
      await expect(text).toBeInViewport({ ratio: 1 });
    });

    test('change paid out on another till is not handed back again with the void', async ({
      page,
      browser,
    }) => {
      await signInAsStaff(page);
      await startOrder(page);
      await page.getByRole('button', { name: /^Charge/ }).tap();
      const charge = page.getByRole('dialog');
      await charge.getByLabel(/^Cash received/).fill('200');
      await charge.getByRole('checkbox').check();
      await charge.getByLabel('Amount still owed').fill('50');
      await charge.getByLabel('Tip amount').fill('20');
      await charge.getByRole('button', { name: /^Complete/ }).tap();
      await expect(page.getByRole('dialog', { name: 'Order #1 completed' })).toBeVisible();
      await page.goto('/pos/orders');
      await page.getByRole('main').getByRole('button', { name: 'Void order' }).tap();
      const dialog = page.getByRole('dialog', { name: 'Void this order?' });
      await expect(dialog).toContainText('This void will give back ₱169.00 in cash');

      const context = await browser.newContext({ viewport, hasTouch: true });
      const otherTill = await context.newPage();
      await signInAsStaff(otherTill);
      await otherTill.goto('/pos/orders');
      await otherTill.getByRole('button', { name: 'Confirm change handed over' }).tap();
      await expect(otherTill.getByText(/^Change handover recorded/)).toBeVisible();
      await context.close();

      await dialog.getByRole('textbox').fill('Wrong order');
      await dialog.getByRole('button', { name: 'Void completed order' }).tap();
      await expect(page.getByText(/^Order #1 marked void/)).toContainText(
        'Hand back ₱119.00 in cash',
      );
      await expect(page.getByText('₱169.00')).toHaveCount(0);
      const cashBack =
        'Cash back for this void: ₱119.00 (₱99.00 payment, ₱20.00 tip). Hand it back once, if this was not done yet.';
      await expect(page.getByText(cashBack)).toBeInViewport();
      await page.reload();
      await expect(page.getByText(cashBack)).toBeVisible();
      // The float of ₱1,000.00: all the cash of this order is out again.
      const summary = await page.request.get(
        `${API}/trading-day/current/closing-summary`,
      );
      expect((await summary.json()).expectedCashCents).toBe(100_000);
    });
  });
}
