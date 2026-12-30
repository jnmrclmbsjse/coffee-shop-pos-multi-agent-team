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
  ['/reports/expenses/sort', 'Reports', 'Reports'],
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
    .fill(
      // The browser checks in ci.yml name only the seed's password for the owner.
      process.env.E2E_ADMIN_PASSWORD ??
        process.env.SEED_ADMIN_PASSWORD ??
        'replace-before-seeding',
    );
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

type PageTest = (args: { page: Page }) => Promise<void>;

/**
 * Arial made larger is about as wide as Verdana and DejaVu Sans, as on GitHub's
 * computers and some Android phones. Liberation Sans is as wide as Arial.
 */
const WIDE_LETTERS = `
  @font-face {
    font-family: 'Wide letters';
    font-weight: 400;
    src: local('Arial'), local('Liberation Sans');
    size-adjust: 115%;
  }
  @font-face {
    font-family: 'Wide letters';
    font-weight: 700;
    src: local('Arial Bold'), local('Liberation Sans Bold'), local('Liberation Sans');
    size-adjust: 118%;
  }
  * { font-family: 'Wide letters' !important; }
`;

/** Two tests: in the font of this computer, and in wide letters. */
function testWithWideLetters(
  name: string,
  details: { tag?: string },
  body: PageTest,
): void {
  test(name, details, ({ page }) => body({ page }));
  test(`${name}, wide letters`, details, async ({ page }) => {
    // For each page that the test opens from here on.
    await page.addInitScript((css) => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      document.adoptedStyleSheets = [sheet];
    }, WIDE_LETTERS);
    await body({ page });
    // Without either font the test would pass in normal letters.
    for (const weight of [400, 700])
      expect(
        await page.evaluate(
          (font) => document.fonts.load(font).then((faces) => faces.length),
          `${weight} 14px 'Wide letters'`,
        ),
      ).toBe(1);
  });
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
    // The heading of a card is not a text node, so look at the whole cell.
    for (const cell of root.querySelectorAll<HTMLElement>('.is-stacked [data-label]'))
      if (cell.scrollWidth > cell.clientWidth)
        cut.push(`${cell.dataset.label}: wider than its cell`);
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

function scheduleWeek(weekStartDate: string) {
  const ana = { staffMemberId: 'person-0', displayName: 'Ana' };
  return {
    weekStartDate,
    source: 'SAVED',
    copiedFromWeekStartDate: null,
    editable: true,
    days: [0, 1, 2, 3, 4, 5, 6].map((index) => {
      const date = new Date(`${weekStartDate}T00:00:00Z`);
      date.setUTCDate(date.getUTCDate() + index);
      return {
        date: date.toISOString().slice(0, 10),
        eventNote: null,
        shifts: [{ ...ana, startMinute: 480, endMinute: 960 }],
        dayOff: [],
      };
    }),
  };
}

function products() {
  return ['Americano', 'Mocha'].map((name, index) => ({
    id: `made-up-${index}`,
    sku: `made-up-${index}`,
    name,
    categoryId: 'coffee',
    category: {
      id: 'coffee',
      name: 'Coffee',
      sortWeight: 1,
      active: true,
      freeUpsizeEligible: false,
    },
    packagingServings: 1,
    active: true,
    available: true,
    variants: [],
  }));
}

function staffMembers() {
  return ['Ana', LONG_NAME].map((displayName, index) => ({
    ...stamp,
    id: `person-${index}`,
    displayName,
    isActive: true,
    baseSalaryCents: null,
    hasAccount: false,
    accountUsername: null,
    employmentType: null,
    nextMilestone: null,
  }));
}

function adjustments() {
  return [500000, 20000].map((amountCents, index) => ({
    ...stamp,
    id: `made-up-${index}`,
    staffMemberId: `person-${index}`,
    staffMemberDisplayName: index ? 'Ana' : LONG_NAME,
    kind: index ? 'BONUS' : 'ADVANCE',
    effectiveDate: shopToday(),
    amountCents,
    description: 'Paid before the holiday, as agreed with the owner',
  }));
}

function orderDetail() {
  return {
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
  };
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
  testWithWideLetters(
    `PhoneBar_OnEveryOwnerPage_FitsAndSaysWhereTheOwnerIs, ${phone.width}`,
    { tag: '@browsers' },
    async ({ page }) => {
      // Fifteen pages take most of the usual 30 seconds on a slow computer.
      test.slow();
      await page.setViewportSize(phone);
      for (const [route, item, name] of PAGES) {
        await page.goto(route);
        await expect(page.locator('main h1').first(), route).toBeVisible();
        expect(
          await bar(page).evaluate((part) => part.scrollWidth - part.clientWidth),
          route,
        ).toBeLessThanOrEqual(0);
        // Fonts differ by a few pixels, so the narrowest bar leaves some room.
        const room = await bar(page).evaluate((part) => {
          const { width } = part.getBoundingClientRect();
          part.style.flex = '0 0 min-content';
          const least = part.getBoundingClientRect().width;
          part.style.flex = '';
          return width - least;
        });
        expect(room, `${route}, room to spare`).toBeGreaterThanOrEqual(6);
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

  testWithWideLetters(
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

testWithWideLetters(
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

testWithWideLetters('Adjustments_OnAPhone_ShowTheAmountWithItsButtons', {}, async ({ page }) => {
  await answer(page, /\/compensation\/adjustments/, adjustments());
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

testWithWideLetters(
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
    await expect(direction).toHaveValue('desc');
    await direction.selectOption({ label: 'Smallest first' });
    await expect(page).toHaveURL(/direction=asc/);
    await direction.selectOption({ label: 'Largest first' });
    await expect(page).toHaveURL(/sort=total&direction=desc|direction=desc&sort=total/);
    await expect(
      page.getByRole('columnheader', { name: 'Order total' }),
    ).toHaveAttribute('aria-sort', 'descending');
    // The headings are not drawn, so the keyboard does not stop on them.
    await expect(table.locator('thead button')).toHaveCount(0);
  },
);

test('OrderItems_OnAPhone_ShowThePrice', async ({ page }) => {
  await answer(page, /\/reporting\/order-history\/made-up-2/, orderDetail());
  await page.goto('/order-history/made-up-2');
  const table = page.getByRole('table', { name: 'Order items' });
  await expect(table.getByText('₱1,234,567.00')).toBeVisible();
  expect(await cutWords(table)).toEqual([]);
  expect(await swipes(page)).toEqual([]);
});

testWithWideLetters(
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

testWithWideLetters(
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

/** Text under 14px on the screen, with the headings that the cards draw. */
async function smallText(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const small = new Set<string>();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = walker.currentNode;
      const parent = text.parentElement!;
      if (!text.textContent!.trim()) continue;
      if (parent.closest('.sr-only, thead, script, style, option')) continue;
      const range = document.createRange();
      range.selectNodeContents(text);
      if (!range.getBoundingClientRect().width) continue;
      if (Number.parseFloat(getComputedStyle(parent).fontSize) < 14)
        small.add(text.textContent!.trim());
    }
    for (const cell of document.querySelectorAll<HTMLElement>(
      '.is-stacked [data-label]',
    )) {
      const heading = getComputedStyle(cell, '::before');
      if (heading.content !== 'none' && Number.parseFloat(heading.fontSize) < 14)
        small.add(cell.dataset.label!);
    }
    return [...small];
  });
}

test(
  'OwnerPages_OnAPhone_HaveNoTextUnder14',
  { tag: '@browsers' },
  async ({ page }) => {
    // Twenty pages: see PhoneBar_OnEveryOwnerPage.
    test.slow();
    await answer(page, /\/compensation\/entries/, payEntries());
    await answer(page, /\/reporting\/order-history\?/, orderList());
    for (const route of [
      ...PAGES.map(([address]) => address),
      '/inventory?tab=categories',
      '/inventory/items/new',
      '/compensation?tab=adjustments',
      '/compensation?tab=payslips',
      '/journal?tab=bulk',
    ]) {
      await page.goto(route);
      await expect(page.locator('main h1').first(), route).toBeVisible();
      await expect(page.locator('main .spinner'), route).toHaveCount(0);
      expect(await smallText(page), route).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
        PHONES[0].width,
      );
    }
    await page.goto('/compensation');
    await page.getByRole('button', { name: 'Add daily record' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(await smallText(page), 'a window').toEqual([]);
  },
);

for (const [from, to] of [
  ['phone', 'wide'],
  ['wide', 'phone'],
] as const) {
  test(
    `SignOut_WhenTheScreenTurns_KeepsTheRequestAndItsMessage, ${from} to ${to}`,
    { tag: '@browsers' },
    async ({ page }) => {
      const sizes = { phone: PHONES[1], wide: { width: 844, height: 600 } };
      let sent = 0;
      let refuse = () => {};
      await page.route('**/auth/logout', async (route) => {
        sent += 1;
        await new Promise<void>((resolve) => (refuse = resolve));
        await route.abort();
      });
      await page.setViewportSize(sizes[from]);
      if (from === 'phone') await menuButton(page).click();
      await page.getByRole('button', { name: 'Sign out' }).click();
      const waiting = page.getByRole('button', { name: 'Signing out' });
      await expect(waiting).toBeVisible();

      await page.setViewportSize(sizes[to]);
      await expect(bar(page).getByRole('link')).toHaveCount(to === 'phone' ? 3 : 12);
      await expect(waiting).toBeDisabled();
      refuse();
      const message = page.getByRole('alert').filter({ hasText: 'Sign out failed' });
      await expect(message).toBeVisible();
      await expectInSight(message, 'the message');
      await expect(page.getByRole('button', { name: 'Sign out' })).toBeEnabled();
      expect(sent).toBe(1);
      if (to === 'wide') return;
      await page.keyboard.press('Escape');
      await expect(menu(page)).toHaveCount(0);
      await expect(menuButton(page)).toBeFocused();
    },
  );
}

test(
  'KeyboardFocus_OnAPhone_NeverGoesBehindTheBar',
  { tag: '@browsers' },
  async ({ page, browserName }) => {
    await page.goto('/catalog/products/new');
    await page.getByLabel(/^Product name/).focus();
    const top = (await page.locator('.admin-sidebar').boundingBox())!.y;
    // Safari's Tab leaves out links and buttons without Option.
    const next = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
    let checked = 0;
    for (; checked < 40; checked += 1) {
      await page.keyboard.press(next);
      const name = await page.evaluate(() => {
        const part = document.activeElement;
        return part?.closest('main') ? part.outerHTML.slice(0, 80) : null;
      });
      if (!name) break;
      // Safari scrolls a moment later. The ring is 3px, and stands 2px away.
      await expect
        .poll(
          () =>
            page.evaluate(
              () => document.activeElement!.getBoundingClientRect().bottom + 5,
            ),
          { message: name, timeout: 2000 },
        )
        .toBeLessThanOrEqual(top);
    }
    expect(checked).toBeGreaterThan(5);
  },
);

test('VoidOrder_OnAPhone_KeepsItsOwnWidth', async ({ page }) => {
  await answer(page, /\/reporting\/order-history\/made-up-2/, orderDetail());
  await page.goto('/order-history/made-up-2');
  const button = page.getByRole('button', { name: 'Void order' });
  await expect(button).toBeVisible();
  expect((await button.boundingBox())!.width).toBeLessThan(140);
});

for (const [name, url, tab, body] of [
  ['record', /\/compensation\/entries/, '', payEntries()],
  ['adjustment', /\/compensation\/adjustments/, '?tab=adjustments', adjustments()],
] as const) {
  test(`DeletedPay_OnAPhone_GivesTheFocusToTheMessage, ${name}`, async ({ page }) => {
    await answer(page, url, body);
    await page.route(url, (route) =>
      route.request().method() === 'DELETE'
        ? route.fulfill({
            status: 204,
            headers: {
              'access-control-allow-origin': new URL(page.url()).origin,
              'access-control-allow-credentials': 'true',
            },
          })
        : route.fallback(),
    );
    await page.goto(`/compensation${tab}`);
    await page.getByRole('button', { name: /^Delete/ }).first().click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: /^Delete/ })
      .click();
    const message = page.locator('main .ui-notice').filter({ hasText: 'deleted' });
    await expect(message).toBeFocused();
  });
}

testWithWideLetters(
  'EditShift_OnAPhone_KeepsCancelBesideUpdate',
  { tag: '@browsers' },
  async ({ page }) => {
    await page.route(/\/scheduling\/weeks\/[\d-]+$/, (route) =>
      route.fulfill({
        json: scheduleWeek(route.request().url().slice(-10)),
        headers: {
          'access-control-allow-origin': new URL(page.url()).origin,
          'access-control-allow-credentials': 'true',
        },
      }),
    );
    for (const width of [360, 390]) {
      await page.setViewportSize({ width, height: 780 });
      await page.goto('/schedule');
      await page.getByRole('button', { name: /^Ana, / }).click();
      const shift = page.getByRole('dialog');
      const box = async (name: string) =>
        (await shift.getByRole('button', { name, exact: true }).boundingBox())!;
      const dayOff = await box('Set day off');
      const cancel = await box('Cancel');
      const update = await box('Update shift');
      expect(cancel.y).toBeGreaterThanOrEqual(dayOff.y + dayOff.height);
      expect(Math.abs(cancel.y - update.y)).toBeLessThan(1);
      expect(update.x).toBeGreaterThanOrEqual(cancel.x + cancel.width);
      expect(update.x + update.width).toBeLessThanOrEqual(width);
    }
  },
);

testWithWideLetters('SortWords_OnAPhone_ShowWhole', {}, async ({ page }) => {
  await answer(page, /\/reporting\/order-history/, orderList());
  await answer(page, /\/catalog\/products\?/, products());
  await answer(page, /\/staff\?/, staffMembers());
  for (const [route, column, words] of [
    ['/order-history', 'Business day', ['Oldest first', 'Newest first']],
    ['/order-history', 'Order no.', ['Oldest first', 'Newest first']],
    ['/order-history', 'Status', ['Parked first', 'Void first']],
    ['/order-history', 'Order total', ['Smallest first', 'Largest first']],
    ['/order-history', 'Completed', ['Oldest first', 'Newest first']],
    ['/catalog/products', 'Category', ['Menu order', 'Reversed']],
    ['/catalog/products', 'Product name', ['A to Z', 'Z to A']],
    ['/catalog/products', 'On the menu', ['Active first', 'Inactive first']],
    ['/staff', 'Name', ['A to Z', 'Z to A']],
    ['/staff', 'Status', ['Inactive first', 'Active first']],
  ] as const) {
    if (!page.url().endsWith(route)) await page.goto(route);
    const order = page.getByLabel('Direction');
    await page.getByLabel('Sort by').selectOption({ label: column });
    await expect(order.locator('option')).toHaveText([...words]);
    for (const label of words) {
      await order.selectOption({ label });
      for (const list of [order, page.getByLabel('Sort by')])
        expect(
          await list.evaluate((part: HTMLSelectElement) => {
            const style = getComputedStyle(part);
            const text = document.createElement('span');
            text.textContent = part.selectedOptions[0]!.text;
            text.style.cssText = `position: fixed; white-space: pre; font: ${style.font}`;
            document.body.append(text);
            const { width } = text.getBoundingClientRect();
            text.remove();
            return (
              part.clientWidth -
              Number.parseFloat(style.paddingLeft) -
              Number.parseFloat(style.paddingRight) -
              width
            );
          }),
          `${column}, ${label}`,
        ).toBeGreaterThanOrEqual(0);
    }
    if (route === '/order-history') await page.goto('/order-history');
  }
});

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
