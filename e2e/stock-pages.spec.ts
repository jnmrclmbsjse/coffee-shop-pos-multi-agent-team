import { expect, test, type ElementHandle, type Locator, type Page } from '@playwright/test';
import {
  openBusinessDay,
  readStockMovements,
  resetInventoryOperations,
  seedInventoryItems,
  seedStaffMembers,
  type SeededItem,
} from './fixtures/inventory-operations';
import { chooseItem } from './fixtures/item-search';
import { runPrisma } from './fixtures/reporting-seed';

/**
 * Restock and Deliveries & wastage use the whole page, on the POS and for the
 * owner, and an item is found by typing.
 */

const STAFF_USERNAME = process.env.E2E_STAFF_USERNAME ?? 'staff';
const STAFF_PASSWORD = process.env.E2E_STAFF_PASSWORD ?? 'replace-before-seeding';
const ADMIN_USERNAME = process.env.E2E_ADMIN_USERNAME ?? 'admin';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? 'replace-before-seeding';
const TAG = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;

const DESKTOP = { width: 1440, height: 900 };
const IPAD = { width: 1180, height: 820 };
const IPAD_UPRIGHT = { width: 820, height: 1180 };
const PHONE = { width: 375, height: 812 };
const CUP = `QA Cup ${TAG}`;
/** Short, so that it fits in the field on a phone with every tag. */
const PACKED = `QA Oat ${TAG}`;
const LONG = `QA Coffee beans espresso blend dark roast one kilogram ${TAG}`;

let items: Record<string, SeededItem>;
let maya: string;

test.beforeAll(() => {
  const item = (name: string) => ({
    name,
    unit: 'pcs',
    countMethod: 'QUANTITY' as const,
    critical: false,
    par: null,
  });
  items = seedInventoryItems(TAG, {
    hotCup: item(CUP),
    coldCup: item(CUP),
    packed: item(PACKED),
    long: item(LONG),
    ...Object.fromEntries(
      Array.from({ length: 12 }, (_, index) => [
        `straw${index}`,
        item(`QA Straw ${String(index).padStart(2, '0')} ${TAG}`),
      ]),
    ),
  });
  runPrisma(`
    const category = await prisma.stockCategory.create({
      data: { name: 'QA Cold ${TAG}', sortWeight: 990101 },
    });
    await prisma.inventoryItem.update({
      where: { id: '${items.coldCup!.id}' },
      data: { categoryId: category.id },
    });
    await prisma.inventoryItem.update({
      where: { id: '${items.packed!.id}' },
      data: { unit: 'carton', baseUnit: 'ML', fullSize: 1000, packName: 'case', packSize: 12000 },
    });
  `);
  maya = seedStaffMembers({
    maya: { displayName: `Maya ${TAG}`, isActive: true },
  }).maya!.id;
});

test.beforeEach(() => {
  resetInventoryOperations();
  openBusinessDay(maya);
});

test.afterAll(() => {
  resetInventoryOperations();
  openBusinessDay(maya);
});

async function signInAsOwner(page: Page): Promise<void> {
  await page.goto('/sign-in');
  await page.locator('#username').fill(ADMIN_USERNAME);
  await page.locator('#password').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

async function signInAsStaff(page: Page): Promise<void> {
  await page.goto('/staff/sign-in');
  await page.getByRole('button', { name: 'Use Username and Password' }).click();
  await expect(page.locator('#staff-username')).toBeFocused();
  await page.locator('#staff-username').fill(STAFF_USERNAME);
  await page.locator('#staff-password').fill(STAFF_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/pos(\/order)?$/);
}

const form = (page: Page): Locator => page.locator('form.delivery-form');
const itemField = (page: Page): Locator =>
  form(page).getByRole('combobox', { name: 'Item' });
const boxOf = async (locator: Locator) => (await locator.boundingBox())!;

/** Both at one moment, because the page can still be moving to a new width. */
async function boxesOf(first: Locator, second: Locator) {
  const other = await second.elementHandle();
  return first.evaluate((element, next) => {
    const box = (part: Element) => {
      const { x, y, width, height } = part.getBoundingClientRect();
      return { x, y, width, height };
    };
    return [box(element), box(next!)] as const;
  }, other as ElementHandle<Element> | null);
}

async function expectNoSidewaysScroll(page: Page, label: string): Promise<void> {
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
    label,
  ).toBe(0);
}

/** Text of 16px, so an iPhone does not zoom, and 44px to tap. */
async function expectEasyToTap(area: Locator, label: string): Promise<void> {
  const small = await area.evaluate((root) =>
    [
      ...root.querySelectorAll<HTMLElement>(
        'button, label:has(input[type="radio"]), input:not([type="radio"]), select, [role="option"]',
      ),
    ]
      .filter((element) => element.checkVisibility())
      .filter((element) => {
        // The box around the search field owns its height.
        const box = (
          element.closest('.ui-search') && element.matches('input')
            ? element.closest('.ui-search')!
            : element
        ).getBoundingClientRect();
        const isField = element.matches('input, select');
        return (
          Math.round(box.height) < 44 ||
          (isField && Number.parseFloat(getComputedStyle(element).fontSize) < 16)
        );
      })
      .map((element) => element.outerHTML.slice(0, 120)),
  );
  expect(small, label).toEqual([]);
}

for (const [who, path, signIn] of [
  ['staff', '/pos/movements', signInAsStaff],
  ['the owner', '/deliveries', signInAsOwner],
] as const) {
  test(`Deliveries_AtEachWidth_UsesTheRoom for ${who}`, async ({ page }) => {
    // The page slides in when it opens, so its places would still move.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await signIn(page);
    await page.goto(path);
    await expect(itemField(page)).toBeEnabled();
    await chooseItem(form(page), PACKED);
    await form(page).getByLabel(/^How many cases/).fill('2');
    await expect(form(page).locator('.delivery-total')).toContainText(
      '2 cases of 12 cartons = 24 cartons',
    );
    for (const size of [DESKTOP, IPAD, IPAD_UPRIGHT, PHONE]) {
      const label = `${who} at ${size.width}`;
      await page.setViewportSize(size);
      await expectNoSidewaysScroll(page, label);
      const [entry, today] = await boxesOf(
        form(page),
        page.locator('.delivery-today'),
      );
      if (size.width >= IPAD.width) {
        expect(today.x, label).toBeGreaterThan(entry.x + entry.width);
        expect(Math.round(today.y), label).toBe(Math.round(entry.y));
        expect(size.width - today.x - today.width, label).toBeLessThanOrEqual(32);
      } else {
        expect(today.y, label).toBeGreaterThan(entry.y + entry.height);
        expect(Math.round(today.x), label).toBe(Math.round(entry.x));
      }
      if (size === PHONE) await expectEasyToTap(form(page), label);
      if (size === IPAD) {
        const save = await boxOf(form(page).locator('button[type="submit"]'));
        expect(save.y + save.height, label).toBeLessThanOrEqual(size.height);
      }
    }
  });

  test(`LongItem_WhenChosen_IsShownInFull for ${who}`, async ({ page }) => {
    await page.setViewportSize(PHONE);
    await signIn(page);
    await page.goto(path);
    const whole = form(page).locator('.ui-search-label');
    await chooseItem(form(page), LONG);
    await expect(whole).toHaveText(LONG);
    await expectNoSidewaysScroll(page, who);
    await chooseItem(form(page), PACKED);
    await expect(whole).toHaveCount(0);
  });

  test(`ItemList_WhenOpen_FitsTheScreen for ${who}`, async ({ page }) => {
    await signIn(page);
    for (const size of [PHONE, IPAD_UPRIGHT]) {
      const label = `${who} at ${size.width}`;
      await page.setViewportSize(size);
      await page.goto(path);
      await itemField(page).click();
      await itemField(page).fill(`straw ${TAG}`);
      const rows = page.locator('.ui-search-popup').getByRole('option');
      await expect(rows).toHaveCount(12);
      await expectNoSidewaysScroll(page, label);
      await expectEasyToTap(page.locator('.ui-search-popup'), label);
      const popup = await boxOf(page.locator('.ui-search-popup'));
      expect(popup.height, label).toBeGreaterThanOrEqual(4 * 44);
      expect(popup.y, label).toBeGreaterThanOrEqual(0);
      expect(popup.y + popup.height, label).toBeLessThanOrEqual(size.height);

      await rows.last().click();
      await expect(itemField(page)).toHaveValue(items.straw11!.name);
      await expect(itemField(page)).toHaveAttribute('aria-expanded', 'false');
    }
  });
}

test.describe('by touch', () => {
  test.use({ hasTouch: true, viewport: PHONE });

  test('ItemRow_DoubleTapped_KeepsTheType', async ({ page }) => {
    await signInAsStaff(page);
    await page.goto('/pos/movements');
    await itemField(page).tap();
    await itemField(page).fill(`straw ${TAG}`);
    const wastage = await boxOf(page.getByText('Wastage', { exact: true }).first());
    const x = wastage.x + wastage.width / 2;
    const y = wastage.y + wastage.height / 2;
    const under = await page.evaluate(
      ([left, top]) =>
        document.elementFromPoint(left!, top!)?.closest('[role="option"]')
          ?.textContent,
      [x, y],
    );
    expect(under).toContain('QA Straw');

    await page.touchscreen.tap(x, y);
    await page.touchscreen.tap(x, y);
    await expect(itemField(page)).toHaveValue(/^QA Straw/);
    await expect(page.getByRole('radio', { name: 'Delivery' })).toBeChecked();
  });

  test('the owner records wastage of one of two items with the same name', async ({
    page,
  }) => {
    await signInAsOwner(page);
    await page.goto('/deliveries');
    await itemField(page).tap();
    await itemField(page).fill(CUP);
    await expect(page.locator('.ui-search-popup').getByRole('option')).toHaveCount(2);
    await page.locator('.ui-search-popup').getByRole('option', { name: `QA Cold ${TAG}` }).tap();
    await expect(itemField(page)).toHaveValue(`${CUP} (QA Cold ${TAG})`);

    await form(page).getByText('Wastage', { exact: true }).tap();
    await form(page).getByText('Total amount', { exact: true }).tap();
    await form(page).getByLabel('Amount (pieces)').fill('15');
    await form(page).getByRole('button', { name: 'Save wastage' }).tap();

    await expect(page.getByText(`15 pieces of ${CUP} (QA Cold ${TAG}).`)).toBeVisible();
    await expect(page.locator('.delivery-today .delivery-entry')).toContainText(
      `${CUP} (QA Cold ${TAG})`,
    );
    await expect(itemField(page)).toBeFocused();
    await expect(page.locator('.delivery-message')).toBeInViewport();
    expect(readStockMovements()).toEqual([
      expect.objectContaining({
        inventoryItemId: items.coldCup!.id,
        type: 'WASTAGE',
        quantity: 15,
      }),
    ]);
  });

  test('StaffMessage_AfterASaveOrAnError_IsInView', async ({ page }) => {
    await signInAsStaff(page);
    await page.goto('/pos/movements');
    const record = form(page).getByRole('button', { name: 'Record movement' });
    await chooseItem(form(page), PACKED);
    await record.tap();
    await expect(form(page).getByText('Enter 1 or more.')).toBeInViewport({ ratio: 1 });

    await form(page).getByLabel(/^How many cases/).fill('2');
    await record.tap();
    await expect(form(page).getByText(/^Movement recorded/)).toBeInViewport({ ratio: 1 });
  });
});

/** Long lists, whatever the last count in the database holds. */
async function showLongRestock(page: Page): Promise<void> {
  const row = (name: string, index: number, more: object) => ({
    inventoryItemId: `${name}-${index}`,
    itemName: `${name} ${index}`,
    critical: false,
    countMethod: 'QUANTITY',
    quantity: 2,
    level: null,
    storageQuarters: 400,
    unit: 'pcs',
    countedOn: '2026-12-27',
    countedPhase: 'close',
    refill: null,
    buy: null,
    reason: null,
    par: 50,
    parLevel: null,
    status: 'LOW',
    notes: null,
    ...more,
  });
  const task = { quantity: 48, unit: 'ITEM', status: 'LOW' };
  const rows = Array.from({ length: 14 }, (_, index) => [
    row('Refill item', index, { refill: task }),
    row('Buy item', index, { buy: task }),
    row('Half counted item', index, { reason: 'HALF_COUNTED', storageQuarters: null }),
  ]).flat();
  await page.route(
    (url) => ['/inventory/restock', '/inventory/buy-list'].includes(url.pathname),
    async (route) => {
      const response = await route.fetch();
      const today = (await response.json()) as object;
      await route.fulfill({
        response,
        json: {
          ...today,
          hasCount: true,
          selectedPhase: 'close',
          selectedCountId: 'count',
          selectedCountRecordedAt: '2026-12-27T11:09:00.000Z',
          rows,
        },
      });
    },
  );
}

test('RestockLink_WhenTapped_ShowsItsHeading', async ({ page }) => {
  await signInAsStaff(page);
  await showLongRestock(page);
  for (const [size, links] of [
    // Refill and Buy are at the top there, and one link alone says nothing.
    [IPAD, []],
    [PHONE, ['Refill', 'Buy', 'Cannot tell']],
  ] as const) {
    await page.setViewportSize(size);
    await page.goto('/pos/restock');
    await expect(page.getByRole('region', { name: /^Cannot tell/ })).toBeVisible();
    const nav = page.locator('.restock-links a:visible');
    await expect(nav).toHaveText(links.map((link) => new RegExp(`^${link}`)));
    for (const link of links) {
      await nav.filter({ hasText: link }).click();
      const heading = page.locator('main h2:focus');
      await expect(heading).toBeVisible();
      await expect(heading).toBeInViewport({ ratio: 1 });
      const header = await boxOf(page.locator('header').first());
      const place = await boxOf(heading);
      expect(place.y, `${link} at ${size.width}`).toBeGreaterThanOrEqual(
        header.y + header.height,
      );
    }
  }
});

for (const [who, path, signIn] of [
  ['staff', '/pos/movements', signInAsStaff],
  ['staff', '/pos/restock', signInAsStaff],
  ['the owner', '/deliveries', signInAsOwner],
  ['the owner', '/buy-list', signInAsOwner],
] as const) {
  test(`OldList_AtEachWidth_KeepsAGapBeforeTryAgain on ${path} for ${who}`, async ({
    page,
  }) => {
    await page.clock.install();
    await signIn(page);
    await showLongRestock(page);
    await page.goto(path);
    await expect(
      path.endsWith('s') ? form(page) : page.getByText('Buy item 0').first(),
    ).toBeVisible();
    await page.route(/\/inventory\//, (route) => route.abort());
    await page.clock.fastForward(61_000);
    await page.evaluate(() =>
      document.dispatchEvent(new Event('visibilitychange')),
    );
    const notice = page
      .getByRole('alert')
      .filter({ hasText: 'could not be loaded again' });
    const button = notice.getByRole('button', { name: 'Try again' });
    for (const size of [DESKTOP, IPAD, IPAD_UPRIGHT, PHONE]) {
      const label = `${path} at ${size.width}`;
      await page.setViewportSize(size);
      await expect(button).toBeVisible();
      const [words, box] = await boxesOf(
        notice.getByText(/could not be loaded again/),
        button,
      );
      const isBelow = box.y >= words.y + words.height;
      const gap = isBelow
        ? box.y - words.y - words.height
        : box.x - words.x - words.width;
      // The browser can say 7.99998 for 8.
      expect(Math.round(gap * 10) / 10, label).toBeGreaterThanOrEqual(8);
      if (isBelow) expect(Math.round(box.x), label).toBe(Math.round(words.x));
      await expectNoSidewaysScroll(page, label);
    }
  });
}

test('Restock_AtEachWidth_UsesTheRoom', async ({ page }) => {
  // The page slides in when it opens, so its places would still move.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await signInAsStaff(page);
  await showLongRestock(page);
  await page.goto('/pos/restock');
  const part = (name: RegExp) => page.getByRole('region', { name });
  for (const size of [DESKTOP, IPAD, IPAD_UPRIGHT, PHONE]) {
    const label = `Restock at ${size.width}`;
    await page.setViewportSize(size);
    await expect(part(/^Buy/)).toBeVisible();
    await expectNoSidewaysScroll(page, label);
    const refill = await boxOf(part(/^Refill/));
    const buy = await boxOf(part(/^Buy/));
    if (size === PHONE) {
      expect(buy.y, label).toBeGreaterThan(refill.y + refill.height);
    } else {
      expect(Math.round(buy.y), label).toBe(Math.round(refill.y));
      expect(size.width - buy.x - buy.width, label).toBeLessThanOrEqual(32);
    }
  }
});
