import { randomUUID } from 'node:crypto';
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
import { chooseItem } from './fixtures/item-search';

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
  await page.getByLabel(`Sealed bags for ${items.beans.name}`).fill('2');
  await page.getByLabel(`Sealed packs for ${items.syrup.name}`).fill('1');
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
  await expect(milkToRefill).toContainText(
    'Take 1¼ cases from storage. That is all of it. Also on the Buy list.',
  );
  const milkToBuy = list(page, /^Buy/).getByRole('listitem');
  await expect(milkToBuy).toContainText(
    'Buy 1 case (12 cartons)',
  );
  await expect(list(page, /^Cannot tell yet/)).toContainText(
    `Ask the owner to enter these in Inventory: ${items.syrup.name}`,
  );
  await look(page, 'restock-open-day');

  closeOpenBusinessDays();
  await page.reload();
  await expect(milkToBuy).toContainText('Buy 1 case (12 cartons)');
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
  for (const size of Object.values(SCREENS)) {
    await page.setViewportSize(size);
    const clear = page.getByRole('button', { name: 'Clear item' });
    if (await clear.isVisible()) await clear.click();
    const places = async () => {
      const top = (selector: string) =>
        page
          .locator(selector)
          .evaluate((element) =>
            // From the form: the page itself slides in when it opens.
            Math.round(
              element.getBoundingClientRect().top -
                element.closest('form')!.getBoundingClientRect().top,
            ),
          );
      return [
        await top('#movement-quantity'),
        await top('.delivery-form-end button[type="submit"]'),
      ];
    };
    const before = await places();
    await chooseItem(page, items.milk.name);
    await expect(page.getByRole('radio', { name: 'Cases' })).toBeChecked();
    expect(await places()).toEqual(before);
    await page.getByLabel('How many cases').fill('2');
    await expect(
      page.getByText('2 cases of 12 cartons = 24 cartons'),
    ).toBeVisible();
    expect(await places()).toEqual(before);
  }
  await look(page, 'delivery-pos');
  await page.getByRole('button', { name: 'Record movement' }).click();
  await expect(page.getByText('Movement recorded.', { exact: false })).toBeVisible();
  await expect(
    page.getByRole('list', { name: "Today's entries" }).getByRole('listitem'),
  ).toContainText('24 cartons');

  const owner = await (await browser.newContext()).newPage();
  await signInAsOwner(owner);
  await owner.goto('/deliveries');
  const openDay = owner.getByRole('region', { name: /^Open day/ });
  await chooseItem(openDay, items.milk.name);
  await expect(openDay.getByLabel('In one case (cartons)')).toHaveValue('12');
  await openDay.getByLabel('How many cases').fill('2');
  await look(owner, 'delivery-owner');
  await owner.getByRole('button', { name: 'Save delivery' }).click();
  const question = owner.getByRole('dialog', {
    name: 'Is this the same delivery?',
  });
  await expect(question).toContainText('a delivery of 24 cartons');
  await look(owner, 'delivery-repeat');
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
  await expect(page.locator('.item-sizes-status')).toContainText(
    'Storage does not count toward the target yet.',
  );
  await look(page, 'size-form-empty');
  const packName = page.getByLabel('Pack name');
  const top = () =>
    packName.evaluate((element) =>
      Math.round(
        element.getBoundingClientRect().top -
          element.closest('form')!.getBoundingClientRect().top,
      ),
    );
  const before = await top();
  await page.getByLabel('Measured in').selectOption('ML');
  await page.getByLabel('The open one, when full, holds (ml)').fill('750');
  await packName.selectOption('bottle');
  await page.getByLabel('One sealed bottle holds (ml)').fill('750');
  await expect(page.locator('.item-sizes-status')).toHaveText(
    'Example: half at the counter and 2 sealed bottles = 375 ml + 1,500 ml = 1,875 ml.',
  );
  expect(await top()).toBe(before);
  await look(page, 'size-form');
  await page.getByRole('button', { name: 'Save stock item' }).click();
  await expect(page).toHaveURL(/\/inventory(\?|$)/);

  await page.goto(`/inventory/items/${items.syrup.id}/edit`);
  await expect(page.getByLabel('One sealed bottle holds (ml)')).toHaveValue('750');
});

/** Items of this file and of other specs, for the normal day that is open. */
function readNeverCountedWithTarget(): string[] {
  return JSON.parse(
    runPrisma(`
      const target = (countMethod, side) => ({
        countMethod,
        parLevels: { some: { dayType: 'NORMAL', [side]: { not: null } } },
      });
      const items = await prisma.inventoryItem.findMany({
        where: {
          active: true,
          stockCountLines: { none: {} },
          OR: [
            target('LEVEL', 'parLevel'),
            target('QUANTITY', 'parQty'),
            { buyWhenStorageBelow: { not: null } },
          ],
        },
        select: { name: true },
      });
      process.stdout.write(JSON.stringify(items.map(({ name }) => name)));
    `),
  ) as string[];
}

test('30 items are readable, and an empty one is never missing from Buy', async ({
  page,
}) => {
  const syrups = ['Vanilla', 'Caramel', 'Hazelnut', 'Chocolate', 'Matcha', 'Cocoa',
    'Brown sugar', 'Strawberry', 'Blueberry', 'Cream', 'Espresso', 'Decaf',
    'Cinnamon', 'Honey', 'Condensed milk'];
  const cups = ['PET cup 12oz', 'PET cup 16oz', 'PET cup 22oz', 'Hot cup 8oz',
    'Hot cup 12oz', 'Dome lid', 'Flat lid', 'Hot lid', 'Thin straw', 'Wide straw',
    'Napkin', 'Carry bag', 'Stirrer', 'Cup sleeve', 'Paper bag'];
  const neverCounted = readNeverCountedWithTarget();
  const lines = JSON.parse(
    runPrisma(`
      const category = await prisma.stockCategory.create({
        data: { name: ${JSON.stringify(`QA Thirty ${TAG}`)}, sortWeight: 990000 },
      });
      const lines = [];
      const add = async (name, unit, countMethod, sizes, target, line) => {
        const { id } = await prisma.inventoryItem.create({
          data: {
            sku: name + ${JSON.stringify(TAG)}, name, unit, countMethod,
            categoryId: category.id, critical: false, reconciled: false, ...sizes,
            parLevels: {
              create: ['NORMAL', 'PEAK'].map((dayType) => ({ dayType, ...target })),
            },
          },
        });
        lines.push({ inventoryItemId: id, ...line });
      };
      for (const [index, name] of ${JSON.stringify(syrups)}.entries()) {
        const level = index < 4 ? 'EMPTY' : index < 7 ? 'LOW' : index < 9 ? 'HALF' : 'FULL';
        await add(name, 'bottle', 'LEVEL', {}, { parLevel: 'THREE_QUARTERS' },
          { level, storageQuarters: index < 2 ? 0 : 8 });
      }
      for (const [index, name] of ${JSON.stringify(cups)}.entries()) {
        await add(name, 'pcs', 'QUANTITY',
          { baseUnit: 'PIECE', packName: 'sleeve', packSize: 50 }, { parQty: 100 },
          { quantity: index < 9 ? 20 : 150, storageQuarters: index < 6 ? 80 : 800 });
      }
      process.stdout.write(JSON.stringify(lines));
    `),
  ) as object[];
  await signInAsStaff(page);
  const status = await page.evaluate(
    async ([api, body]) => {
      const reply = await fetch(`${api}/inventory/counts`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
      return reply.status;
    },
    [
      process.env.E2E_API_URL ?? 'http://localhost:3000',
      JSON.stringify({
        clientGeneratedId: randomUUID(),
        phase: 'close',
        submittedByStaffMemberId: maya.id,
        lines,
      }),
    ] as const,
  );
  expect(status).toBe(201);
  await page.setViewportSize(SCREENS.ipad);
  await page.goto('/pos/restock');

  const links = page.getByRole('navigation', { name: 'Restock lists' }).getByRole('link');
  // Below their target with some in storage, but nobody entered their size.
  const withoutSize = syrups.slice(2, 9);
  await expect(list(page, /^Cannot tell yet/)).toBeVisible();
  // Refill and Buy are both at the top of an iPad.
  await expect(links).toHaveCount(0);
  for (const [title, names] of [
    ['Size missing', withoutSize],
    ['Not counted yet', neverCounted],
  ] as const) {
    const group = list(page, /^Cannot tell yet/)
      .getByRole('listitem')
      .filter({ hasText: `${title} (${names.length}).` });
    await expect(group).toHaveCount(1);
    for (const name of names) await expect(group).toContainText(name);
  }
  const vanilla = list(page, /^Buy/).getByRole('listitem').filter({ hasText: 'Vanilla' });
  await expect(vanilla).toContainText('Urgent');
  await expect(vanilla).toContainText('Buy more. There is none left.');
  // The name, what to buy and the facts: three lines.
  expect((await vanilla.boundingBox())!.height).toBeLessThanOrEqual(90);

  await expect(list(page, /^Buy/)).toContainText('Buy 2 sleeves of 50');

  await page.setViewportSize(SCREENS.phone);
  await expect(links).toHaveText([
    'Refill 11',
    'Buy 8',
    `Cannot tell ${withoutSize.length + neverCounted.length}`,
  ]);
  // The page slides in, and a size is not exact while it moves.
  await page.evaluate(() =>
    Promise.all(document.getAnimations().map(({ finished }) => finished)),
  );
  for (const link of await links.all()) {
    expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  await links.nth(1).click();
  const heading = page.getByRole('heading', { name: /^Buy/ });
  await expect(heading).toBeFocused();
  const header = (await page.locator('.staff-workspace-header').boundingBox())!;
  const top = (await heading.boundingBox())!.y;
  expect(top).toBeGreaterThanOrEqual(header.y + header.height);
  expect(top).toBeLessThan(header.y + header.height + 60);
  if (PICTURES) {
    await page.screenshot({ path: `${PICTURES}/restock-30-items-buy-phone.png` });
  }
  await page.setViewportSize(SCREENS.ipad);
  await look(page, 'restock-30-items');
});
