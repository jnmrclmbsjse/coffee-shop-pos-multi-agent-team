import { expect, test, type Locator, type Page } from '@playwright/test';
import { posMenuButton } from './fixtures/pos-menu';
import { shopToday } from './fixtures/reporting-seed';
import {
  openOrderDay,
  resetOrderWorld,
  seedOrderStaff,
  seedShopCategory,
} from './fixtures/take-order';

/**
 * The staff screens on a phone. Everything is measured: these screens worked,
 * but the order, the titles and the figures were out of sight.
 */
const PHONES = [
  { width: 390, height: 844 },
  { width: 360, height: 640 },
];
test.use({ viewport: PHONES[0], hasTouch: true, isMobile: true });

const STAFF_USERNAME = process.env.E2E_STAFF_USERNAME ?? 'staff';
const STAFF_PASSWORD = process.env.E2E_STAFF_PASSWORD ?? 'replace-before-seeding';
const RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 10_000)}`;

let shop: ReturnType<typeof seedShopCategory>;
let openerId: string;

test.beforeAll(() => {
  shop = seedShopCategory(RUN);
  openerId = seedOrderStaff(`QA Phone Opener ${RUN}`).id;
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
  await expect(title(page)).toHaveText('Take order');
});

const title = (page: Page) => page.getByRole('heading', { level: 1 });
const bar = (page: Page) => page.getByRole('group', { name: 'Current order' });
const order = (page: Page) => page.getByRole('complementary');
const viewOrder = (page: Page) => bar(page).getByRole('button', { name: 'View order' });
const charge = (page: Page) => order(page).getByRole('button', { name: /^Charge/ });

function size(page: Page, index: number, name = '12oz'): Locator {
  return page
    .getByRole('group', { name: `Sizes for ${shop.productNames[index]!}`, exact: true })
    .getByRole('button', { name: new RegExp(`^${name}`) });
}

const scrollTop = (page: Page) => page.evaluate(() => Math.round(window.scrollY));

/** True when a tap in the middle of it reaches it. */
async function canBeTapped(target: Locator): Promise<boolean> {
  return target.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const hit = document.elementFromPoint(
      box.x + box.width / 2,
      box.y + box.height / 2,
    );
    return hit !== null && element.contains(hit);
  });
}

async function expectApart(one: Locator, other: Locator): Promise<void> {
  const [a, b] = [(await one.boundingBox())!, (await other.boundingBox())!];
  const overlaps = a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;
  expect(overlaps, `${JSON.stringify(a)} covers ${JSON.stringify(b)}`).toBe(false);
}

const expectNoSidewaysScroll = async (page: Page) =>
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(0);

for (const phone of PHONES) {
  test.describe(`at ${phone.width}px`, () => {
    test.use({ viewport: phone });

    test('OrderBar_OnATap_ShowsTheOrderWithoutMovingThePage @browsers', async ({ page }) => {
      await size(page, 3).scrollIntoViewIfNeeded();
      const place = await scrollTop(page);
      await expect(bar(page)).toHaveCount(0);

      await size(page, 3).tap();
      await expect(bar(page)).toContainText('1 item');
      await expect(bar(page)).toContainText('₱99.00');
      await size(page, 3, '16oz').tap();
      await expect(bar(page)).toContainText('2 items');
      await expect(bar(page)).toContainText('₱228.00');
      await size(page, 3).tap();
      await expect(bar(page)).toContainText('3 items');

      expect(await scrollTop(page)).toBe(place);
      await expect(viewOrder(page)).toBeInViewport({ ratio: 1 });
      expect((await viewOrder(page).boundingBox())!.height).toBeGreaterThanOrEqual(44);
      const box = (await bar(page).boundingBox())!;
      expect(Math.round(box.y + box.height)).toBe(phone.height);
      await expectNoSidewaysScroll(page);
    });

    test('OrderBar_ToTheOrderAndBack_KeepsThePlaceInTheProducts @browsers', async ({ page }) => {
      await size(page, 5).scrollIntoViewIfNeeded();
      await size(page, 5).tap();
      await expect(bar(page)).toBeVisible();
      const place = await scrollTop(page);

      await viewOrder(page).tap();
      await expect(order(page).getByRole('heading', { name: /^Order #/ })).toBeFocused();
      await expect(order(page).getByRole('heading', { name: /^Order #/ })).toBeInViewport();
      await expect(charge(page)).toBeInViewport({ ratio: 1 });
      expect(await canBeTapped(charge(page))).toBe(true);
      await expect(bar(page)).toHaveCount(0);

      await order(page).getByRole('button', { name: 'Back to products' }).tap();
      await expect.poll(() => scrollTop(page)).toBe(place);
      await expect(bar(page)).toBeVisible();
      expect(await canBeTapped(size(page, 5))).toBe(true);
    });

    test('OrderBar_AtTheEndOfTheProducts_CoversNothing @browsers', async ({ page }) => {
      await size(page, 0).tap();
      await expect(bar(page)).toBeVisible();
      const last = page.locator('.take-order-product').last();
      // The least scroll that brings the last product above the bar.
      await last.evaluate((card) => {
        const top = document.querySelector('.order-bar')!.getBoundingClientRect().top;
        window.scrollBy(0, card.getBoundingClientRect().bottom - top + 4);
      });
      await expect(bar(page)).toBeVisible();
      await expectApart(last, bar(page));
      // From here on there is always one of the two, and never both.
      for (let step = 0; step < 14; step += 1) {
        await page.evaluate(() => window.scrollBy(0, 10));
        await expect
          .poll(async () => [
            await bar(page).count(),
            (await charge(page).isVisible()) && (await canBeTapped(charge(page))) ? 1 : 0,
          ].reduce((sum, one) => sum + one, 0))
          .toBe(1);
      }
      await expect(bar(page)).toHaveCount(0);
    });

    test('SoldOutBar_AfterAScroll_StaysClearOfTheOrderBarAndTheMessages @browsers', async ({ page }) => {
      await size(page, 0).tap();
      await expect(bar(page)).toBeVisible();
      await page.getByRole('button', { name: 'Edit sold out' }).tap();
      const editing = page.locator('.take-order-edit-bar');
      const soldOut = page.getByRole('switch', { name: `Sold out: ${shop.productNames[6]!}` });
      await soldOut.evaluate((element) => element.scrollIntoView({ block: 'center' }));
      await expect(editing).toBeInViewport({ ratio: 1 });
      await soldOut.tap();
      const message = page.locator('.take-order-message');
      await expect(message).toBeVisible();
      await expectApart(message, editing);
      await expectApart(message, bar(page));
      await expectApart(editing, bar(page));
      await soldOut.tap();
      await expect(soldOut).toHaveAttribute('aria-checked', 'false');
      await editing.getByRole('button', { name: 'Done' }).tap();
      await expect(editing).toHaveCount(0);
    });

    test('PosHeader_WithALongNameAndNoConnection_ShowsTitleAndDate @browsers', async ({ page }) => {
      await page.route('**/active-cashier*', (route) =>
        route.fulfill({
          json: { cashier: { id: 'long', displayName: 'Maria Cristina Dela Cruz-Villanueva' } },
        }),
      );
      const readHeader = () =>
        page.locator('header.staff-workspace-header').evaluate((header) => {
          const date = header.querySelector('.staff-workspace-day-context strong')!;
          const notice = header.querySelector('.staff-workspace-day-context p');
          const whole = (part: Element) => {
            const range = document.createRange();
            range.selectNodeContents(part);
            const text = range.getBoundingClientRect();
            // Whole, on the screen, and with nothing over its ends or its middle.
            return [0.02, 0.5, 0.98].every((share) => {
              const hit = document.elementFromPoint(
                text.x + text.width * share,
                text.y + Math.min(8, text.height / 2),
              );
              return (
                text.right <= innerWidth &&
                hit !== null &&
                (part.contains(hit) || hit.contains(part)) &&
                getComputedStyle(part).visibility === 'visible' &&
                part.scrollWidth <= part.clientWidth + 1
              );
            });
          };
          const box = (part: Element) => part.getBoundingClientRect();
          const h1 = header.querySelector('h1')!;
          return {
            title: whole(h1) && box(h1).right <= box(header.querySelector('.cashier-indicator')!).left,
            date: whole(date) && box(date).top >= box(h1).bottom - 1,
            notice: notice === null ? null : whole(notice) && box(notice).top >= box(date).bottom - 1,
            sideways: document.documentElement.scrollWidth > innerWidth,
          };
        });
      for (const [path, name] of [
        ['/pos/order', 'Take order'],
        ['/pos/orders', 'Order History'],
        ['/pos/open', 'Open business day'],
        ['/pos/close', 'Close business day'],
        ['/pos/cash', 'Cash & Expenses'],
        ['/pos/movements', 'Deliveries & wastage'],
        ['/pos/restock', 'Restock'],
      ] as const) {
        await page.goto(path);
        await expect(title(page)).toHaveText(name);
        await expect(page.locator('.cashier-indicator')).toContainText('Maria Cristina');
        await expect(page.locator('.staff-workspace-day-context strong')).toHaveText(/^\w{3} \d+ \w{3}$/);
        expect(await readHeader(), path).toEqual({ title: true, date: true, notice: null, sideways: false });

        // An answer still on its way would change the height or clear the notice.
        await page.waitForLoadState('networkidle');
        // Not boundingBox: the page slides into place when it opens.
        const readMain = () =>
          page.locator('#staff-main').evaluate((main: HTMLElement) => [main.offsetTop, main.offsetHeight]);
        const main = await readMain();
        await page.route('**/trading-day/current', (route) => route.abort());
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        await expect(page.getByText('No connection', { exact: true })).toBeVisible();
        expect(await readHeader(), `${path} offline`).toEqual({ title: true, date: true, notice: true, sideways: false });
        expect(await readMain(), path).toEqual(main);
        await page.unroute('**/trading-day/current');
      }
    });

    test('CloseDay_CupsAndLids_AreReadWithoutASwipe @browsers', async ({ page }) => {
      const row = {
        itemName: 'Cold cup · 16oz',
        basis: 'COUNTER_ONLY',
        openingQty: null,
        deliveriesQty: 0,
        wastageQty: 0,
        soldQty: 0,
      };
      await page.route('**/trading-day/current/closing-summary', async (route) => {
        const response = await route.fetch();
        await route.fulfill({
          response,
          json: {
            ...(await response.json()),
            packaging: [
              { ...row, inventoryItemId: 'none', expectedQty: null, actualQty: null, varianceQty: null },
              { ...row, inventoryItemId: 'short', itemName: 'Dome lid · 16/22oz', expectedQty: 1240, actualQty: 1232, varianceQty: -8 },
            ],
          },
        });
      });
      await page.goto('/pos/close');
      const table = page.getByRole('table', { name: 'Expected and actual cup and lid balances' });
      await expect(table.getByRole('row')).toHaveCount(3);
      await expect(table.getByRole('rowheader', { name: 'Dome lid · 16/22oz' })).toBeVisible();
      const cells = table.getByRole('row').last().getByRole('cell');
      await expect(cells).toHaveText(['1,240', '1,232', '▾ Short 8']);
      for (const cell of await table.getByRole('cell').all()) {
        await expect(cell).toBeInViewport({ ratio: 0 });
        const box = (await cell.boundingBox())!;
        expect(box.x + box.width).toBeLessThanOrEqual(phone.width - 16);
      }
      expect(
        await page.locator('.staff-packaging-table').evaluate((region) => region.scrollWidth - region.clientWidth),
      ).toBeLessThanOrEqual(0);
    });

    test('CashEntries_OnAPhone_AreReadWithoutASwipe @browsers', async ({ page }) => {
      await page.goto('/pos/cash');
      await page.getByRole('radio', { name: /^Add cash to drawer/ }).tap();
      await page.locator('#cash-amount').fill('1250');
      await page.locator('#cash-reason').fill('Change from the bank on the corner');
      await page.getByRole('button', { name: 'Record entry' }).tap();
      const region = page.getByRole('region', { name: 'Current business day cash entries' });
      const amend = region.getByRole('button', { name: /^Amend/ });
      await expect(amend).toBeVisible();
      expect(await region.evaluate((part) => part.scrollWidth - part.clientWidth)).toBeLessThanOrEqual(0);
      const box = (await amend.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(phone.width - 16);
      await expect(region.getByRole('cell').first()).toHaveText('₱1,250.00');
    });
  });
}

test('OrderBar_OnATap_IsReadOutOnce', async ({ page }) => {
  await size(page, 0).tap();
  await expect(bar(page)).toContainText('₱99.00');
  await page.evaluate(() => {
    const said: string[] = [];
    Object.assign(window, { said });
    new MutationObserver((changes) => {
      for (const { target } of changes) {
        const part = target instanceof Element ? target : target.parentElement;
        if (part?.closest('[aria-live="polite"], [aria-live="assertive"], [role="status"], [role="alert"]')) {
          said.push(part.textContent ?? '');
        }
      }
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  await size(page, 1, '16oz').tap();
  await expect(bar(page)).toContainText('₱228.00');
  expect(await page.evaluate(() => (window as unknown as { said: string[] }).said)).toEqual(['₱228.00']);
});

test('Order_FromTakePaymentAndFromParked_IsInReachAtOnce @browsers', async ({ page }) => {
  await size(page, 0).tap();
  await viewOrder(page).tap();
  await order(page).getByRole('button', { name: 'Park', exact: true }).tap();
  await expect(order(page).getByRole('button', { name: 'Parked (1)' })).toBeEnabled();

  await order(page).getByRole('button', { name: 'Parked (1)' }).tap();
  await page.getByRole('dialog').getByRole('button', { name: /^Resume/ }).tap();
  await expect(charge(page)).toBeInViewport({ ratio: 1 });
  await expect(order(page).getByRole('heading', { name: /^Order #/ })).toBeInViewport();
  await order(page).getByRole('button', { name: 'Park', exact: true }).tap();

  await page.goto('/pos/close');
  await page.getByRole('link', { name: /^Take payment/ }).tap();
  await expect(charge(page)).toBeInViewport({ ratio: 1 });
  await expect(charge(page)).toHaveText('Charge ₱99.00');
  expect(await canBeTapped(charge(page))).toBe(true);
  await expect(order(page).getByRole('heading', { name: /^Order #/ })).toBeInViewport();
});

test('Category_OnATap_ShowsItsHeadingBelowTheHeader @browsers', async ({ page }) => {
  await page.getByRole('button', { name: shop.categoryName }).tap();
  const heading = page.getByRole('heading', { name: shop.categoryName });
  await expect(heading).toBeInViewport({ ratio: 1 });
  expect(await canBeTapped(heading)).toBe(true);
});

test('Restock_HelpText_StartsWhereTheRestStarts', async ({ page }) => {
  await page.goto('/pos/restock');
  const help = page.getByText('What to bring to the counter, and what to buy.');
  await expect(help).toBeVisible();
  const left = await help.evaluate((part) => part.getBoundingClientRect().left);
  expect(left).toBe((await page.locator('#staff-main').evaluate((main) => {
    const style = getComputedStyle(main);
    return main.getBoundingClientRect().left + parseFloat(style.paddingLeft);
  })));
});

test('AboveAPhone_ThereIsNoOrderBar', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1106 });
  await size(page, 0).tap();
  await expect(charge(page)).toHaveText('Charge ₱99.00');
  await expect(bar(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Back to products' })).toHaveCount(0);
  await expect(posMenuButton(page)).toBeVisible();
});
