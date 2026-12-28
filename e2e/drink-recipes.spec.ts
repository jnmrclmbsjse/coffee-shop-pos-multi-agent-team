import { expect, test, type Page } from '@playwright/test';
import {
  businessDateToday,
  openBusinessDay,
  seedStaffMembers,
} from './fixtures/inventory-operations';
import { runPrisma } from './fixtures/reporting-seed';

/**
 * The owner writes a recipe on the product page, finds it again after a reload,
 * and copies it to another drink. Dates, refusals and two owners at once are
 * covered by `apps/api/src/recipes/recipes.integration.spec.ts`.
 */

const ADMIN_USERNAME = process.env.E2E_ADMIN_USERNAME ?? 'admin';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? 'replace-before-seeding';
const TAG = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const LATTE = `Spanish Latte ${TAG}`;
const MOCHA = `Mocha ${TAG}`;
const MILK = `Full cream milk ${TAG}`;
const CONDENSED = `Condensed milk ${TAG}`;
const STRAW = `Boba straw ${TAG}`;
const OAT = `Oat milk ${TAG}`;

let ids: { categoryId: string; stockCategoryId: string; latteId: string };

test.beforeAll(() => {
  const maya = seedStaffMembers({
    maya: { displayName: `Maya ${TAG}`, isActive: true },
  }).maya!;
  openBusinessDay(maya.id);
  ids = JSON.parse(
    runPrisma(`
      const tag = ${JSON.stringify(TAG)};
      const stock = await prisma.stockCategory.create({
        data: { name: 'Recipes ' + tag, sortWeight: 900 },
      });
      const bottle = {
        unit: 'bottle', countMethod: 'LEVEL', baseUnit: 'ML', fullSize: 360,
        packName: 'can', packSize: 360,
      };
      const piece = { unit: 'pc', countMethod: 'QUANTITY' };
      const items = [
        [${JSON.stringify(MILK)}, bottle],
        [${JSON.stringify(CONDENSED)}, bottle],
        [${JSON.stringify(STRAW)}, piece],
        [${JSON.stringify(OAT)}, { ...bottle, fullSize: null }],
      ];
      for (const [name, data] of items) {
        await prisma.inventoryItem.create({
          data: { ...data, name, sku: 'E2E-' + name, categoryId: stock.id },
        });
      }
      const category = await prisma.category.create({
        data: { name: 'Recipes ' + tag, sortWeight: 900 },
      });
      const drink = (name, sizes) => prisma.product.create({
        data: {
          name, sku: 'E2E-' + name, categoryId: category.id,
          variants: { create: sizes.map((size, index) => ({
            name: size, priceCents: 12000, sortWeight: index,
          })) },
        },
      });
      const latte = await drink(${JSON.stringify(LATTE)}, ['Regular', 'Large']);
      await drink(${JSON.stringify(MOCHA)}, ['Regular', 'Extra large']);
      process.stdout.write(JSON.stringify({
        categoryId: category.id, stockCategoryId: stock.id, latteId: latte.id,
      }));
    `),
  );
});

test.afterAll(() => {
  runPrisma(`
    const product = { categoryId: ${JSON.stringify(ids.categoryId)} };
    await prisma.recipeVersion.deleteMany({ where: { recipeSave: { product } } });
    await prisma.recipeSave.deleteMany({ where: { product } });
    await prisma.productVariant.deleteMany({ where: { product } });
    await prisma.product.deleteMany({ where: product });
    await prisma.category.delete({ where: { id: product.categoryId } });
    const categoryId = ${JSON.stringify(ids.stockCategoryId)};
    await prisma.inventoryItem.deleteMany({ where: { categoryId } });
    await prisma.stockCategory.delete({ where: { id: categoryId } });
  `);
});

async function signInAsOwner(page: Page): Promise<void> {
  await page.goto('/sign-in');
  await page.locator('#username').fill(ADMIN_USERNAME);
  await page.locator('#password').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

const recipe = (page: Page) => page.getByRole('region', { name: 'Recipe' });
const amount = (page: Page, item: string, size: string, unit = 'ml') =>
  recipe(page).getByRole('textbox', { name: `${item}, ${size} (${unit})` });

/** The day after the open day, as the page writes it. */
function tomorrow(): string {
  const date = new Date(`${businessDateToday()}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  const month = date.toLocaleString('en-AU', { month: 'long', timeZone: 'UTC' });
  return `${date.getUTCDate()} ${month.slice(0, 3)} ${date.getUTCFullYear()}`;
}

test('the owner saves a recipe, finds it again and copies it to another drink', async ({
  page,
}) => {
  await signInAsOwner(page);
  await page.goto(`/catalog/products`);
  await page.getByPlaceholder('Search product name').fill(TAG);
  await page.getByRole('button', { name: 'No ingredient list 2' }).click();
  await expect(page.getByRole('row')).toHaveCount(3);
  await page
    .getByRole('row', { name: new RegExp(LATTE) })
    .getByRole('link', { name: 'Edit' })
    .click();

  await expect(page).toHaveURL(/\/edit\?search=\w+&recipe=no-list#recipe$/);
  await expect(recipe(page)).toContainText('No recipe yet');
  await expect(recipe(page).getByRole('heading')).toBeInViewport();
  await recipe(page).getByRole('button', { name: 'Add ingredient' }).click();
  const window = page.getByRole('dialog', { name: 'Add ingredients' });
  await window.getByLabel('Search stock items').fill(TAG);
  await expect(window.getByRole('link', { name: /Enter its size first/ })).toBeVisible();
  await expect(window.getByRole('checkbox')).toHaveCount(3);
  for (const item of [MILK, CONDENSED, STRAW]) {
    await window.getByRole('checkbox', { name: new RegExp(item) }).check();
  }
  await window.getByRole('button', { name: 'Add 3' }).click();

  await amount(page, MILK, 'Regular').pressSequentially('150');
  await expect(amount(page, MILK, 'Regular')).toBeFocused();
  await amount(page, MILK, 'Large').fill('200');
  await amount(page, CONDENSED, 'Regular').fill('2.5');
  await amount(page, STRAW, 'Regular', 'pc').fill('1');
  await recipe(page)
    .getByRole('checkbox', { name: `Not used: ${STRAW}, Large` })
    .check();
  await expect(recipe(page)).toContainText('1 amount is missing');
  await recipe(page).getByRole('button', { name: 'Save recipe' }).click();
  await expect(recipe(page)).toContainText('Recipe saved');
  await expect(recipe(page)).toContainText(`Used from ${tomorrow()}`);

  await page.reload();
  await expect(amount(page, MILK, 'Regular')).toHaveValue('150');
  await expect(amount(page, MILK, 'Large')).toHaveValue('200');
  await expect(amount(page, CONDENSED, 'Regular')).toHaveValue('2.5');
  await expect(amount(page, CONDENSED, 'Large')).toHaveValue('');
  await expect(amount(page, STRAW, 'Large', 'pc')).toBeDisabled();

  await amount(page, MILK, 'Large').fill('210');
  await amount(page, MILK, 'Large').press('Enter');
  await expect(
    recipe(page).getByRole('button', { name: 'Save recipe' }),
  ).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(
    recipe(page).getByRole('link', { name: 'Back to the list' }),
  ).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/catalog\/products\?search=\w+&recipe=no-list$/);
  await page.getByPlaceholder('Search product name').fill(TAG);
  await page.getByRole('button', { name: 'Amount missing 1' }).click();
  await expect(page.getByRole('row', { name: new RegExp(LATTE) })).toBeVisible();
  await page.getByRole('button', { name: 'No ingredient list 1' }).click();
  await page
    .getByRole('row', { name: new RegExp(MOCHA) })
    .getByRole('link', { name: 'Edit' })
    .click();

  await recipe(page).getByRole('button', { name: 'Copy from another drink' }).click();
  const copy = page.getByRole('dialog', { name: 'Copy from another drink' });
  await copy.getByLabel('Drink').selectOption({ label: LATTE });
  await copy.getByRole('button', { name: 'Copy' }).click();
  await expect(recipe(page)).toContainText(`Copied 3 ingredients from ${LATTE}`);
  await expect(amount(page, MILK, 'Regular')).toHaveValue('150');
  await expect(amount(page, MILK, 'Extra large')).toHaveValue('');
  await expect(amount(page, STRAW, 'Extra large', 'pc')).toBeFocused();

  // Both leave the page: the link, and saving the product.
  const question = page.waitForEvent('dialog');
  const leaving = page.getByRole('link', { name: 'Products' }).last().click();
  const dialog = await question;
  expect(dialog.message()).toContain('not saved');
  await dialog.dismiss();
  await leaving;
  await expect(amount(page, MILK, 'Regular')).toHaveValue('150');

  await page.getByRole('button', { name: 'Save product' }).first().click();
  const saveQuestion = page.getByRole('alertdialog');
  await expect(saveQuestion).toContainText('not saved');
  await saveQuestion.getByRole('button', { name: 'Cancel' }).click();
  await expect(amount(page, MILK, 'Regular')).toHaveValue('150');

  await recipe(page).getByRole('button', { name: 'Save recipe' }).click();
  await expect(recipe(page)).toContainText('Recipe saved');
  await page.reload();
  await expect(amount(page, CONDENSED, 'Regular')).toHaveValue('2.5');
});
