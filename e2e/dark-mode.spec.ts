import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { openBusinessDayDirect, seedStockCount } from './fixtures/business-day';
import {
  closeOpenBusinessDays,
  resetInventoryOperations,
  seedInventoryItems,
} from './fixtures/inventory-operations';
import { openPosMenu } from './fixtures/pos-menu';
import { runPrisma, shopToday } from './fixtures/reporting-seed';
import {
  openOrderDay,
  resetOrderWorld,
  seedOrderStaff,
  seedShopCategory,
} from './fixtures/take-order';
import { lookFirst } from './fixtures/tap-guard';
import {
  THEMES,
  expectTheme,
  faintParts,
  rememberTheme,
  showTheme,
  type Theme,
} from './fixtures/theme';

const RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 10_000)}`;
const API = process.env.E2E_API_URL ?? 'http://localhost:3000';

const POS_SCREENS = [
  'order',
  'orders',
  'opening',
  'closing',
  'restock',
  'movements',
  'cash',
  'open',
  'close',
];
const OWNER_SCREENS = [
  'dashboard',
  'order-history',
  'reports',
  'reports/expenses',
  'reports/daily-inventory',
  'catalog/categories',
  'catalog/products',
  'catalog/products/new',
  'inventory',
  'inventory/items/new',
  'buy-list',
  'deliveries',
  'staff',
  'schedule',
  'compensation',
  'journal',
];

let shop: ReturnType<typeof seedShopCategory>;
let opener: ReturnType<typeof seedOrderStaff>;

test.describe.configure({ mode: 'serial' });

test.beforeAll(() => {
  shop = seedShopCategory(RUN);
  opener = seedOrderStaff(`QA Theme Opener ${RUN}`);
  resetOrderWorld();
  openOrderDay({ businessDate: shopToday(), openedByStaffMemberId: opener.id });
});

// A drink with a recipe cannot be deleted, and the next file clears the drinks.
test.afterAll(() => {
  runPrisma(`
    const product = { category: { name: ${JSON.stringify(shop.categoryName)} } };
    await prisma.recipeVersion.deleteMany({ where: { recipeSave: { product } } });
    await prisma.recipeSave.deleteMany({ where: { product } });
  `);
});

async function signInAsStaff(page: Page): Promise<void> {
  await page.goto('/staff/sign-in');
  await page.getByRole('button', { name: 'Use Username and Password' }).click();
  await expect(page.locator('#staff-username')).toBeFocused();
  await page
    .locator('#staff-username')
    .fill(process.env.E2E_STAFF_USERNAME ?? 'staff');
  await page
    .locator('#staff-password')
    .fill(process.env.E2E_STAFF_PASSWORD ?? 'replace-before-seeding');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/pos(\/order)?$/);
}

async function signInAsAdmin(page: Page): Promise<void> {
  await page.goto('/sign-in');
  await page
    .locator('#username')
    .fill(process.env.E2E_ADMIN_USERNAME ?? 'admin');
  await page
    .locator('#password')
    .fill(process.env.E2E_ADMIN_PASSWORD ?? 'replace-before-seeding');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

/** Polled, because colours fade for a moment and lists arrive late. */
async function expectReadable(page: Page, theme: Theme, where: string) {
  await expectTheme(page, theme);
  await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
  // The light control borders are under 3:1: see UI-SPEC.md, "Dark mode".
  await expect
    .poll(() => faintParts(page, { edges: theme === 'dark' }), {
      message: `${where}, ${theme}`,
    })
    .toEqual([]);
}

const pageColour = (page: Page) =>
  page.evaluate(() => getComputedStyle(document.body).backgroundColor);

for (const theme of THEMES) {
  test(`PosScreens_CanBeRead, ${theme}`, async ({ page }) => {
    test.setTimeout(180_000);
    await rememberTheme(page, theme);
    await page.goto('/staff/sign-in');
    await expectReadable(page, theme, 'staff sign-in');
    await signInAsStaff(page);
    for (const screen of POS_SCREENS) {
      await page.goto(`/pos/${screen}`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expectReadable(page, theme, `/pos/${screen}`);
    }
    await openPosMenu(page);
    await expectReadable(page, theme, 'Menu');
  });

  test(`PaymentWindow_CanBeRead, ${theme}`, async ({ page }) => {
    await rememberTheme(page, theme);
    await signInAsStaff(page);
    await page.goto('/pos/order');
    await page.getByRole('button', { name: shop.categoryName }).click();
    await page
      .locator('.take-order-product')
      .first()
      .getByRole('button')
      .first()
      .click();
    await expectReadable(page, theme, 'an order with a drink');
    await page.getByRole('button', { name: /^Charge ₱[1-9]/ }).click();
    await page.getByLabel('Cash received (optional)').fill('1');
    await expectReadable(page, theme, 'payment, too little cash');
    await page.getByLabel('Cash received (optional)').fill('2000');
    await page.route('**/complete', (route) => route.abort(), { times: 1 });
    await lookFirst(page);
    await page.getByRole('button', { name: 'Complete cash payment' }).click();
    await expect(page.getByRole('alert')).toContainText(
      'It will not charge twice.',
    );
    await expectReadable(page, theme, 'payment without a reply');
    await page.route(/\/orders\/[0-9a-f-]{36}$/, (route) => route.abort(), {
      times: 1,
    });
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByText(/may already be paid/)).toBeVisible();
    await expectReadable(page, theme, 'the payment warning');
  });

  test(`OwnerScreens_CanBeRead, ${theme}`, async ({ page }) => {
    test.setTimeout(240_000);
    await rememberTheme(page, theme);
    await page.goto('/sign-in');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expectReadable(page, theme, 'owner sign-in with errors');
    await signInAsAdmin(page);
    for (const screen of OWNER_SCREENS) {
      await page.goto(`/${screen}`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expectReadable(page, theme, `/${screen}`);
    }
    await page.goto('/catalog/categories');
    await page.getByRole('button', { name: 'Create category' }).first().click();
    await page.getByRole('button', { name: 'Save category' }).click();
    await expectReadable(page, theme, 'category window with an error');
  });
}

test('ItemList_WhenOpen_CanBeReadAndStandsOut, dark', async ({ page }) => {
  const item = {
    unit: 'pcs',
    countMethod: 'QUANTITY',
    critical: false,
    par: null,
  } as const;
  seedInventoryItems(`${RUN}L`, {
    one: { ...item, name: `QA Theme Straw ${RUN}` },
    two: { ...item, name: `QA Theme Napkin ${RUN}` },
  });
  await rememberTheme(page, 'dark');
  await signInAsStaff(page);
  await page.goto('/pos/movements');
  await expectItemListReadable(page, 'Deliveries & wastage');
  await signInAsAdmin(page);
  await page.goto('/deliveries');
  await expectItemListReadable(page, 'Deliveries of the owner');
});

async function expectItemListReadable(page: Page, where: string) {
  // The history under the form has an Item field too, and can load first.
  const field = page.getByPlaceholder(/^(Choose an item|Select item)$/);
  await expect(field).toBeEnabled();
  await expectReadable(page, 'dark', `${where}, item list closed`);
  await field.click();
  const list = page.locator('.ui-search-popup').filter({ visible: true });
  await expect(list.getByRole('option').first()).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expectReadable(page, 'dark', `${where}, item list`);
  const [popup, box, shadow, line] = await list.evaluate((element) => {
    const channel = (colour: string) => {
      const context = new OffscreenCanvas(1, 1).getContext('2d')!;
      context.fillStyle = colour;
      context.fillRect(0, 0, 1, 1);
      return context.getImageData(0, 0, 1, 1).data[1]!;
    };
    const style = getComputedStyle(element);
    return [
      style.backgroundColor,
      getComputedStyle(element.closest('.ui-search')!).backgroundColor,
      style.boxShadow.replace(/( -?[\d.]+px)+.*$/, ''),
      getComputedStyle(element.querySelector('li + li')!).borderTopColor,
    ].map(channel);
  });
  expect(popup, 'the list is lighter than the panel').toBeGreaterThan(box!);
  expect(shadow, 'the shadow is dark').toBeLessThan(60);
  expect(line! - popup!, 'a line between the items').toBeGreaterThan(15);
  await field.fill('zz');
  await expectReadable(page, 'dark', `${where}, no item matches`);

  await field.fill('QA Theme');
  await list.getByRole('option').first().click();
  await field.click();
  const chosen = list.locator('[aria-selected="true"]');
  const other = list.locator('[aria-selected="false"]').first();
  await other.hover();
  await expectReadable(page, 'dark', `${where}, mouse on another item`);
  const [, listGreen] = await fillOf(list);
  expect((await fillOf(other))[1], 'item under the mouse').toBeGreaterThan(
    listGreen,
  );
  expect((await fillOf(chosen))[1], 'chosen item').toBeGreaterThan(listGreen);
  await chosen.hover();
  await expectReadable(page, 'dark', `${where}, mouse on the chosen item`);
  const [red, green] = await fillOf(chosen);
  expect(green - red, 'the chosen item stays green').toBeGreaterThan(12);
  await page.keyboard.press('Escape');
}

/** The red and the green of a fill. */
const fillOf = (part: Locator) =>
  part.evaluate((element) => {
    const context = new OffscreenCanvas(1, 1).getContext('2d')!;
    context.fillStyle = getComputedStyle(element).backgroundColor;
    context.fillRect(0, 0, 1, 1);
    const [red, green] = context.getImageData(0, 0, 1, 1).data;
    return [red!, green!] as const;
  });

test('IngredientGuide_CanBeRead, dark', async ({ page }) => {
  await rememberTheme(page, 'dark');
  await signInAsAdmin(page);
  await page.route('**/inventory/ingredient-guide?*', (route) =>
    route.fulfill({ json: ingredientGuide() }),
  );
  await page.goto('/reports/daily-inventory');
  const panel = page.getByRole('region', {
    name: 'Ingredients: expected and counted',
  });
  await expect(panel.getByRole('rowheader')).toHaveCount(4);
  for (const days of await panel.locator('summary').all()) await days.click();
  await expectReadable(page, 'dark', 'ingredients of one day');
  await page.route('**/inventory/ingredient-guide?*', (route) => route.abort());
  await page.reload();
  await expect(panel.getByRole('alert')).toBeVisible();
  await expectReadable(page, 'dark', 'ingredients not loaded');
});

/** Every mark and note of the panel. A real one needs a week of closed days. */
function ingredientGuide() {
  const days = [1, 2, 3, 4, 5, 6, 7].map((day) => ({
    businessDate: `2026-12-0${day}`,
    state: 'SAVED',
  }));
  const bottle = {
    unit: 'bottle',
    baseUnit: 'ML',
    fullSize: 330,
    packName: 'can',
    packSize: 330,
  };
  const amount = (ml: number, level: string) => ({
    parts: ml * 240,
    quantity: null,
    level,
    storageQuarters: 8,
    storageByPack: true,
  });
  const row = (itemName: string, gaps: number[], rest = {}) => ({
    inventoryItemId: itemName,
    itemName,
    ...bottle,
    expected: amount(935, 'THREE_QUARTERS'),
    counted: amount(825, 'HALF'),
    reason: null,
    drinks: [],
    state: 'COUNTED',
    missingPlace: null,
    gapParts: gaps.at(-1)! * 240,
    isGap: Math.abs(gaps.at(-1)!) > 50,
    startedOn: '2026-12-01',
    openingGapParts: null,
    openingIsGap: null,
    recent: gaps.map((gap, index) => ({
      ...bottle,
      businessDate: days[index + 7 - gaps.length]!.businessDate,
      gapParts: gap * 240,
      isGap: Math.abs(gap) > 50,
      mayBeTooHigh: false,
    })),
    ...rest,
  });
  return {
    businessDate: '2026-12-07',
    state: 'SAVED',
    days,
    rows: [
      row('Condensed milk', [-110, 5, -120, -110], {
        drinks: ['Mocha', 'Latte'],
      }),
      row('Chocolate syrup', [110, 10, 165], {
        drinks: ['Mocha'],
        openingGapParts: -110 * 240,
        openingIsGap: true,
      }),
      row('Vanilla syrup', [10, -20], { drinks: ['Mocha'] }),
      row('Oat milk', [0], {
        expected: null,
        counted: null,
        reason: 'NO_STARTING_POINT',
        state: 'HALF_COUNTED',
        missingPlace: 'STORAGE',
        gapParts: null,
        isGap: null,
        recent: [],
      }),
      row('Napkins', [0], { expected: null, reason: 'NOT_IN_RECIPE' }),
    ],
  };
}

test('Recipe_CanBeRead, dark', async ({ page }) => {
  test.setTimeout(90_000);
  const milk = `QA Theme Milk ${RUN}`;
  const straw = `QA Theme Boba straw ${RUN}`;
  const item = {
    unit: 'pcs',
    countMethod: 'QUANTITY',
    critical: false,
    par: null,
  } as const;
  seedInventoryItems(`${RUN}R`, {
    milk: { ...item, name: milk },
    straw: { ...item, name: straw },
  });
  const drink = shop.productNames[0]!;
  await rememberTheme(page, 'dark');
  await signInAsAdmin(page);
  await page.goto('/catalog/products');
  await page.getByPlaceholder('Search product name').fill(drink);
  await page.getByRole('button', { name: /^No recipe \d/ }).click();
  await expectReadable(page, 'dark', 'products without a recipe');
  await page
    .getByRole('row', { name: new RegExp(drink) })
    .getByRole('link', { name: 'Edit' })
    .click();

  const recipe = page.getByRole('region', { name: 'Recipe' });
  await expect(recipe).toContainText('No recipe yet');
  await expectReadable(page, 'dark', 'no recipe yet');
  await recipe.getByRole('button', { name: 'Add ingredient' }).click();
  const add = page.getByRole('dialog', { name: 'Add ingredients' });
  await add.getByRole('checkbox', { name: new RegExp(milk) }).check();
  await add.getByRole('checkbox', { name: new RegExp(straw) }).check();
  await expectReadable(page, 'dark', 'ingredients to add');
  await add.getByRole('button', { name: 'Add 2' }).click();

  const amount = (size: string) =>
    recipe.getByRole('textbox', { name: `${milk}, ${size} (pc)` });
  await recipe
    .getByRole('checkbox', { name: `Not used: ${straw}, 12oz` })
    .check();
  await amount('12oz').fill('two');
  await recipe.getByRole('button', { name: 'Save recipe' }).click();
  await expect(recipe).toContainText('Correct the marked amounts');
  await expectReadable(page, 'dark', 'recipe with a wrong amount');
  await amount('12oz').fill('2');
  await recipe.getByRole('button', { name: `Remove ${straw}` }).click();
  await expectReadable(page, 'dark', 'ingredient removed');
  await recipe.getByRole('button', { name: 'Save recipe' }).click();
  await expect(recipe).toContainText('Recipe saved');
  await expectReadable(page, 'dark', 'recipe saved');

  await recipe.getByRole('button', { name: `Remove ${milk}` }).click();
  await recipe.getByRole('checkbox', { name: /uses no ingredients/ }).check();
  await expectReadable(page, 'dark', 'product without ingredients');
});

test('DayWithProblems_CanBeRead, dark', async ({ page }) => {
  test.setTimeout(120_000);
  const today = shopToday();
  const { cup } = seedInventoryItems(RUN, {
    cup: {
      name: `QA Theme Cup ${RUN}`,
      unit: 'pcs',
      countMethod: 'QUANTITY',
      critical: true,
      reconciled: true,
      par: { parQty: 100, lowThreshold: 60, urgentThreshold: 30 },
    },
  });
  resetInventoryOperations();
  resetOrderWorld();
  openBusinessDayDirect({
    businessDate: today,
    dayType: 'NORMAL',
    openingFloatCents: 100_000,
    openedByStaffMemberId: opener.id,
  });
  for (const [phase, quantity] of [
    ['OPEN', 50],
    ['CLOSE', 10],
  ] as const)
    seedStockCount({
      businessDate: today,
      phase,
      submittedBy: { id: opener.id, displayName: `QA Theme Opener ${RUN}` },
      lines: [{ inventoryItemId: cup!.id, quantity }],
    });

  await rememberTheme(page, 'dark');
  await signInAsStaff(page);
  await page.goto('/pos/close');
  await page.locator('#actualCash').fill('990');
  await expect(page.locator('.staff-discrepancy strong')).toContainText('10');
  await expect(
    page.locator('.staff-packaging-table tr').filter({ hasText: cup!.name }),
  ).toContainText('Short 40');
  await expectReadable(page, 'dark', 'Close Day with differences');
  await page.goto('/pos/restock');
  await expect(page.getByText('Urgent').first()).toBeVisible();
  await expectReadable(page, 'dark', 'Restock with an urgent item');

  await signInAsAdmin(page);
  for (const screen of ['buy-list', 'reports/daily-inventory']) {
    await page.goto(`/${screen}`);
    await expect(page.getByText('Urgent').first()).toBeVisible();
    await expectReadable(page, 'dark', `/${screen} with an urgent item`);
  }

  // The Dashboard warns about a day once it is closed.
  await signInAsStaff(page);
  await page.goto('/pos/close');
  await page.locator('#actualCash').fill('990');
  await page.getByRole('button', { name: 'Close day' }).click();
  await expectReadable(page, 'dark', 'the question before the day closes');
  await page.getByRole('button', { name: 'Close day anyway' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await signInAsAdmin(page);
  const alerts = page.getByRole('region', { name: 'Needs your attention' });
  await expect(alerts).toContainText('40 short');
  await expect(alerts).toContainText('₱10.00 short');
  await expectReadable(page, 'dark', 'Dashboard with alerts');
});

test('CheckAgain_WithNoOpenDayOrNoNetwork_CanBeRead, dark', async ({
  page,
}) => {
  closeOpenBusinessDays();
  resetInventoryOperations();
  seedStockCount({
    businessDate: shopToday(),
    phase: 'CLOSE',
    submittedBy: { id: opener.id, displayName: `QA Theme Opener ${RUN}` },
    lines: [],
  });
  const api = (url: URL) => url.origin === API && url.pathname !== '/auth/me';
  const again = page.getByRole('button', { name: 'Check again' });
  await rememberTheme(page, 'dark');

  for (const [signIn, deliveries, list] of [
    [signInAsStaff, '/pos/movements', '/pos/restock'],
    [signInAsAdmin, '/deliveries', '/buy-list'],
  ] as const) {
    await signIn(page);
    await page.goto(deliveries);
    await again.click();
    const checked = page.getByText(/^Checked at /);
    await expect(checked).toBeVisible();
    await expect(checked, deliveries).toHaveCSS('font-weight', '400');
    await expectReadable(page, 'dark', `${deliveries}, checked again`);
    await page.route(api, (route) => route.abort());
    await again.click();
    await expect(page.getByText(/may be (out of date|old)/)).toBeVisible();
    await expectReadable(page, 'dark', `${deliveries}, not checked`);
    await page.unroute(api);

    await page.goto(list);
    await page.waitForLoadState('networkidle');
    await page.route(api, (route) => route.abort());
    await page.evaluate(() => {
      const later = Date.now() + 120_000;
      Date.now = () => later;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(page.getByText(/may be out of date/)).toBeVisible();
    await expectReadable(page, 'dark', `${list}, not loaded again`);
    await page.unroute(api);
  }
});

test('SaveWithoutAnAnswer_CanBeRead, dark', async ({ page }) => {
  test.setTimeout(120_000);
  resetOrderWorld();
  openOrderDay({ businessDate: shopToday(), openedByStaffMemberId: opener.id });
  const api = (url: URL) => url.origin === API && url.pathname !== '/auth/me';
  const lose = () => page.route(api, (route) => route.abort());
  await rememberTheme(page, 'dark');
  await signInAsStaff(page);
  await page.goto('/pos/order');
  await page.getByRole('button', { name: shop.categoryName }).click();
  const size = page
    .locator('.take-order-product')
    .first()
    .getByRole('button')
    .first();
  await size.click();
  await page
    .getByRole('complementary')
    .getByRole('button', { name: /^Edit/ })
    .click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('checkbox').first().check();
  await lose();
  await dialog.getByRole('button', { name: 'Save line' }).click();
  await expect(dialog.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expectReadable(page, 'dark', 'the order window without an answer');

  await page.unroute(api);
  await page.reload();
  await expect(
    page.getByText(/^Your last change to an order may not be saved/),
  ).toBeVisible();
  await expectReadable(page, 'dark', 'an order change left without an answer');

  await page.goto('/pos/cash');
  // Another choice counts only a moment after the last one.
  const tap = (label: Locator) =>
    expect(async () => {
      await label.click();
      await expect(label.getByRole('radio')).toBeChecked({ timeout: 100 });
    }).toPass();
  const choose = (type: string) =>
    tap(page.locator('.gcash-choices label', { hasText: type }).first());
  const unconfirmed = page.getByText(/^We could not confirm that this was/);
  const leave = async (where: string) => {
    await expect(unconfirmed).toBeVisible();
    await expectReadable(page, 'dark', where);
    await page.unroute(api);
    page.once('dialog', (warning) => warning.accept());
    await page.reload();
    await expect(page.getByText(/may not be saved/)).toBeVisible();
    await expectReadable(page, 'dark', `${where}, after a reload`);
    await page.getByRole('button', { name: 'Dismiss' }).click();
  };
  await choose('Add cash to drawer');
  await page.locator('#cash-amount').fill('100');
  await page.locator('#cash-reason').fill('Float');
  await lose();
  await page.getByRole('button', { name: 'Record entry' }).click();
  await leave('a cash entry without an answer');

  await choose('Expense');
  const expense = page.getByRole('form', { name: 'New expense' });
  await tap(expense.locator('.expense-choice-grid label').first());
  await expense.getByLabel(/^Amount in pesos/).fill('45');
  await lose();
  await expense.getByRole('button', { name: /^Save/ }).click();
  await leave('an expense without an answer');

  await choose('GCash swap');
  const swap = page.getByRole('form', { name: 'New GCash swap' });
  await tap(swap.locator('label', { hasText: 'Customer gave cash' }));
  await swap.getByLabel(/^Amount/).fill('54');
  await lose();
  await swap.getByRole('button', { name: 'Save swap' }).click();
  await leave('a GCash swap without an answer');

  await choose('Add cash to drawer');
  await page.locator('#cash-amount').fill('100');
  await page.locator('#cash-reason').fill('Float');
  await page.getByRole('button', { name: 'Record entry' }).click();
  await expect(page.locator('.pos-note.is-success')).toBeVisible();
  await page.getByRole('button', { name: /^Amend/ }).click();
  await page.locator('#cash-amend-amount').fill('80');
  await page.getByRole('button', { name: 'Review correction' }).click();
  await lose();
  await page.getByRole('button', { name: 'Confirm correction' }).click();
  await leave('a correction without an answer');
});

test('EmptyTickBox_InDarkMode_LooksReadyToUse', async ({ page }) => {
  await signInAsAdmin(page);
  await page.goto('/reports');
  const box = page.getByRole('checkbox').first();
  await expect(box).not.toBeChecked();
  await expect(box).toHaveCSS('appearance', 'auto');
  const place = () =>
    box.evaluate((element) => {
      const own = element.getBoundingClientRect();
      const label = element.closest('label')!.getBoundingClientRect();
      return [own.width, own.height, own.x - label.x, own.y - label.y];
    });
  const before = await place();

  await showTheme(page, 'dark');
  await expect(box).toHaveCSS('appearance', 'none');
  const [fill, panel] = await box.evaluate((element) => {
    const probe = element.parentElement!.appendChild(
      document.createElement('i'),
    );
    probe.style.background = 'var(--surface)';
    const colours = [element, probe].map(
      (part) => getComputedStyle(part).backgroundColor,
    );
    probe.remove();
    return colours;
  });
  expect(fill).toBe(panel);
  expect(await place()).toEqual(before);
  await expectReadable(page, 'dark', 'an empty tick box');

  await box.focus();
  await page.keyboard.press('Space');
  await expect(box).toBeChecked();
  await expect(box).toHaveCSS('appearance', 'auto');
  expect(await place()).toEqual(before);
  await page.keyboard.press('Space');
  await expect(box).not.toBeChecked();

  // High contrast draws its own boxes.
  await page.emulateMedia({ forcedColors: 'active' });
  await expect(box).toHaveCSS('appearance', 'auto');
});

test('SignOut_KeepsTheChoice', async ({ page }) => {
  await signInAsStaff(page);
  const menu = await openPosMenu(page);
  await menu.getByRole('radio', { name: 'Dark' }).check();
  await menu.getByRole('button', { name: 'Sign out' }).click();
  await page
    .getByRole('dialog', { name: 'Sign out of this session?' })
    .getByRole('button', { name: 'Sign out' })
    .click();
  await expect(page).toHaveURL(/\/staff\/sign-in/);
  await expectTheme(page, 'dark');
  await page.reload();
  await expectTheme(page, 'dark');
});

test('ThemeChoice_InTheTillMenu_IsRemembered', async ({ page }) => {
  await signInAsStaff(page);
  await expectTheme(page, 'light');
  const light = await pageColour(page);
  const menu = await openPosMenu(page);
  await expect(menu.getByRole('radio', { name: 'Light' })).toBeChecked();
  await menu.getByRole('radio', { name: 'Dark' }).check();
  await expectTheme(page, 'dark');

  await page.reload();
  await expectTheme(page, 'dark');
  expect(await pageColour(page)).not.toBe(light);
  // Native fields, scroll bars and the browser bar follow.
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute(
    'content',
    (await page.locator('meta[name="theme-color"]').getAttribute('data-dark'))!,
  );
  await page.goto('/sign-in');
  await expectTheme(page, 'dark');
});

test('ThemeChoice_InTheOwnerArea_ReachesAnotherTab', async ({ page }) => {
  await signInAsAdmin(page);
  const other = await page.context().newPage();
  await other.goto('/reports');
  await expectTheme(other, 'light');

  await page.getByRole('button', { name: 'Appearance' }).click();
  await page.getByRole('dialog').getByRole('radio', { name: 'Dark' }).check();
  await expectTheme(page, 'dark');
  await expectTheme(other, 'dark');
});

test('AppearanceButton_BesideSignOut_LeavesRoomForBoth', async ({ page }) => {
  await signInAsAdmin(page);
  const button = page.getByRole('button', { name: 'Appearance' });
  const signOut = page.getByRole('button', { name: 'Sign out' });
  const words = signOut.getByText('Sign out');
  for (const [width, height, hasWord] of [
    [1180, 820, false],
    [820, 1180, true],
    [375, 812, false],
    [430, 1010, false],
  ] as const) {
    await page.setViewportSize({ width, height });
    const size = `${width}x${height}`;
    await expect(button.getByText('Appearance'), size).toBeVisible({
      visible: hasWord,
    });
    if (width > 760)
      expect(
        await words.evaluate((part) => part.scrollWidth - part.clientWidth),
        size,
      ).toBeLessThanOrEqual(0);
    const [one, two] = [
      await button.boundingBox(),
      await signOut.boundingBox(),
    ];
    if (hasWord) expect(one!.x, size).toBe(two!.x);
    else expect(one!.y, size).toBe(two!.y);
  }
});

test('Automatic_WhenTheDeviceChanges_ChangesTheOpenPage', async ({ page }) => {
  const deviceIsDark = () =>
    page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches);
  await page.emulateMedia({ colorScheme: 'dark' });
  await rememberTheme(page, 'automatic');
  await page.goto('/staff/sign-in');
  expect(await deviceIsDark()).toBe(true);
  await expectTheme(page, 'dark');

  await page.emulateMedia({ colorScheme: 'light' });
  expect(await deviceIsDark()).toBe(false);
  await expectTheme(page, 'light');
});

test('Light_OnADarkDevice_StaysLight', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/staff/sign-in');
  await expect(
    page.getByRole('button', { name: 'Use Username and Password' }),
  ).toBeVisible();
  await expectTheme(page, 'light');
});

test('Dark_BeforeTheAppStarts_IsAlreadyDark', async ({ page }) => {
  await rememberTheme(page, 'dark');
  // The app itself never arrives, so only the first paint is left.
  await page.route(/\/(src\/main\.tsx|assets\/index-.*\.js)/, (route) =>
    route.abort(),
  );
  await page.goto('/staff/sign-in');
  await expect(page.locator('#root')).toBeEmpty();
  await expectTheme(page, 'dark');
  const brightest = await page.evaluate(
    async (source) => {
      const image = new Image();
      image.src = source;
      await image.decode();
      const context = new OffscreenCanvas(1, 1).getContext('2d')!;
      context.drawImage(image, 0, 0);
      return Math.max(...context.getImageData(0, 0, 1, 1).data.slice(0, 3));
    },
    `data:image/png;base64,${(await page.screenshot()).toString('base64')}`,
  );
  expect(brightest).toBeLessThan(60);
});

test('Print_FromDarkMode_IsLight', async ({ page }) => {
  await page.goto('/staff/sign-in');
  await expect(page.locator('#root')).not.toBeEmpty();
  const light = await pageColour(page);
  await showTheme(page, 'dark');
  expect(await pageColour(page)).not.toBe(light);
  await page.emulateMedia({ media: 'print' });
  await expect.poll(() => pageColour(page)).toBe(light);
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'light');
});

test('PayslipPicture_FromDarkMode_IsWhite', async ({ page }) => {
  await rememberTheme(page, 'dark');
  await signInAsAdmin(page);
  const name = `QA Theme Payslip ${RUN}`;
  const member = (await (
    await page.request.post(`${API}/staff`, {
      data: { displayName: name, isActive: true },
    })
  ).json()) as { id: string };
  const entry = await page.request.post(`${API}/compensation/entries`, {
    data: {
      staffMemberId: member.id,
      workDate: '2026-06-03',
      salaryCents: 60000,
      commissionCents: 0,
    },
  });
  expect(entry.ok()).toBe(true);

  await page.goto('/compensation');
  await page.getByRole('button', { name: 'Payslips', exact: true }).click();
  const form = page.locator('.payslip-filter form');
  // The page picks the first name by itself; an earlier choice would be lost.
  await expect(form.locator('select')).not.toHaveValue('');
  await form.locator('select').selectOption({ label: name });
  await form.locator('input[type="date"]').first().fill('2026-06-01');
  await form.locator('input[type="date"]').nth(1).fill('2026-06-15');
  await form.getByRole('button', { name: 'Generate payslip' }).click();
  await expectTheme(page, 'dark');

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download payslip' }).click(),
  ]);
  const bytes = readFileSync(await download.path());
  const share = await page.evaluate(
    async (source) => {
      const image = new Image();
      image.src = source;
      await image.decode();
      const canvas = new OffscreenCanvas(image.width, image.height);
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, image.width, image.height);
      let white = 0;
      let ink = 0;
      for (let index = 0; index < data.length; index += 4) {
        const brightest = Math.max(...data.slice(index, index + 3));
        if (brightest > 235) white += 1;
        if (brightest < 90) ink += 1;
      }
      return { white: white / (data.length / 4), ink: ink / (data.length / 4) };
    },
    `data:image/png;base64,${bytes.toString('base64')}`,
  );
  expect(share.white).toBeGreaterThan(0.85);
  expect(share.ink).toBeGreaterThan(0.002);
});
