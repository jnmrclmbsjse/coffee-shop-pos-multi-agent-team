import { expect, test, type Locator, type Page } from '@playwright/test';
import { shopToday } from './fixtures/reporting-seed';

/**
 * The owner pages on a phone: issue 173, "Phone: owner pages" in
 * docs/plans/consistent-screens/UI-SPEC.md. Rows are made up in the browser, so
 * the widths do not depend on what other tests left.
 */

const PHONES = [
  { width: 360, height: 640 },
  { width: 390, height: 844 },
] as const;

/** Address, the item of the bar that is marked, and the page it names. */
const PAGES = [
  ['/dashboard', 'Dashboard', 'Dashboard'],
  ['/order-history', 'Order History', 'Order History'],
  ['/reports', 'Reports', 'Reports'],
  ['/reports/expenses', 'Reports', 'Reports'],
  ['/reports/daily-inventory', 'Reports', 'Reports'],
  ['/catalog/categories', 'Menu', 'Categories'],
  ['/catalog/products', 'Menu', 'Products'],
  ['/catalog/products/new', 'Menu', 'Products'],
  ['/inventory', 'Menu', 'Inventory'],
  ['/buy-list', 'Menu', 'Buy list'],
  ['/deliveries', 'Menu', 'Deliveries'],
  ['/staff', 'Menu', 'Staff'],
  ['/schedule', 'Menu', 'Schedule'],
  ['/compensation', 'Menu', 'Compensation'],
  ['/journal', 'Menu', 'Journal'],
] as const;

const LONG_NAME = 'Maria Concepcion Villanueva-Fernandez';

const bar = (page: Page) =>
  page.getByRole('navigation', { name: 'Administrator navigation' });
const menuButton = (page: Page) => bar(page).getByRole('button', { name: /^Menu/ });
const menu = (page: Page) => page.getByRole('dialog', { name: 'Menu', exact: true });

async function signInAsOwner(page: Page): Promise<void> {
  await page.goto('/sign-in');
  await page.locator('#username').fill(process.env.E2E_ADMIN_USERNAME ?? 'admin');
  await page
    .locator('#password')
    .fill(process.env.E2E_ADMIN_PASSWORD ?? 'replace-before-seeding');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

async function answer(page: Page, url: RegExp, json: unknown): Promise<void> {
  await page.route(url, (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({
          json,
          headers: {
            'access-control-allow-origin': new URL(page.url()).origin,
            'access-control-allow-credentials': 'true',
          },
        })
      : route.fallback(),
  );
}

/** Words that are cut, or that leave the screen or their own control. */
async function cutWords(area: Locator): Promise<string[]> {
  return area.evaluate((root) => {
    const cut: string[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = walker.currentNode;
      const parent = text.parentElement!;
      if (!text.textContent!.trim() || parent.closest('.sr-only, thead')) continue;
      const range = document.createRange();
      range.selectNodeContents(text);
      const words = range.getBoundingClientRect();
      if (!words.width) continue;
      const box = (parent.closest('a, button, td, th') ?? root).getBoundingClientRect();
      if (
        words.left < Math.max(0, box.left - 0.5) ||
        words.right > Math.min(window.innerWidth, box.right + 0.5)
      )
        cut.push(text.textContent!);
    }
    return cut;
  });
}

/** Parts of the page that need a swipe sideways. */
async function swipes(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [document.documentElement, ...document.querySelectorAll('main *, nav')]
      .filter(
        (part) =>
          part.scrollWidth > part.clientWidth + 1 &&
          (part === document.documentElement ||
            /auto|scroll/.test(getComputedStyle(part).overflowX)),
      )
      .map((part) => `${part.className} ${part.clientWidth}/${part.scrollWidth}`),
  );
}

/** All of it on the screen, with nothing over its middle. */
async function expectInSight(target: Locator, name: string): Promise<void> {
  await expect
    .poll(
      () =>
        target.evaluate((element) => {
          const box = element.getBoundingClientRect();
          const onTop = document.elementFromPoint(
            box.x + box.width / 2,
            box.y + box.height / 2,
          );
          return (
            box.y >= 0 &&
            box.bottom <= window.innerHeight &&
            element.contains(onTop)
          );
        }),
      { message: name },
    )
    .toBe(true);
}

const stamp = {
  locationId: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

function payEntries() {
  return [60000, 9999900].map((salaryCents, index) => ({
    ...stamp,
    id: `made-up-${index}`,
    staffMemberId: `person-${index}`,
    staffMemberDisplayName: index ? LONG_NAME : 'Ana',
    workDate: shopToday(),
    salaryCents,
    commissionCents: 10000,
    personalCommissionCents: 0,
    dailyTotalCents: salaryCents + 10000,
  }));
}

function orders() {
  return [1, 2].map((dayOrderNumber) => ({
    id: `made-up-${dayOrderNumber}`,
    businessDay: '2026-12-27',
    dayOrderNumber,
    customerName: dayOrderNumber === 1 ? 'Ana' : LONG_NAME,
    serviceType: 'DINE_IN',
    status: 'Completed',
    paymentMethod: 'Split',
    totalCents: dayOrderNumber === 1 ? 12900 : 123456700,
    tipCents: 2000,
    changeOwedCents: 0,
    changeSettled: null,
    completedAt: '2026-12-27T11:10:00.000Z',
  }));
}

const orderList = () => ({
  items: orders(),
  page: 1,
  pageSize: 10,
  totalItems: 2,
  totalPages: 1,
});

/** The amounts of one column end at one line, so they can be compared. */
async function rightEdges(cells: Locator): Promise<number[]> {
  const edges = await cells.evaluateAll((parts) =>
    parts.map((part) => {
      const range = document.createRange();
      range.selectNodeContents(part);
      return Math.round(range.getBoundingClientRect().right);
    }),
  );
  return [...new Set(edges)];
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize(PHONES[0]);
  await signInAsOwner(page);
});

for (const phone of PHONES) {
  test(
    `PhoneBar_OnEveryOwnerPage_FitsAndSaysWhereTheOwnerIs, ${phone.width}`,
    { tag: '@browsers' },
    async ({ page }) => {
      await page.setViewportSize(phone);
      for (const [route, item, name] of PAGES) {
        await page.goto(route);
        await expect(page.locator('main h1').first(), route).toBeVisible();
        expect(
          await bar(page).evaluate((part) => part.scrollWidth - part.clientWidth),
          route,
        ).toBeLessThanOrEqual(0);
        const controls = bar(page).locator('a, button');
        await expect(controls).toHaveCount(4);
        for (const control of await controls.all()) {
          await expectInSight(control, route);
          const box = (await control.boundingBox())!;
          expect(Math.min(box.width, box.height), route).toBeGreaterThanOrEqual(44);
        }
        expect(await cutWords(bar(page)), route).toEqual([]);

        const marked = bar(page).locator('[aria-current="page"], .is-here');
        await expect(marked, route).toHaveCount(1);
        await expect(marked, route).toHaveAccessibleName(
          item === 'Menu' ? `Menu , current page: ${name}` : name,
        );
        await expect(marked).toHaveCSS('font-weight', '700');
      }
    },
  );

  test(
    `PhoneMenu_WhenOpened_ShowsEveryPageAtOnce, ${phone.width}`,
    { tag: '@browsers' },
    async ({ page }) => {
      await page.setViewportSize(phone);
      await page.goto('/compensation');
      await menuButton(page).click();

      const links = menu(page).getByRole('link');
      await expect(links).toHaveCount(12);
      for (const group of ['Sales', 'Menu and stock', 'Team', 'Money']) {
        await expect(menu(page).getByRole('group', { name: group })).toBeVisible();
      }
      for (const part of [
        ...(await links.all()),
        menu(page).getByRole('button', { name: 'Appearance' }),
        menu(page).getByRole('button', { name: 'Sign out' }),
      ])
        await expectInSight(part, (await part.textContent())!);
      expect(await cutWords(menu(page))).toEqual([]);
      const current = menu(page).locator('[aria-current="page"]');
      await expect(current).toHaveText('Compensation');

      // Sign out acts at once, so nothing else is close to it.
      const leave = (await menu(page)
        .getByRole('button', { name: 'Sign out' })
        .boundingBox())!;
      const colours = (await menu(page)
        .getByRole('button', { name: 'Appearance' })
        .boundingBox())!;
      expect(leave.x - colours.x - colours.width).toBeGreaterThanOrEqual(16);

      await page.keyboard.press('Escape');
      await expect(menu(page)).toHaveCount(0);
      await expect(menuButton(page)).toBeFocused();

      await menuButton(page).click();
      await links.filter({ hasText: 'Journal' }).click();
      await expect(page).toHaveURL(/\/journal$/);
      await expect(menu(page)).toHaveCount(0);
      await expect(menuButton(page)).toContainText('Journal');
    },
  );
}

test('PhoneMenu_WithUnsavedWork_AsksAsBefore', async ({ page }) => {
  await page.goto('/catalog/products/new');
  await page.getByLabel(/^Product name/).fill('Iced Mocha');
  const questions: string[] = [];
  let answerYes = false;
  page.on('dialog', (dialog) => {
    questions.push(dialog.message());
    void (answerYes ? dialog.accept() : dialog.dismiss());
  });

  await menuButton(page).click();
  await menu(page).getByRole('link', { name: 'Staff' }).click();
  await menu(page).getByRole('button', { name: 'Sign out' }).click();
  expect(questions).toHaveLength(2);
  await expect(page).toHaveURL(/\/catalog\/products\/new$/);
  await expect(menu(page)).toBeVisible();
  await menu(page).getByRole('button', { name: 'Close' }).click();
  await expect(page.getByLabel(/^Product name/)).toHaveValue('Iced Mocha');

  answerYes = true;
  await menuButton(page).click();
  await menu(page).getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/sign-in/);
  expect(questions).toHaveLength(3);
});

test('PhoneMenu_WhenSignOutFails_SaysSoAndTriesAgain', async ({ page }) => {
  await page.route('**/auth/logout', (route) => route.abort());
  await menuButton(page).click();
  const signOut = menu(page).getByRole('button', { name: 'Sign out' });
  await signOut.click();
  const message = menu(page).getByRole('alert');
  await expect(message).toHaveText(
    'Sign out failed. Check the connection and try again.',
  );
  await expectInSight(message, 'the message');
  await expectInSight(signOut, 'Sign out');

  await page.unroute('**/auth/logout');
  await signOut.click();
  await expect(page).toHaveURL(/\/sign-in$/);
});

test(
  'PayRecords_OnAPhone_ShowEveryAmountWithItsButtons',
  { tag: '@browsers' },
  async ({ page }) => {
    await answer(page, /\/compensation\/entries/, payEntries());
    await page.goto('/compensation');
    const table = page.getByRole('table', { name: 'Daily compensation records' });
    const card = table.getByRole('row').filter({ hasText: LONG_NAME });
    for (const words of ['₱99,999.00', '₱100.00', '₱100,099.00'])
      await expect(card.getByText(words, { exact: true })).toBeVisible();
    expect(await cutWords(table)).toEqual([]);
    expect(await swipes(page)).toEqual([]);
    for (const heading of ['Salary', 'Commission', 'Daily total'])
      expect(
        await rightEdges(table.locator(`td[data-label="${heading}"]`)),
        heading,
      ).toHaveLength(1);

    await card.getByRole('button', { name: /^Delete/ }).click();
    await expect(page.getByRole('alertdialog')).toContainText('₱100,099.00');
    await page.getByRole('button', { name: 'Cancel' }).click();
    await card.getByRole('button', { name: /^Edit/ }).click();
    await expect(page.getByRole('dialog', { name: /daily record/ })).toBeVisible();
  },
);

test('Adjustments_OnAPhone_ShowTheAmountWithItsButtons', async ({ page }) => {
  await answer(
    page,
    /\/compensation\/adjustments/,
    [500000, 20000].map((amountCents, index) => ({
      ...stamp,
      id: `made-up-${index}`,
      staffMemberId: `person-${index}`,
      staffMemberDisplayName: index ? 'Ana' : LONG_NAME,
      kind: index ? 'BONUS' : 'ADVANCE',
      effectiveDate: shopToday(),
      amountCents,
      description: 'Paid before the holiday, as agreed with the owner',
    })),
  );
  await page.goto('/compensation?tab=adjustments');
  const table = page.getByRole('table', { name: 'Compensation adjustments table' });
  const card = table.getByRole('row').filter({ hasText: LONG_NAME });
  await expect(card.getByText('−₱5,000.00')).toBeVisible();
  await expect(card.getByRole('button', { name: /^Edit/ })).toBeVisible();
  await expect(card.getByRole('button', { name: /^Delete/ })).toBeVisible();
  expect(await cutWords(table)).toEqual([]);
  expect(await swipes(page)).toEqual([]);
  expect(await rightEdges(table.locator('td[data-label="Amount"]'))).toHaveLength(1);
});

test(
  'OrderHistory_OnAPhone_ShowsWhoPaidWhatAndSorts',
  { tag: '@browsers' },
  async ({ page }) => {
    await answer(page, /\/reporting\/order-history/, orderList());
    await page.goto('/order-history');
    const table = page.getByRole('table', { name: 'Order history across business days' });
    const card = table.getByRole('row').filter({ hasText: LONG_NAME }).first();
    await expect(card.getByText('₱1,234,567.00')).toBeVisible();
    await expect(card.getByText('Split (Cash + Online)')).toBeVisible();
    expect(await cutWords(table)).toEqual([]);
    expect(await swipes(page)).toEqual([]);
    expect(
      await rightEdges(table.locator('td[data-label="Order total"]')),
    ).toHaveLength(1);

    const details = card.getByRole('button', { name: /^Details for order 2/ });
    await details.click();
    await expect(details).toHaveAttribute('aria-expanded', 'true');
    await expect(table.getByText('₱20.00')).toBeVisible();

    const sortBy = page.getByLabel('Sort by');
    const direction = page.getByLabel('Direction');
    await expect(sortBy).toHaveValue('businessDay');
    await expect(direction).toHaveValue('desc');
    const asked = page.waitForRequest(/order-history\?.*sort=total/);
    await sortBy.selectOption({ label: 'Order total' });
    await asked;
    await expect(page).toHaveURL(/sort=total/);
    await direction.selectOption({ label: 'Descending' });
    await expect(page).toHaveURL(/sort=total&direction=desc|direction=desc&sort=total/);
    await expect(
      page.getByRole('columnheader', { name: 'Order total' }),
    ).toHaveAttribute('aria-sort', 'descending');
    // The headings are not drawn, so the keyboard does not stop on them.
    await expect(table.locator('thead button')).toHaveCount(0);
  },
);

test('OrderItems_OnAPhone_ShowThePrice', async ({ page }) => {
  await answer(page, /\/reporting\/order-history\/made-up-2/, {
    ...orders()[1],
    clientGeneratedId: 'made-up',
    lines: [
      {
        id: 'line',
        productName: 'Caramel Macchiato with Extra Espresso Shot',
        size: '22oz',
        quantity: 2,
        preferences: ['LESS_SWEET'],
        preferenceNote: 'No straw, please',
        discountKind: 'SENIOR',
        discountCents: 1000,
        lineTotalCents: 123456700,
      },
    ],
    subtotalCents: 123457700,
    totalDiscountCents: 1000,
    cashPortionCents: 123456700,
    onlinePortionCents: 0,
    cashReceivedCents: 123456700,
    changeSettledAt: null,
    voidReason: null,
    removedUnpaid: false,
    voidedAt: null,
    voidedByName: null,
    cashBack: null,
    tipReturnedCents: null,
  });
  await page.goto('/order-history/made-up-2');
  const table = page.getByRole('table', { name: 'Order items' });
  await expect(table.getByText('₱1,234,567.00')).toBeVisible();
  expect(await cutWords(table)).toEqual([]);
  expect(await swipes(page)).toEqual([]);
});

test(
  'CompensationTabs_At360_NeedNoSwipe',
  { tag: '@browsers' },
  async ({ page }) => {
    await page.goto('/compensation');
    const tabs = page.getByRole('navigation', { name: 'Compensation sections' });
    await expect(tabs).toBeVisible();
    expect(
      await tabs.evaluate((part) => part.scrollWidth - part.clientWidth),
    ).toBeLessThanOrEqual(0);
  },
);

test(
  'ProductSales_At360_NeedNoSwipe',
  { tag: '@browsers' },
  async ({ page }) => {
    await answer(page, /\/reporting\/report\?/, {
      from: shopToday(),
      to: shopToday(),
      totals: {
        grossSalesCents: 10000000,
        cashSalesCents: 10000000,
        onlineSalesCents: 0,
        tipsCents: 0,
      },
      dailyReconciliation: [],
      topProducts: [
        {
          productId: 'made-up',
          productName: 'Vietnamese Caramel Macchiato',
          quantitySold: 640,
          cupsSold: 640,
          revenueCents: 10000000,
        },
      ],
    });
    await page.goto('/reports');
    const table = page.getByRole('table', { name: 'Product sales' });
    await expect(table.getByText('₱100,000.00').first()).toBeVisible();
    expect(await cutWords(table)).toEqual([]);
    expect(await swipes(page)).toEqual([]);
  },
);

test('OwnerPages_JustAboveAPhone_KeepTheMenuAndTheTables', async ({ page }) => {
  await answer(page, /\/reporting\/order-history/, orderList());
  await page.setViewportSize({ width: 761, height: 844 });
  await page.goto('/order-history');
  await expect(page.getByRole('button', { name: 'Full menu' })).toBeVisible();
  await expect(bar(page).getByRole('link')).toHaveCount(12);
  await expect(
    page.getByRole('button', { name: 'Order total, not sorted' }),
  ).toBeVisible();
  await expect(page.getByLabel('Sort by')).toHaveCount(0);
});
