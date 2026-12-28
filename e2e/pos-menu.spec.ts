import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  openBusinessDayDirect,
  resetBusinessDayWorld,
  seedStaffMembers,
  type SeededStaff,
} from './fixtures/business-day';
import {
  choosePosScreen,
  headerDay,
  openPosMenu,
  posMenu,
  posMenuButton,
} from './fixtures/pos-menu';
import { shopToday } from './fixtures/reporting-seed';

const STAFF_USERNAME = process.env.E2E_STAFF_USERNAME ?? 'staff';
const STAFF_PASSWORD = process.env.E2E_STAFF_PASSWORD ?? 'replace-before-seeding';

/** Menu link, address, and the title of the screen it opens. */
const SCREENS = [
  ['Take Order', '/pos/order', 'Take order', false],
  ['Order History', '/pos/orders', 'Order History', false],
  ['Opening', '/pos/opening', 'Opening count', true],
  ['Closing', '/pos/closing', 'Closing count', true],
  ['Restock', '/pos/restock', 'Restock', false],
  ['Deliveries & Wastage', '/pos/movements', 'Deliveries & wastage', true],
  ['Cash & Expenses', '/pos/cash', 'Cash & Expenses', true],
  ['Open Day', '/pos/open', 'Open business day', false],
  ['Close Day', '/pos/close', 'Close business day', false],
] as const;

const IPAD_SIZES = [
  { width: 1180, height: 734 },
  { width: 820, height: 1106 },
];

let staff: Record<string, SeededStaff>;

test.describe.configure({ mode: 'serial' });

test.beforeAll(() => {
  staff = seedStaffMembers({
    lead: { displayName: `QA Menu Lead ${Date.now()}`, isActive: true },
  });
});

test.beforeEach(async ({ page }) => {
  resetBusinessDayWorld();
  await page.goto('/staff/sign-in');
  await page.getByRole('button', { name: 'Use Username and Password' }).click();
  await expect(page.locator('#staff-username')).toBeFocused();
  await page.locator('#staff-username').fill(STAFF_USERNAME);
  await page.locator('#staff-password').fill(STAFF_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(posMenuButton(page)).toBeVisible();
});

function openDay() {
  openBusinessDayDirect({
    businessDate: shopToday(),
    dayType: 'NORMAL',
    openingFloatCents: 100_000,
    openedByStaffMemberId: staff.lead.id,
  });
}

function dayContext(page: Page) {
  return page.getByLabel('Business day context');
}

async function expectScreen(page: Page, path: string, title: string) {
  expect(new URL(page.url()).pathname).toBe(path);
  await expect(
    page
      .locator('header.staff-workspace-header')
      .getByRole('heading', { name: title, level: 1, exact: true }),
  ).toBeVisible();
}

test('J2: a shift lead reaches every screen from Menu, before and after the day opens', async ({
  page,
}) => {
  await page.setViewportSize(IPAD_SIZES[0]!);
  await expect(dayContext(page)).toContainText('No business day open');
  for (const [label, path, title, needsDay] of SCREENS) {
    if (needsDay) continue;
    await choosePosScreen(page, label);
    await expectScreen(page, path, title);
  }

  openDay();
  await page.reload();
  await expect(dayContext(page)).toContainText(headerDay(shopToday()));
  for (const [label, path, title] of SCREENS) {
    await choosePosScreen(page, label);
    await expectScreen(page, path, title);
    const menu = await openPosMenu(page);
    await expect(menu.locator('[aria-current="page"]')).toHaveText(label);
  }
});

test('PosMenu_WhenDayIsClosed_BlocksDayLinks', async ({ page }) => {
  await expect(dayContext(page)).toContainText('No business day open');
  const menu = await openPosMenu(page);
  await expect(
    menu.getByText('No business day open. Locked screens need an open day.'),
  ).toBeVisible();

  for (const [label, , , needsDay] of SCREENS) {
    if (!needsDay) continue;
    const link = menu.getByRole('link', {
      name: `${label}, unavailable until a business day is open`,
    });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute('aria-disabled', 'true');
    await link.click({ force: true });
    await expect(menu).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/pos/order');
  }
});

test('PosMenu_WhenTheFilterInTheAddressChanges_StaysOpen', async ({ page }) => {
  openDay();
  await page.route('**/trading-day?*', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    await route.continue();
  });
  await page.goto('/pos/orders');
  await openPosMenu(page);
  await expect(page).toHaveURL(/\?day=/);
  await expect(posMenu(page)).toBeVisible();

  await choosePosScreen(page, 'Take Order');
  await openPosMenu(page);
  await page.goBack();
  await expect(posMenu(page)).toHaveCount(0);
});

test('PosHeader_WithADayStatus_IsOneRowOf64Pixels', async ({ page }) => {
  const header = page.locator('header.staff-workspace-header');
  const expectOneRow = async (what: string) => {
    const parts = await header.evaluate((element) => ({
      height: element.getBoundingClientRect().height,
      outside: Array.from(element.querySelectorAll('h1, button, strong, img'))
        .filter((part) => {
          const box = part.getBoundingClientRect();
          return box.top < 0 || box.bottom > 64 || box.right > innerWidth;
        })
        .map((part) => part.textContent),
      sideways: document.documentElement.scrollWidth > innerWidth,
    }));
    expect(parts, what).toEqual({ height: 64, outside: [], sideways: false });
  };

  for (const size of IPAD_SIZES) {
    await page.setViewportSize(size);
    await page.goto('/pos/movements');
    await expect(dayContext(page)).toContainText('No business day open');
    await expectOneRow(`no open day at ${size.width}px`);
  }

  openDay();
  for (const size of IPAD_SIZES) {
    await page.setViewportSize(size);
    for (const [, path, title] of SCREENS) {
      await page.goto(path);
      await expect(header.getByRole('heading', { name: title })).toBeVisible();
      await expect(dayContext(page)).toContainText('Normal day');
      await expectOneRow(`${path} at ${size.width}px`);
    }
  }

  await page.route('**/trading-day/current', (route) => route.abort());
  await page.route('**/active-cashier*', (route) => route.abort());
  for (const size of IPAD_SIZES) {
    await page.setViewportSize(size);
    await page.goto('/pos/movements');
    await expect(dayContext(page)).toContainText('Business day unavailable');
    await expect(
      header.getByRole('button', { name: 'Refresh cashier' }),
    ).toBeVisible();
    await expect(
      dayContext(page).getByRole('button', { name: 'Try again' }),
    ).toBeVisible();
    const what = `connection errors at ${size.width}px`;
    if (size.width > 900) {
      await expectOneRow(what);
      continue;
    }
    const cut = await header.evaluate((element) => ({
      height: element.getBoundingClientRect().height,
      text: Array.from(element.querySelectorAll('h1, .cashier-indicator > span'))
        .filter((part) => part.scrollWidth > part.clientWidth)
        .map((part) => part.textContent),
      sideways: document.documentElement.scrollWidth > innerWidth,
    }));
    expect(cut, what).toEqual({ height: 121, text: [], sideways: false });
  }
});

test('PosHeader_WhenTheCashierIsLost_ShowsTheWholeNotice', async ({ page }) => {
  openDay();
  let cashier: { id: string; displayName: string } | null = null;
  await page.route('**/active-cashier*', (route) => route.fulfill({ json: { cashier } }));
  const notice = page.locator('.cashier-notice');
  for (const size of [...IPAD_SIZES, { width: 390, height: 844 }]) {
    cashier = { id: staff.lead.id, displayName: 'Maria Clara Sample' };
    await page.setViewportSize(size);
    await page.goto('/pos/order');
    await expect(page.getByRole('button', { name: 'Cashier: Maria Clara Sample' })).toBeVisible();
    await expect(notice).toBeEmpty();
    // The PIN was changed on another device while this till slept.
    cashier = null;
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(notice).toHaveText(
      'Choose the cashier again. If the PIN was changed, enter the new one.',
    );
    const layout = await page.locator('header.staff-workspace-header').evaluate((header) => {
      const frame = header.getBoundingClientRect();
      const parts = Array.from(
        header.querySelectorAll('h1, .cashier-notice, .cashier-indicator > span, button'),
      );
      return {
        cut: parts.filter((part) => part.scrollWidth > part.clientWidth + 1).map((part) => part.textContent),
        outside: parts
          .filter((part) => {
            const box = part.getBoundingClientRect();
            return box.top < frame.top || box.bottom > frame.bottom || box.right > innerWidth;
          })
          .map((part) => part.textContent),
        sideways: document.documentElement.scrollWidth > innerWidth,
      };
    });
    expect(layout, `at ${size.width}px`).toEqual({ cut: [], outside: [], sideways: false });
    if (size.width !== 820) continue;
    // Upright, the message is the only thing below the first row.
    const middle = async (part: Locator) => {
      const box = (await part.boundingBox())!;
      return Math.round(box.y + box.height / 2);
    };
    const header = page.locator('header.staff-workspace-header');
    const row = await middle(header.getByRole('button', { name: 'Menu' }));
    for (const part of [
      header.getByRole('heading', { level: 1 }),
      header.locator('.cashier-indicator'),
      header.locator('.staff-workspace-day-context'),
    ]) {
      expect(Math.abs((await middle(part)) - row)).toBeLessThanOrEqual(2);
    }
    expect(await middle(notice)).toBeGreaterThan(row + 20);
  }
});

test('PosHeader_OnAPhone_ShowsTheCashierName', async ({ page }) => {
  openDay();
  await page.route('**/active-cashier*', (route) =>
    route.fulfill({ json: { cashier: { id: staff.lead.id, displayName: 'Maria Clara Sample' } } }),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/pos/order');
  const name = page.getByRole('button', { name: 'Cashier: Maria Clara Sample' }).locator('strong');
  await expect(name).toBeVisible();
  const text = name.locator('..');
  expect(
    await text.evaluate((part) => ({
      cutAtTheSide: part.scrollWidth > part.clientWidth,
      cutBelow: part.scrollHeight > part.clientHeight + 1,
    })),
  ).toEqual({ cutAtTheSide: false, cutBelow: false });
});

test('CashierNotice_OnBothIpadSizes_IsReadInFull', async ({ page }) => {
  openDay();
  let cashier: { id: string; displayName: string } | null = null;
  await page.route('**/sales/active-cashier?*', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { cashier } });
  });
  const header = page.locator('header.staff-workspace-header');
  const notice = header.getByText(
    'Choose the cashier again. If the PIN was changed, enter the new one.',
  );

  for (const size of IPAD_SIZES) {
    await page.setViewportSize(size);
    cashier = { id: staff.lead.id, displayName: staff.lead.displayName };
    // The longest title of the POS.
    await page.goto('/pos/movements');
    await expect(page.locator('.cashier-indicator')).toContainText(cashier.displayName);
    await expect(notice).toHaveCount(0);

    // The PIN was changed on another device while this tablet slept.
    cashier = null;
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(notice).toBeVisible();
    await expect(page.locator('.cashier-indicator')).toContainText('No cashier selected');

    const layout = await header.evaluate((element) => {
      const own = element.getBoundingClientRect();
      return {
        isOneRow: own.height === 64,
        cut: Array.from(element.querySelectorAll('h1, .cashier-notice, .cashier-indicator > span'))
          .filter((part) => part.scrollWidth > part.clientWidth)
          .map((part) => part.textContent),
        outside: Array.from(element.querySelectorAll('h1, button, .cashier-notice'))
          .filter((part) => {
            const box = part.getBoundingClientRect();
            return box.top < own.top || box.bottom > own.bottom || box.right > innerWidth;
          })
          .map((part) => part.textContent),
        sideways: document.documentElement.scrollWidth > innerWidth,
      };
    });
    expect(layout, `the notice at ${size.width}px`).toEqual({
      isOneRow: size.width > 900,
      cut: [],
      outside: [],
      sideways: false,
    });
  }
});
