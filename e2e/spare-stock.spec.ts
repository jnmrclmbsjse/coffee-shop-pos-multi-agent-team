import { expect, test, type Page } from '@playwright/test';
import {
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

/** Spare stock counts toward the target, in the words that staff use. */

const STAFF_USERNAME = process.env.E2E_STAFF_USERNAME ?? 'staff';
const STAFF_PASSWORD = process.env.E2E_STAFF_PASSWORD ?? 'replace-before-seeding';
const ADMIN_USERNAME = process.env.E2E_ADMIN_USERNAME ?? 'admin';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? 'replace-before-seeding';
const PICTURES = process.env.SPARE_STOCK_PICTURES;
const TAG = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;

let items: Record<'beans' | 'milk' | 'syrup', SeededItem>;
let maya: SeededStaff;

test.describe.configure({ mode: 'serial' });

test.beforeAll(() => {
  const item = (name: string, unit: string, countMethod: 'LEVEL' | 'QUANTITY') => ({
    name: `${name} ${TAG}`,
    unit,
    countMethod,
    critical: true,
    par: null,
  });
  items = seedInventoryItems(TAG, {
    beans: item('QA Beans', 'bag', 'LEVEL'),
    milk: item('QA Milk', 'carton', 'QUANTITY'),
    syrup: item('QA Syrup', 'bottle', 'LEVEL'),
  }) as typeof items;
  maya = seedStaffMembers({
    maya: { displayName: `Maya ${TAG}`, isActive: true },
  }).maya!;
  const target = (itemId: string, target: object) =>
    `await prisma.parLevel.createMany({
      data: ['NORMAL', 'PEAK'].map((dayType) => ({
        inventoryItemId: ${JSON.stringify(itemId)}, dayType, ...${JSON.stringify(target)},
      })),
    });`;
  const sizes = (itemId: string, sizes: object) =>
    `await prisma.inventoryItem.update({
      where: { id: ${JSON.stringify(itemId)} },
      data: ${JSON.stringify(sizes)},
    });`;
  runPrisma(`
    ${target(items.beans.id, { parLevel: 'THREE_QUARTERS' })}
    ${target(items.syrup.id, { parLevel: 'THREE_QUARTERS' })}
    ${target(items.milk.id, { parQty: 20 })}
    ${sizes(items.beans.id, { baseUnit: 'G', fullSize: 1000, packName: 'bag', packSize: 1000 })}
    ${sizes(items.milk.id, {
      baseUnit: 'ML',
      fullSize: 1000,
      packName: 'case',
      packSize: 12000,
      storageByPack: true,
      openOneMeasured: true,
    })}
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

async function signInAsStaff(page: Page): Promise<void> {
  await page.goto('/staff/sign-in');
  await page.getByRole('button', { name: 'Use Username and Password' }).click();
  await expect(page.locator('#staff-username')).toBeFocused();
  await page.locator('#staff-username').fill(STAFF_USERNAME);
  await page.locator('#staff-password').fill(STAFF_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/pos(\/order)?$/);
}

async function signInAsOwner(page: Page): Promise<void> {
  await page.goto('/sign-in');
  await page.locator('#username').fill(ADMIN_USERNAME);
  await page.locator('#password').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

const SCREENS = {
  ipad: { width: 1180, height: 734 },
  phone: { width: 390, height: 844 },
};

/** No sideways scroll on an iPad or a phone, and a picture when asked for. */
async function look(page: Page, name: string): Promise<void> {
  const before = page.viewportSize()!;
  for (const [device, size] of Object.entries(SCREENS)) {
    await page.setViewportSize(size);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      `${name} on ${device}`,
    ).toBeLessThanOrEqual(size.width);
    if (PICTURES) {
      await page.evaluate(() => {
        (document.activeElement as HTMLElement | null)?.blur();
        window.scrollTo(0, 0);
      });
      await page.screenshot({
        path: `${PICTURES}/${name}-${device}.png`,
        fullPage: true,
      });
    }
  }
  await page.setViewportSize(before);
}

const list = (page: Page, name: RegExp) => page.getByRole('region', { name });

async function submitClosing(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Submit closing count' }).click();
  const anyway = page.getByRole('button', { name: 'Submit anyway' });
  const saved = page.getByText('Count submitted');
  await expect(anyway.or(saved)).toBeVisible();
  if (await anyway.isVisible()) await anyway.click();
  await expect(saved).toBeVisible();
}

test('half a bag and two sealed bags are not below target', async ({ page }) => {
  await signInAsStaff(page);
  await page.goto('/pos/closing');
  await page.getByLabel('Submitted by').selectOption(maya.id);
  const row = (item: SeededItem) =>
    page.locator('.staff-count-row').filter({ hasText: item.name });
  const choose = (item: SeededItem, level: string) =>
    row(item).getByText(level, { exact: true }).click();
  await choose(items.beans, 'Half');
  await choose(items.syrup, 'Low');
  await page.getByLabel(`Quantity for ${items.milk.name}`).fill('3');
  await choose(items.milk, 'Half');
  await look(page, 'count-counter');
  await page.getByRole('button', { name: '2. Storage', exact: true }).click();
  await page.getByLabel(`Unopened packs for ${items.beans.name}`).fill('2');
  await page.getByLabel(`Unopened packs for ${items.syrup.name}`).fill('1');
  await page.getByLabel(`Cases in storage for ${items.milk.name}`).fill('1');
  await page
    .getByRole('button', { name: `A quarter case more for ${items.milk.name}` })
    .click();
  await look(page, 'count-storage');
  await submitClosing(page);
  await expect(row(items.milk)).toContainText('3 cartons, open one: Half');
  await expect(row(items.milk)).toContainText('1¼ cases');
  await expect(row(items.milk)).toContainText('18.5 cartons');

  await page.goto('/pos/restock');
  await page.getByText('1 item has enough').click();
  const beans = page.locator('.restock-enough .restock-item');
  await expect(beans).toContainText(items.beans.name);
  await expect(beans).toContainText('2 bags');

  const milkToRefill = list(page, /^Refill/).getByRole('listitem');
  await expect(milkToRefill).toContainText(items.milk.name);
  await expect(milkToRefill).toContainText('Take 1¼ cases from storage');
  const milkToBuy = list(page, /^Buy/).getByRole('listitem');
  await expect(milkToBuy).toContainText('Buy 1 case of 12,000 ml');
  await expect(list(page, /^Cannot tell yet/)).toContainText(
    'The owner must enter its size first.',
  );
  await look(page, 'restock-open-day');

  closeOpenBusinessDays();
  await page.reload();
  await expect(milkToBuy).toContainText('Buy 1 case of 12,000 ml');
  await expect(page.locator('.restock-source')).toContainText(
    'From the closing count of',
  );
  await look(page, 'restock-closed-day');
});

test('a delivery by pack is saved exactly, from the POS and by the owner', async ({
  page,
  browser,
}) => {
  await signInAsStaff(page);
  await page.goto('/pos/movements');
  await page.locator('#movement-item').selectOption(items.milk.id);
  await page.getByRole('radio', { name: 'Cases' }).check();
  await page.getByLabel('How many cases').fill('2');
  await expect(
    page.getByText('2 cases of 12,000 ml = 24,000 ml'),
  ).toBeVisible();
  await look(page, 'delivery-pos');
  await page.getByRole('button', { name: 'Record movement' }).click();
  await expect(page.getByText('Movement recorded.', { exact: false })).toBeVisible();
  await expect(
    page.locator('.staff-movement-table-section tbody tr'),
  ).toContainText('24,000 ml');

  const owner = await (await browser.newContext()).newPage();
  await signInAsOwner(owner);
  await owner.goto('/deliveries');
  const openDay = owner.getByRole('region', { name: /^Open day/ });
  await openDay.getByLabel('Item').selectOption(items.milk.id);
  await expect(openDay.getByLabel('In one pack (ml)')).toHaveValue('12000');
  await openDay.getByLabel('How many packs').fill('2');
  await look(owner, 'delivery-owner');
  await owner.getByRole('button', { name: 'Save delivery' }).click();
  const question = owner.getByRole('dialog', {
    name: 'Is this the same delivery?',
  });
  await expect(question).toContainText('a delivery of 24,000 ml');
  await question.getByRole('button', { name: 'Save as another delivery' }).click();
  await expect(openDay.getByRole('listitem')).toHaveCount(2);
  expect(readStockMovements().map(({ quantity }) => quantity)).toEqual([
    24_000, 24_000,
  ]);
  await owner.context().close();
});

test('the owner enters the size of an item on its page', async ({ page }) => {
  await signInAsOwner(page);
  await page.goto(`/inventory/items/${items.syrup.id}/edit`);
  await page.getByLabel('Measured in').selectOption('ML');
  await page.getByLabel('A full one holds (ml)').fill('750');
  await page.getByLabel('Pack name').fill('bottle');
  await page.getByLabel('One bottle holds (ml)').fill('750');
  await look(page, 'size-form');
  await page.getByRole('button', { name: 'Save stock item' }).click();
  await expect(page).toHaveURL(/\/inventory(\?|$)/);

  await page.goto(`/inventory/items/${items.syrup.id}/edit`);
  await expect(page.getByLabel('One bottle holds (ml)')).toHaveValue('750');
});
