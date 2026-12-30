import { expect, test, type Locator, type Page } from '@playwright/test';
import { posMenuButton } from './fixtures/pos-menu';
import { shopToday } from './fixtures/reporting-seed';
import {
  closeOrderDay,
  openOrderDay,
  resetOrderWorld,
  seedOrderStaff,
  seedShopCategory,
} from './fixtures/take-order';
import { lookFirst } from './fixtures/tap-guard';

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
let day: ReturnType<typeof openOrderDay>;

test.beforeAll(() => {
  shop = seedShopCategory(RUN);
  openerId = seedOrderStaff(`QA Phone Opener ${RUN}`).id;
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

/** Taps where it is now. locator.tap() can scroll the page first. */
async function tapInPlace(page: Page, target: Locator): Promise<void> {
  const box = (await target.boundingBox())!;
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}

/** Phones have different fonts. The wider text is about as wide as in Verdana. */
const TEXT_WIDTHS = ['own font', 'wider text'] as const;
async function setTextWidth(page: Page, width: (typeof TEXT_WIDTHS)[number]): Promise<void> {
  if (width === 'own font') return;
  await page.addStyleTag({ content: '* { letter-spacing: 0.07em !important; }' });
}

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
      // In the middle, so it is clear of the bar with any font and any products above it.
      await size(page, 3).evaluate((button) => button.scrollIntoView({ block: 'center' }));
      const place = await scrollTop(page);
      await expect(bar(page)).toHaveText('No items yet');
      const empty = await bar(page).boundingBox();

      await tapInPlace(page, size(page, 3));
      await expect(bar(page)).toContainText('1 item');
      await expect(bar(page)).toContainText('₱99.00');
      await tapInPlace(page, size(page, 3, '16oz'));
      await expect(bar(page)).toContainText('2 items');
      await expect(bar(page)).toContainText('₱228.00');
      await tapInPlace(page, size(page, 3));
      await expect(bar(page)).toContainText('3 items');

      expect(await scrollTop(page)).toBe(place);
      await expect(viewOrder(page)).toBeInViewport({ ratio: 1 });
      expect((await viewOrder(page).boundingBox())!.height).toBeGreaterThanOrEqual(44);
      const box = (await bar(page).boundingBox())!;
      expect(Math.round(box.y + box.height)).toBe(phone.height);
      expect(box).toEqual(empty);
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

/** Scrolls until this size is the lowest one that a finger can reach, and gives its middle. */
async function putLowest(target: Locator): Promise<{ x: number; y: number }> {
  return target.evaluate(async (button) => {
    // The bar comes one frame after the page.
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const end = document.querySelector('.order-bar')?.getBoundingClientRect().top ?? innerHeight;
    window.scrollBy(0, button.getBoundingClientRect().bottom - end + 4);
    const box = button.getBoundingClientRect();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  });
}

for (const width of TEXT_WIDTHS) {
  for (const [side, name, total] of [['left', '12oz', '₱198.00'], ['right', '22oz', '₱298.00']] as const) {
    for (const gap of [300, 1_000]) {
      test(`SecondTap_AtTheBottomOnThe${side === 'left' ? 'Left' : 'Right'}After${gap}Ms_AddsASecondItem, ${width} @browsers`, async ({ page }) => {
        await setTextWidth(page, width);
        const target = size(page, 8, name);
        const { x, y } = await putLowest(target);
        const [place, before] = [await scrollTop(page), await target.boundingBox()];

        await page.touchscreen.tap(x, y);
        await page.waitForTimeout(gap);
        await page.touchscreen.tap(x, y);

        await expect(order(page).locator('.current-order-totals .is-due')).toContainText(total);
        await expect(bar(page)).toContainText('2 items');
        expect(await scrollTop(page)).toBe(place);
        expect(await target.boundingBox()).toEqual(before);
      });
    }
  }
}

test('SecondTap_WithOrdersParked_AddsASecondItem @browsers', async ({ page }) => {
  await parkOne(page);
  await expect(page.getByRole('region', { name: 'Take order' })).toBeFocused();
  await expect(bar(page)).toHaveText('Parked (1)');
  const { x, y } = await putLowest(size(page, 8, '22oz'));
  await page.touchscreen.tap(x, y);
  await page.waitForTimeout(1_000);
  await page.touchscreen.tap(x, y);
  await expect(bar(page)).toContainText('2 items');
});

test('SoldOutBar_BeforeTheFirstItem_StandsAboveTheOrderBar @browsers', async ({ page }) => {
  const empty = await bar(page).boundingBox();
  await page.getByRole('button', { name: 'Edit sold out' }).tap();
  const editing = page.locator('.take-order-edit-bar');
  await expect(editing).toBeInViewport({ ratio: 1 });
  await expectApart(editing, bar(page));
  await page.getByRole('button', { name: 'Done' }).tap();
  await expect(bar(page)).toHaveText('No items yet');
  expect(await bar(page).boundingBox()).toEqual(empty);
});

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

/** Leaves one order behind, without the bar. */
async function parkOne(page: Page): Promise<void> {
  await size(page, 0).tap();
  await expect(charge(page)).toHaveText('Charge ₱99.00');
  await order(page).getByRole('button', { name: 'Park', exact: true }).tap();
  await expect(order(page).getByRole('button', { name: 'Parked (1)' })).toBeEnabled();
}

async function expectOrderInReach(page: Page): Promise<void> {
  const heading = order(page).getByRole('heading', { name: /^Order #/ });
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport({ ratio: 1 });
  await expect(charge(page)).toHaveText('Charge ₱99.00');
  await expect(charge(page)).toBeInViewport({ ratio: 1 });
  expect(await canBeTapped(charge(page))).toBe(true);
}

async function expectStartOfProducts(page: Page): Promise<void> {
  await expect(page.getByRole('region', { name: 'Take order' })).toBeFocused();
  await expect.poll(() => scrollTop(page)).toBe(0);
  expect(await canBeTapped(page.getByRole('searchbox', { name: 'Search products' }))).toBe(true);
}

/** Pays the order on screen in cash. */
async function payInCash(page: Page): Promise<Locator> {
  // "View order" can have been the press before this one.
  await lookFirst(page);
  await charge(page).tap();
  await expect(page.getByRole('dialog', { name: /^Amount due/ })).toBeVisible();
  await lookFirst(page);
  await page
    .getByRole('dialog', { name: /^Amount due/ })
    .getByRole('button', { name: 'Complete cash payment' })
    .tap();
  const paid = page.getByRole('dialog', { name: /^Order #\d+ (completed|is void)$/ });
  await expect(paid).toBeVisible();
  return paid;
}

test('Resume_FromTheStartOfTheProducts_BringsTheOrderIntoView @browsers', async ({ page }) => {
  await parkOne(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  await bar(page).getByRole('button', { name: 'Parked (1)' }).tap();
  await page.getByRole('dialog').getByRole('button', { name: /^Resume/ }).tap();
  await expectOrderInReach(page);
});

test('TakePayment_OnCloseDay_BringsTheOrderIntoView @browsers', async ({ page }) => {
  await parkOne(page);
  await page.goto('/pos/close');
  await page.getByRole('link', { name: /^Take payment/ }).tap();
  await expectOrderInReach(page);
});

test('Park_OnAPhone_GoesToTheStartOfTheProducts @browsers', async ({ page }) => {
  await size(page, 5).tap();
  // The place is saved here, and must be forgotten.
  await viewOrder(page).tap();
  await order(page).getByRole('button', { name: 'Park', exact: true }).tap();
  await expectStartOfProducts(page);

  await order(page).getByRole('button', { name: 'Back to products' }).tap();
  await expectStartOfProducts(page);
});

test('ParkedBar_WithNoOrderOpen_OpensTheParkedOrders @browsers', async ({ page }) => {
  await expect(bar(page)).toHaveText('No items yet');
  await parkOne(page);
  await page.evaluate(() => window.scrollTo(0, 300));
  const parked = bar(page).getByRole('button', { name: 'Parked (1)' });
  await expect(parked).toBeInViewport({ ratio: 1 });
  expect((await parked.boundingBox())!.height).toBeGreaterThanOrEqual(44);

  const windowOfParked = page.getByRole('dialog', { name: 'Parked orders' });
  await parked.tap();
  await windowOfParked.getByRole('button', { name: 'Close' }).tap();
  await expect(parked).toBeFocused();
  expect(await scrollTop(page)).toBe(300);

  // The last one is removed, so the button that opened the window is gone.
  await parked.tap();
  await windowOfParked.getByRole('button', { name: /^Remove order/ }).tap();
  const removing = page.getByRole('dialog').last();
  await removing.getByLabel(/reason/i).fill('Left without it');
  await removing.getByRole('button', { name: /^Remove/ }).tap();
  await expect(windowOfParked).toContainText('No parked orders.');
  await windowOfParked.getByRole('button', { name: 'Close' }).tap();
  await expect(bar(page)).toHaveText('No items yet');
  await expect(page.getByRole('region', { name: 'Take order' })).toBeFocused();
  expect(await scrollTop(page)).toBe(300);
});

test('OrderBar_AfterPaymentAndVoid_SaysWhichItIs @browsers', async ({ page }) => {
  await size(page, 0).tap();
  await expect(charge(page)).toHaveText('Charge ₱99.00');
  const paid = await payInCash(page);
  await paid.getByRole('button', { name: 'Close' }).tap();
  const backToProducts = order(page).getByRole('button', { name: 'Back to products' });
  await backToProducts.tap();
  await expect(bar(page)).toContainText(/Order #\d+ · Completed/);

  await viewOrder(page).tap();
  await order(page).getByRole('button', { name: 'Review completed order' }).tap();
  await paid.getByRole('button', { name: 'Void order' }).tap();
  const voiding = page.getByRole('dialog', { name: 'Void this order?' });
  await voiding.getByLabel('Reason for void').fill('Wrong drink');
  await voiding.getByRole('button', { name: 'Void completed order' }).tap();
  await expect(paid).toContainText('is void');
  await paid.getByRole('button', { name: 'Close' }).tap();
  await backToProducts.tap();
  await expect(bar(page)).toContainText(/Order #\d+ · Void/);
  await expect(bar(page)).not.toContainText('Completed');

  await viewOrder(page).tap();
  await order(page).getByRole('button', { name: 'Start new order' }).tap();
  await expectStartOfProducts(page);
});

test('StartNewOrder_InTheCompletedWindow_GoesToTheStartOfTheProducts @browsers', async ({ page }) => {
  await size(page, 5).tap();
  await viewOrder(page).tap();
  const paid = await payInCash(page);
  await paid.getByRole('button', { name: 'Start new order' }).tap();
  await expectStartOfProducts(page);
});

/** Another device closes the day, and this one asks again. */
async function closeDayElsewhere(page: Page): Promise<void> {
  closeOrderDay(day.id);
  const answer = page.waitForResponse(/\/trading-day\/current$/);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await answer;
}

async function expectClosedDayPage(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { name: 'No business day is open' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open business day' })).toBeVisible();
  await expect(page.getByText('This page could not be shown')).toHaveCount(0);
}

test('Park_AfterTheDayWasClosedElsewhere_ShowsTheClosedDay @browsers', async ({ page }) => {
  await size(page, 0).tap();
  await viewOrder(page).tap();
  await closeDayElsewhere(page);
  await expect(charge(page)).toBeDisabled();
  await order(page).getByRole('button', { name: 'Park', exact: true }).tap();
  await expect(page.getByText(/^Order #\d+ parked\.$/)).toBeVisible();
  await expectClosedDayPage(page);
});

for (const place of ['window', 'order'] as const) {
  test(`StartNewOrder_InThe${place === 'window' ? 'Window' : 'Order'}AfterTheDayWasClosedElsewhere_ShowsTheClosedDay @browsers`, async ({ page }) => {
    await size(page, 0).tap();
    await viewOrder(page).tap();
    const paid = await payInCash(page);
    await closeDayElsewhere(page);
    if (place === 'order') await paid.getByRole('button', { name: 'Close' }).tap();
    await (place === 'order' ? order(page) : paid)
      .getByRole('button', { name: 'Start new order' })
      .tap();
    await expect(page.getByText('New walk-in order ready.')).toBeVisible();
    await expectClosedDayPage(page);
  });
}

test('DiscardEmptyOrder_BeforeAndAfterTheDayIsClosedElsewhere_StaysUsable @browsers', async ({ page }) => {
  await order(page).getByRole('button', { name: 'Discard empty order' }).tap();
  await expect(page.getByText('Empty order discarded.')).toBeVisible();
  await expectStartOfProducts(page);

  await order(page).getByRole('button', { name: 'Discard empty order' }).tap();
  await closeDayElsewhere(page);
  await expectClosedDayPage(page);
});

test('DiscardEmptyOrder_WithAnUnconfirmedItem_KeepsTheWarning @browsers', async ({ page }) => {
  await page.route(/\/orders$/, (route) => route.abort());
  await size(page, 0).tap();
  await expect(page.locator('.take-order-messages .take-order-error')).toBeVisible({ timeout: 20_000 });
  await order(page).getByRole('button', { name: 'Discard empty order' }).tap();
  await expectStartOfProducts(page);
  await expect(page.getByText(/^The item may be saved in a parked order/)).toBeVisible();
});

test('OrderBar_WhileASaveIsSlow_SaysSo', async ({ page }) => {
  let answer = () => {};
  const hold = async (url: RegExp) => {
    const gate = new Promise<void>((resolve) => (answer = resolve));
    await page.route(url, async (route) => {
      await gate;
      await route.continue();
    }, { times: 1 });
  };
  await hold(/\/orders$/);
  await size(page, 0).tap();
  await expect(bar(page)).toContainText('Adding…');
  await expect(viewOrder(page)).toHaveCount(0);
  answer();
  await expect(bar(page)).toContainText('1 item');
  await expect(bar(page)).not.toContainText('Adding…');

  await hold(/\/lines$/);
  await size(page, 1).tap();
  await expect(bar(page)).toContainText('1 item · Saving…');
  answer();
  await expect(bar(page)).toContainText('2 items');
  await expect(bar(page)).not.toContainText('Saving…');
});

test('OrderBar_ThatGoesWithTheFocus_LeavesItOnTheOrder', async ({ page }) => {
  await size(page, 0).tap();
  await viewOrder(page).focus();
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect(bar(page)).toHaveCount(0);
  await expect(order(page).getByRole('heading', { name: /^Order #/ })).toBeFocused();
  await expect(charge(page)).toBeInViewport({ ratio: 1 });
});

test('Message_InTheOrder_LeavesTheAmountDueReadable @browsers', async ({ page }) => {
  await parkOne(page);
  await order(page).getByRole('button', { name: 'Parked (1)' }).tap();
  await page.getByRole('dialog').getByRole('button', { name: /^Resume/ }).tap();
  const message = page.locator('.take-order-message');
  await expect(message).toHaveText(/resumed\.$/);
  await expectApart(message, order(page).locator('.current-order-totals .is-due'));
  await expectApart(message, charge(page));
});

for (const width of TEXT_WIDTHS) {
  test(`NoReply_WithAShortOrder_CanBeScrolledClearOfIt, ${width} @browsers`, async ({ page }) => {
    await setTextWidth(page, width);
    await size(page, 0).tap();
    await expect(bar(page)).toBeVisible();
    await page.route(/\/lines$/, (route) => route.abort());
    await size(page, 1).tap();
    const box = page.locator('.take-order-messages .take-order-error');
    await expect(box).toBeVisible({ timeout: 20_000 });
    // The page gets longer just after the box shows, when the height of the box is known.
    await expect
      .poll(() =>
        page.evaluate(() => {
          window.scrollTo(0, document.documentElement.scrollHeight);
          const top = document.querySelector('.take-order-messages .take-order-error')!.getBoundingClientRect().top;
          return top - document.querySelector('.current-order-totals')!.getBoundingClientRect().bottom;
        }),
      )
      .toBeGreaterThanOrEqual(0);
    await expect(bar(page)).toHaveCount(0);
    await expectApart(box, order(page).locator('.current-order-lines'));
    await expectApart(box, order(page).locator('.current-order-totals'));
    await expectApart(box, charge(page));
  });
}

test('SoldOutDone_FarDownTheProducts_KeepsThePlace @browsers', async ({ page }) => {
  await page.getByRole('button', { name: 'Edit sold out' }).tap();
  const name = page.getByRole('heading', { name: shop.productNames[6]!, exact: true });
  await name.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  await page.getByRole('button', { name: 'Done' }).tap();
  await expect(page.locator('.take-order-edit-bar')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Edit sold out' })).toBeFocused();
  await expect(name).toBeInViewport({ ratio: 1 });
});

for (const width of TEXT_WIDTHS) {
  test(`Header_WithNoDayOpen_SaysWhatToDo, ${width} @browsers`, async ({ page }) => {
    resetOrderWorld();
    await page.goto('/pos/restock');
    await setTextWidth(page, width);
    const context = page.locator('.staff-workspace-day-context');
    const state = context.getByText('No business day open');
    const text = context.getByText('Open a day to record sales');

    for (const phone of PHONES) {
      await page.setViewportSize(phone);
      await expect(state).toBeInViewport({ ratio: 1 });
      await expect(text).toBeInViewport({ ratio: 1 });
      expect(await canBeTapped(title(page))).toBe(true);
      await expectNoSidewaysScroll(page);
      const [first, second] = [(await state.boundingBox())!, (await text.boundingBox())!];
      // Each on one line. The second goes below the first when they do not fit side by side.
      for (const box of [first, second]) {
        expect(box.width).toBeGreaterThan(100);
        expect(box.height).toBeGreaterThan(10);
        expect(box.height).toBeLessThan(25);
        expect(box.x + box.width).toBeLessThanOrEqual(phone.width);
      }
      if (second.y === first.y) {
        expect(second.x - (first.x + first.width)).toBeGreaterThanOrEqual(7.5);
      } else {
        expect(second.y).toBeGreaterThanOrEqual(first.y + first.height);
        expect(second.x).toBe(first.x);
      }
      const header = (await page.locator('.staff-workspace-header').boundingBox())!;
      expect(second.y + second.height).toBeLessThanOrEqual(header.y + header.height);
    }

    // Wide enough for both on one line with any font.
    await page.setViewportSize({ width: 600, height: 844 });
    const [first, second] = [(await state.boundingBox())!, (await text.boundingBox())!];
    expect(second.y).toBe(first.y);
    expect(second.x - (first.x + first.width)).toBeGreaterThanOrEqual(7.5);
    expect(second.x - (first.x + first.width)).toBeLessThanOrEqual(12);
  });
}

test('KeyboardScroll_OnAPhoneWithASafeArea_StaysAboveTheBar', async ({ page, context }) => {
  const devtools = await context.newCDPSession(page);
  await devtools.send('Emulation.setSafeAreaInsetsOverride', { insets: { bottom: 34 } });
  await size(page, 0).tap();
  await expect(bar(page)).toBeVisible();
  const [room, height] = await page.evaluate(() => [
    parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom),
    document.querySelector('.order-bar')!.getBoundingClientRect().height,
  ]);
  expect(height).toBe(111);
  expect(room).toBeGreaterThan(height!);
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
