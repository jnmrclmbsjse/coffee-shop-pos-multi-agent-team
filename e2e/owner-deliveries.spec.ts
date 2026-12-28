import {
  expect,
  test,
  type Browser,
  type Locator,
  type Page,
} from '@playwright/test';
import {
  businessDateToday,
  closeOpenBusinessDays,
  openBusinessDay,
  readStockMovements,
  resetInventoryOperations,
  seedInventoryItems,
  seedStaffMembers,
  type SeededItem,
  type SeededStaff,
} from './fixtures/inventory-operations';
import { runPrisma } from './fixtures/reporting-seed';
import { chooseItem } from './fixtures/item-search';

/**
 * The owner records and finds deliveries at `/deliveries`, while staff use
 * `/pos/movements` on another device. The owner's sign-in and the till's are
 * separate browsers, as in the shop.
 */

const STAFF_USERNAME = process.env.E2E_STAFF_USERNAME ?? 'staff';
const STAFF_PASSWORD = process.env.E2E_STAFF_PASSWORD ?? 'replace-before-seeding';
const ADMIN_USERNAME = process.env.E2E_ADMIN_USERNAME ?? 'admin';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? 'replace-before-seeding';
const API = process.env.E2E_API_URL ?? 'http://localhost:3000';
const TAG = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;

let items: Record<string, SeededItem>;
let maya: SeededStaff;
let ownerName: string;

test.describe.configure({ mode: 'serial' });

test.beforeAll(() => {
  const item = (name: string, unit: string, reconciled: boolean) => ({
    name: `${name} ${TAG}`,
    unit,
    countMethod: 'QUANTITY' as const,
    critical: true,
    reconciled,
    par: null,
  });
  items = seedInventoryItems(TAG, {
    cups: item('QA Cup', 'pcs', true),
    milk: item('QA Milk', 'cartons', false),
  });
  maya = seedStaffMembers({
    maya: { displayName: `Maya ${TAG}`, isActive: true },
  }).maya!;
  ownerName = runPrisma(`
    const owner = await prisma.user.findUniqueOrThrow({
      where: { username: ${JSON.stringify(ADMIN_USERNAME)} },
    });
    process.stdout.write(owner.displayName);
  `);
});

test.beforeEach(() => {
  resetInventoryOperations();
  openBusinessDay(maya.id);
});

test.afterAll(() => {
  resetInventoryOperations();
  openBusinessDay(maya.id);
});

async function signInAsOwner(page: Page): Promise<void> {
  await page.goto('/sign-in');
  await page.locator('#username').fill(ADMIN_USERNAME);
  await page.locator('#password').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

async function openTill(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto('/staff/sign-in');
  await page.getByRole('button', { name: 'Use Username and Password' }).click();
  await expect(page.locator('#staff-username')).toBeFocused();
  await page.locator('#staff-username').fill(STAFF_USERNAME);
  await page.locator('#staff-password').fill(STAFF_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/pos(\/order)?$/);
  return page;
}

async function mayaRecords(
  till: Page,
  item: SeededItem,
  quantity: number,
): Promise<void> {
  await till.goto('/pos/movements');
  await chooseItem(till, item.name);
  await till.locator('#movement-quantity').fill(String(quantity));
  await till.locator('#movement-recorded-by').selectOption(maya.id);
  await till.getByRole('button', { name: 'Record movement' }).click();
  await expect(till.getByText('Movement recorded.', { exact: false })).toBeVisible();
}

async function openDeliveries(page: Page): Promise<void> {
  await page.goto('/deliveries');
  await expect(page.getByText(/^\d+ entr(y|ies)$|^No deliveries/)).toBeVisible();
}

const openDay = (page: Page): Locator =>
  page.getByRole('region', { name: /^Open day/ });
const history = (page: Page): Locator =>
  page.getByRole('region', { name: 'History' });

async function enterPacks(
  page: Page,
  item: SeededItem,
  packs: number,
  size: number,
): Promise<void> {
  await chooseItem(openDay(page), item.name);
  await openDay(page).getByLabel('How many packs').fill(String(packs));
  await openDay(page).getByLabel('In one pack').fill(String(size));
}

const saveDelivery = (page: Page) =>
  page.getByRole('button', { name: 'Save delivery' }).click();

test('the owner is told about the delivery that Maya saved a minute ago', async ({
  page,
  browser,
}) => {
  await signInAsOwner(page);
  await openDeliveries(page);
  const till = await openTill(browser);
  await mayaRecords(till, items.cups!, 200);

  // The owner's page loaded before Maya saved.
  await enterPacks(page, items.cups!, 4, 50);
  await expect(openDay(page)).toContainText('4 packs of 50 = 200 pieces');
  await saveDelivery(page);
  const question = page.getByRole('dialog', { name: 'Is this the same delivery?' });
  await expect(question).toContainText(/a delivery of 200 pieces at \d+:\d\d [AP]M/);
  await expect(question).toContainText(`by ${maya.displayName}`);
  expect(readStockMovements()).toHaveLength(1);

  await question.getByRole('button', { name: 'Do not save' }).click();
  await expect(openDay(page).getByRole('listitem')).toContainText(maya.displayName);
  expect(readStockMovements()).toHaveLength(1);

  await saveDelivery(page);
  await question.getByRole('button', { name: 'Save as another delivery' }).click();
  await expect(openDay(page).getByRole('listitem')).toHaveCount(2);

  await till.reload();
  const newest = till
    .getByRole('list', { name: "Today's entries" })
    .getByRole('listitem')
    .first();
  await expect(newest).toContainText(ownerName);
  await expect(newest).toContainText('4 packs of 50');

  const report = (await (
    await page.request.get(
      `${API}/reporting/daily-inventory?date=${businessDateToday()}`,
    )
  ).json()) as {
    reconciliation: { inventoryItemId: string; deliveriesQty: number }[];
  };
  expect(
    report.reconciliation.find(
      ({ inventoryItemId }) => inventoryItemId === items.cups!.id,
    )?.deliveriesQty,
  ).toBe(400);
  await till.context().close();
});

test('a delivery whose reply is lost is saved once, without a repeat warning', async ({
  page,
}) => {
  await signInAsOwner(page);
  await openDeliveries(page);
  await enterPacks(page, items.cups!, 4, 50);
  await page.route(
    (url) => url.pathname === '/inventory/movements',
    async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      await route.fetch();
      await route.abort();
    },
    { times: 1 },
  );
  await saveDelivery(page);
  await expect(page.getByRole('alert')).toContainText('We could not confirm');

  await saveDelivery(page);
  await expect(page.getByText('You can record the next one.')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(readStockMovements()).toHaveLength(1);
});

test('the owner fixes an entry in packs, and the old one stays marked', async ({ page }) => {
  await signInAsOwner(page);
  await openDeliveries(page);
  await enterPacks(page, items.cups!, 1, 50);
  await saveDelivery(page);
  await openDay(page).getByRole('button', { name: /^Fix/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Fix this entry' });
  await expect(dialog.getByLabel('In one pack (pieces)')).toHaveValue('50');
  await dialog.getByLabel('How many packs').fill('3');
  await expect(dialog).toContainText('This saves 3 packs of 50 = 150 pieces');
  await dialog.getByRole('button', { name: 'Save correction' }).click();

  await expect(page.getByText('Correction saved.')).toBeVisible();
  await expect(openDay(page)).toContainText('Added 150 pieces: 3 packs of 50');
  await expect(openDay(page)).toContainText('Old entry, not used');
  await expect(openDay(page)).toContainText('50 pieces, 1 pack of 50');
  await expect(openDay(page).getByRole('button', { name: /^Fix/ })).toHaveCount(1);
  expect(
    readStockMovements().map(({ quantity, reason }) => [quantity, reason]),
  ).toEqual([
    [50, '1 pack of 50'],
    [150, '3 packs of 50'],
  ]);
});

test('a milk delivery is found after its day closes, and the filters survive Back', async ({
  page,
  browser,
}) => {
  const till = await openTill(browser);
  await mayaRecords(till, items.milk!, 12);
  await mayaRecords(till, items.cups!, 200);
  closeOpenBusinessDays();

  await signInAsOwner(page);
  await openDeliveries(page);
  await expect(page.getByText('No business day is open.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save delivery' })).toHaveCount(0);

  const today = businessDateToday();
  await history(page).getByLabel('From').fill(today);
  await history(page).getByLabel('To').fill(today);
  await chooseItem(history(page), items.milk!.name);
  await history(page).getByLabel('Type').selectOption('DELIVERY');
  await expect(history(page).getByRole('listitem')).toHaveCount(1);
  await expect(history(page).getByRole('listitem')).toContainText('12 cartons');
  await expect(history(page).getByRole('listitem')).toContainText(maya.displayName);
  await expect(history(page).getByRole('button', { name: /^Fix/ })).toHaveCount(0);

  await page.getByRole('link', { name: 'Reports' }).click();
  await expect(page).toHaveURL(/\/reports$/);
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`item=${items.milk!.id}`));
  await expect(
    history(page).getByRole('combobox', { name: 'Item' }),
  ).toHaveValue(items.milk!.name);
  await expect(history(page).getByRole('listitem')).toHaveCount(1);

  // The same day opens again, so its entries can be fixed again.
  runPrisma(`
    const day = await prisma.tradingDay.findFirstOrThrow({
      orderBy: { openedAt: 'desc' },
    });
    await prisma.tradingDay.update({
      where: { id: day.id },
      data: { status: 'OPEN', closedAt: null },
    });
  `);
  await page.reload();
  await expect(history(page).getByRole('button', { name: /^Fix/ })).toHaveCount(1);
  await expect(openDay(page).getByRole('listitem')).toHaveCount(2);
  await till.context().close();
});

test('an entry typed for one day is not saved on another day without a check', async ({
  page,
  browser,
}) => {
  await signInAsOwner(page);
  await openDeliveries(page);
  const till = await openTill(browser);
  await mayaRecords(till, items.cups!, 200);
  await enterPacks(page, items.cups!, 4, 50);
  await saveDelivery(page);
  const doNotSave = page.getByRole('button', { name: 'Do not save' });
  await expect(doNotSave).toBeVisible();

  // Another day opens while the question is on the screen.
  runPrisma(`
    await prisma.tradingDay.updateMany({
      where: { status: 'OPEN' },
      data: { businessDate: new Date('2020-01-02') },
    });
  `);
  await doNotSave.click();
  await expect(
    page.getByRole('heading', { name: 'Open day: 2 Jan 2020' }),
  ).toBeVisible();

  await saveDelivery(page);
  await expect(page.getByRole('alert')).toContainText(
    'This was not saved. The open day is now 2 Jan 2020.',
  );
  await expect(openDay(page).getByLabel('How many packs')).toHaveValue('4');
  expect(readStockMovements()).toHaveLength(1);

  await saveDelivery(page);
  await expect(page.getByText('Delivery saved')).toBeVisible();
  expect(readStockMovements()).toHaveLength(2);
  await till.context().close();
});

test('staff cannot read the history', async ({ browser }) => {
  const till = await openTill(browser);
  const answer = await till.request.get(`${API}/inventory/movements/history`);
  expect(answer.status()).toBe(403);
  await till.goto('/deliveries');
  await expect(till).toHaveURL(/\/pos/);
  await till.context().close();
});

test('nothing goes off the side of a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInAsOwner(page);
  await openDeliveries(page);
  await enterPacks(page, items.cups!, 4, 50);
  await saveDelivery(page);
  await expect(openDay(page).getByRole('listitem')).toHaveCount(1);
  // The menu is fixed over the end of the screen.
  const saved = await page.locator('.delivery-message').boundingBox();
  const menu = await page.locator('.admin-sidebar').boundingBox();
  expect(saved!.y).toBeGreaterThanOrEqual(0);
  expect(saved!.y + saved!.height).toBeLessThanOrEqual(menu!.y);

  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(0);
});
