import { expect, test, type Page } from '@playwright/test';
import {
  openBusinessDay,
  resetInventoryOperations,
  seedInventoryItems,
  seedStaffMembers,
  type SeededItem,
} from './fixtures/inventory-operations';
import { runPrisma } from './fixtures/reporting-seed';

/** The parts of the stock screens that only a real browser can show. */

const STAFF_USERNAME = process.env.E2E_STAFF_USERNAME ?? 'staff';
const STAFF_PASSWORD = process.env.E2E_STAFF_PASSWORD ?? 'replace-before-seeding';
const ADMIN_USERNAME = process.env.E2E_ADMIN_USERNAME ?? 'admin';
// The browser checks in ci.yml name only the seed's password for the owner.
const ADMIN_PASSWORD =
  process.env.E2E_ADMIN_PASSWORD ??
  process.env.SEED_ADMIN_PASSWORD ??
  'replace-before-seeding';
const TAG = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;

let items: Record<'milk' | 'syrup', SeededItem>;

test.beforeAll(() => {
  const item = (name: string, unit: string, countMethod: 'LEVEL' | 'QUANTITY') => ({
    name: `${name} ${TAG}`,
    unit,
    countMethod,
    critical: true,
    par: null,
  });
  items = seedInventoryItems(TAG, {
    milk: item('QA Milk', 'carton', 'QUANTITY'),
    syrup: item('QA Syrup', 'container', 'LEVEL'),
  }) as typeof items;
  // Without a target, the page asks for one before it saves.
  runPrisma(`
    await prisma.parLevel.createMany({
      data: ['NORMAL', 'PEAK'].map((dayType) => ({
        inventoryItemId: ${JSON.stringify(items.syrup.id)},
        dayType,
        parLevel: 'HALF',
      })),
    });
  `);
});

async function openItem(page: Page, item: SeededItem): Promise<void> {
  await page.goto('/sign-in');
  await page.locator('#username').fill(ADMIN_USERNAME);
  await page.locator('#password').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.goto(`/inventory/items/${item.id}/edit`);
  await page.getByLabel('Measured in').selectOption('ML');
}

test('SizeBox_WithRealKeysAndPaste_TakesNumbersOnly @browsers', async ({ page }) => {
  await openItem(page, items.syrup);
  const size = page.getByLabel('The open one, when full, holds (ml)');
  const message = page.getByText('Enter a whole number from 1 to 1,000,000.');

  await size.click();
  await page.keyboard.type('7a50 ml');
  await expect(size).toHaveValue('750 ');
  await expect(message).toBeHidden();

  // In the middle, the letter is refused and the cursor stays.
  await size.fill('750');
  await size.press('ArrowLeft');
  await size.press('ArrowLeft');
  await page.keyboard.type('x9');
  await expect(size).toHaveValue('7950');

  await size.fill('');
  await page.keyboard.type('1.5');
  await expect(size).toHaveValue('1.5');
  await expect(message).toBeVisible();

  // A real paste, from another box of the page.
  const name = page.locator('#inventory-item-size');
  await name.fill('750 ml');
  await name.press('ControlOrMeta+a');
  await name.press('ControlOrMeta+c');
  await size.fill('');
  await expect(message).toBeHidden();
  await size.press('ControlOrMeta+v');
  await expect(size).toHaveValue('750 ml');
  await expect(message).toBeVisible();
});

/** Types a wrong size, then gives the place of a choice that its message moves. */
async function leaveWrongFor(page: Page) {
  // In one column every new line moves what is below it.
  await page.setViewportSize({ width: 390, height: 844 });
  await openItem(page, items.milk);
  await page.getByLabel('Pack name').selectOption('case');
  await page.getByLabel('One sealed case holds (ml)').click();
  await page.keyboard.type('0');
  const cases = page.getByRole('radio', { name: /^Cases/ });
  const choice = page.locator('.item-sizes-choice').filter({ has: cases });
  await choice.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  const top = async () => (await choice.boundingBox())!.y;
  const before = await top();
  const { x, width } = (await choice.boundingBox())!;
  return {
    at: [x + width / 2, before + 5] as const,
    async expectChosen() {
      await expect(cases).toBeChecked();
      await expect(
        page.getByText('Enter a whole number from 1 to 1,000,000.'),
      ).toBeVisible();
      // Without this, the test could not fail.
      expect(await top()).toBeGreaterThan(before + 5);
    },
  };
}

test('SizeBox_LeftWrongByATap_DoesNotLoseTheTap @browsers', async ({ page }) => {
  const { at, expectChosen } = await leaveWrongFor(page);
  await page.mouse.move(...at);
  await page.mouse.down();
  await page.waitForTimeout(120);
  await page.mouse.up();
  await expectChosen();
});

test.describe('with a finger', () => {
  test.use({ hasTouch: true });

  test('SizeBox_LeftWrongByAFinger_DoesNotLoseTheTap @browsers', async ({ page }) => {
    const { at, expectChosen } = await leaveWrongFor(page);
    await page.touchscreen.tap(...at);
    await expectChosen();
  });
});

test('UnitList_AnotherWord_OpensItsBoxWithTheFocus @browsers', async ({ page }) => {
  await openItem(page, items.syrup);
  const unit = page.locator('#inventory-item-unit');
  await expect(unit).toHaveValue('container');
  await unit.selectOption('Another word…');
  const own = page.getByLabel('Your word for the unit');
  await expect(own).toBeFocused();
  await page.keyboard.type('canister');
  await expect(own).toHaveValue('canister');
  await page.getByRole('button', { name: 'Save stock item' }).click();
  await expect(page).toHaveURL(/\/inventory(\?|$)/);

  await page.goto(`/inventory/items/${items.syrup.id}/edit`);
  await expect(own).toHaveValue('canister');
  await expect(own).not.toBeFocused();
});

test('HowToCount_OnTheCount_KeepsEveryNumber @browsers', async ({ page }) => {
  resetInventoryOperations();
  const maya = seedStaffMembers({
    maya: { displayName: `Maya ${TAG}`, isActive: true },
  }).maya!;
  openBusinessDay(maya.id);
  await page.goto('/staff/sign-in');
  await page.getByRole('button', { name: 'Use Username and Password' }).click();
  await expect(page.locator('#staff-username')).toBeFocused();
  await page.locator('#staff-username').fill(STAFF_USERNAME);
  await page.locator('#staff-password').fill(STAFF_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/pos(\/order)?$/);
  await page.goto('/pos/closing');
  await page.getByRole('button', { name: '2. Storage', exact: true }).click();
  const milk = page.getByLabel(`Storage for ${items.milk.name}`);
  await milk.fill('24');
  const row = page.locator('.staff-count-row').filter({ hasText: items.milk.name });
  const top = async () => Math.round((await row.boundingBox())!.y);
  const help = page.getByRole('button', { name: 'How to count' });
  await help.scrollIntoViewIfNeeded();
  const before = await top();

  await help.click();
  const window = page.getByRole('dialog', { name: 'How to count in storage' });
  await expect(window).toBeVisible();
  // All of it can be read on the iPad without a second scroll area.
  await expect(window.getByText('Nothing left')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(window).toBeHidden();
  await expect(help).toBeFocused();
  await expect(milk).toHaveValue('24');
  expect(await top()).toBe(before);
});
