import { expect, test, type Page } from '@playwright/test';
import { runPrisma, shopToday } from './fixtures/reporting-seed';
import {
  openOrderDay,
  readOrders,
  resetOrderWorld,
  seedOrderStaff,
  seedShopCategory,
} from './fixtures/take-order';

/**
 * Extra and fewer coffee shots (ADR 0039): the owner enters what one shot uses,
 * staff change the shots of one drink, and the owner reads it in the report. The
 * sums and the refusals are in the API tests.
 */

const RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 10_000)}`;
const BEANS = `Coffee beans ${RUN}`;

let shop: ReturnType<typeof seedShopCategory>;
let openerId: string;
let beansId: string;

test.beforeAll(() => {
  shop = seedShopCategory(RUN);
  openerId = seedOrderStaff(`QA Shots Opener ${RUN}`).id;
  beansId = runPrisma(`
    const tag = ${JSON.stringify(RUN)};
    const stock = await prisma.stockCategory.create({
      data: { name: 'Shots ' + tag, sortWeight: 900 },
    });
    const item = (name, data) => prisma.inventoryItem.create({
      data: {
        name, sku: 'E2E-SHOTS-' + name, categoryId: stock.id,
        countMethod: 'LEVEL', packName: 'bag', ...data,
        parLevels: { create: ['NORMAL', 'PEAK'].map((dayType) => ({
          dayType, parLevel: 'HALF',
        })) },
      },
    });
    const beans = await item(${JSON.stringify(BEANS)}, {
      unit: 'bag', baseUnit: 'G', fullSize: 1000, packSize: 1000,
    });
    const milk = await item('Milk ' + tag, {
      unit: 'carton', baseUnit: 'ML', fullSize: 1000, packSize: 1000,
    });
    const owner = await prisma.user.findFirstOrThrow({ where: { role: 'ADMIN' } });
    const recipe = async (name, itemId, baseUnit) => {
      const drink = await prisma.product.findFirstOrThrow({
        where: { name }, include: { variants: true },
      });
      await prisma.recipeSave.create({
        data: {
          clientGeneratedId: crypto.randomUUID(), productId: drink.id, number: 1,
          startsOn: new Date('2026-01-01T00:00:00.000Z'), savedByUserId: owner.id,
          versions: { create: drink.variants.map(({ id }) => ({
            productVariantId: id,
            lines: { create: {
              inventoryItemId: itemId, use: 'AMOUNT', amountParts: 9 * 240, baseUnit,
            } },
          })) },
        },
      });
    };
    await recipe(${JSON.stringify(shop.productNames[0])}, beans.id, 'G');
    await recipe(${JSON.stringify(shop.productNames[1])}, milk.id, 'ML');
    process.stdout.write(beans.id);
  `).trim();
});

// A drink with a recipe cannot be deleted, and the next file clears the drinks.
test.afterAll(() => {
  runPrisma(`
    const product = { category: { name: ${JSON.stringify(shop.categoryName)} } };
    await prisma.recipeVersion.deleteMany({ where: { recipeSave: { product } } });
    await prisma.recipeSave.deleteMany({ where: { product } });
    await prisma.inventoryItem.updateMany({
      where: { category: { name: ${JSON.stringify(`Shots ${RUN}`)} } },
      data: { active: false, shotParts: null },
    });
  `);
});

function setShotAmount(grams: number | null): void {
  runPrisma(`
    await prisma.inventoryItem.update({
      where: { id: ${JSON.stringify(beansId)} },
      data: { shotParts: ${grams === null ? 'null' : grams * 240} },
    });
  `);
}

test.beforeEach(() => {
  resetOrderWorld();
  openOrderDay({ businessDate: shopToday(), openedByStaffMemberId: openerId });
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
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Take order');
}

async function signInAsOwner(page: Page): Promise<void> {
  await page.goto('/sign-in');
  await page.locator('#username').fill(process.env.E2E_ADMIN_USERNAME ?? 'admin');
  await page
    .locator('#password')
    .fill(
      process.env.E2E_ADMIN_PASSWORD ??
        process.env.SEED_ADMIN_PASSWORD ??
        'replace-before-seeding',
    );
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

const add = (page: Page, drink: number) =>
  page
    .getByRole('group', { name: `Sizes for ${shop.productNames[drink]!}`, exact: true })
    .getByRole('button', { name: /^16oz/ })
    .click();
const lines = (page: Page) => page.getByRole('complementary').getByRole('article');
const shots = (page: Page) => page.getByRole('group', { name: 'Coffee shots' });

test('Shots_FromTheOwnersAmountToTheReport', async ({ browser }) => {
  setShotAmount(null);
  const owner = await (await browser.newContext()).newPage();
  const staff = await (
    await browser.newContext({ viewport: { width: 1180, height: 734 } })
  ).newPage();

  await signInAsStaff(staff);
  await add(staff, 0);
  await lines(staff).getByRole('button', { name: /^Edit / }).click();
  await expect(staff.getByRole('dialog')).toBeVisible();
  await expect(shots(staff)).toHaveCount(0);
  await staff.getByRole('button', { name: /^Remove / }).click();
  await expect(lines(staff)).toHaveCount(0);

  await signInAsOwner(owner);
  await owner.goto(`/inventory/items/${beansId}/edit`);
  const amount = owner.getByLabel('One coffee shot uses (g)');
  await amount.pressSequentially('4.55');
  await amount.press('Tab');
  await expect(owner.getByText(/^Enter a number from 0.1 to 100/)).toBeVisible();
  await amount.fill('4.5');
  await owner.getByRole('button', { name: /^Save/ }).click();
  await expect(owner).not.toHaveURL(/\/edit/);
  await owner.goto(`/inventory/items/${beansId}/edit`);
  await expect(amount).toHaveValue('4.5');

  // One with an extra shot, and the same drink again as usual.
  await add(staff, 0);
  await lines(staff).getByRole('button', { name: /^Edit / }).click();
  await shots(staff).getByText('1 extra', { exact: true }).click();
  await staff.getByRole('button', { name: 'Save line' }).click();
  await expect(staff.getByRole('dialog')).toHaveCount(0);
  await expect(lines(staff)).toContainText('1 extra shot');
  await add(staff, 0);
  await expect(lines(staff)).toHaveCount(2);
  await expect(lines(staff).filter({ hasText: 'extra shot' })).toHaveCount(1);

  // One of the two plain drinks gets fewer shots, done as the window says.
  const plain = lines(staff).filter({ hasNotText: 'shot' });
  await plain.getByRole('button', { name: /^Increase / }).click();
  await expect(plain.getByLabel('Quantity 2')).toBeVisible();
  await plain.getByRole('button', { name: /^Edit / }).click();
  await expect(shots(staff)).toContainText(
    'For only one: close this, set the quantity to 1, choose the shots, then add the other drink again.',
  );
  await staff.getByRole('button', { name: 'Cancel' }).click();
  await plain.getByRole('button', { name: /^Decrease / }).click();
  await expect(plain.getByLabel('Quantity 1')).toBeVisible();
  await plain.getByRole('button', { name: /^Edit / }).click();
  await shots(staff).getByText('1 less', { exact: true }).click();
  await staff.getByRole('button', { name: 'Save line' }).click();
  await expect(lines(staff).filter({ hasText: '1 less shot' })).toHaveCount(1);
  await add(staff, 0);
  await expect(lines(staff)).toHaveCount(3);

  // No coffee, no question.
  await add(staff, 1);
  await lines(staff)
    .filter({ hasText: shop.productNames[1]! })
    .getByRole('button', { name: /^Edit / })
    .click();
  await expect(staff.getByRole('dialog')).toBeVisible();
  await expect(shots(staff)).toHaveCount(0);
  await staff.getByRole('button', { name: 'Cancel' }).click();

  await staff.getByRole('button', { name: /^Charge ₱516/ }).click();
  await staff.getByLabel('Cash received (optional)').fill('516');
  // A press right after a window opens can be left out on purpose.
  await staff.waitForTimeout(800);
  await staff.getByRole('button', { name: 'Complete cash payment' }).click();
  await expect.poll(() => readOrders()[0]?.status).toBe('COMPLETED');

  await owner.goto('/reports');
  const report = owner.getByRole('table', { name: 'Coffee shots' });
  await expect(
    report.getByRole('row', { name: new RegExp(shop.productNames[0]!) }).getByRole('cell'),
  ).toHaveText(['1', '1', '0', '0']);
  await expect(report.getByRole('row')).toHaveCount(3);
  await owner.setViewportSize({ width: 360, height: 640 });
  const totals = report.getByRole('row', { name: /^Total/ });
  await totals.scrollIntoViewIfNeeded();
  await expect(totals).toBeInViewport({ ratio: 1 });
  for (const total of await totals.getByRole('cell').all()) {
    await expect(total).toBeInViewport({ ratio: 1 });
  }
  expect(
    await owner.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(0);
  await owner.setViewportSize({ width: 1280, height: 720 });

  await owner.goto('/order-history');
  await owner.getByRole('link', { name: /^Open order 1 / }).click();
  await expect(owner.getByRole('cell', { name: '1 extra shot' })).toBeVisible();
});

for (const size of [
  { width: 1180, height: 734 },
  { width: 360, height: 640 },
]) {
  test.describe(`at ${size.width}px`, () => {
    test.use({ viewport: size });

    test('Shots_InTheEditWindow_AreWholeAndEasyToTap @browsers', async ({ page }) => {
      setShotAmount(4.5);
      await signInAsStaff(page);
      await add(page, 0);
      if (size.width < 768) {
        await page.getByRole('button', { name: 'View order' }).click();
      }
      await lines(page).getByRole('button', { name: /^Increase / }).click();
      await expect(lines(page).getByLabel('Quantity 2')).toBeVisible();
      await lines(page).getByRole('button', { name: /^Edit / }).click();
      await expect(shots(page)).toBeInViewport({ ratio: 1 });
      await expect(shots(page)).toContainText('For each of the 2 drinks.');
      await expect(page.getByRole('button', { name: 'Save line' })).toBeInViewport({
        ratio: 1,
      });

      const choices = shots(page).locator('label');
      await expect(choices).toHaveText(['1 less', 'Normal', '1 extra', '2 extra']);
      for (const choice of await choices.all()) {
        const box = (await choice.boundingBox())!;
        expect(Math.round(box.height)).toBeGreaterThanOrEqual(44);
        expect(
          await choice.evaluate((label) => label.scrollWidth - label.clientWidth),
        ).toBeLessThanOrEqual(0);
      }
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      ).toBeLessThanOrEqual(0);

      await choices.nth(3).click();
      await expect(page.getByText('Stronger', { exact: true })).toHaveCount(0);
      await choices.nth(0).click();
      await page.getByRole('button', { name: 'Save line' }).click();
      await expect(lines(page)).toContainText('1 less shot each');
    });
  });
}
