import { expect, test, type Locator, type Page } from '@playwright/test';
import { runPrisma } from './fixtures/reporting-seed';

/**
 * The owner edits several rows in one go: each way back from an editor opens the
 * list with the same search, filters and order, at the same place. "Lists
 * remember the search" in docs/plans/stock-guide-and-owner-alerts/PLAN.md (AC16).
 */

const TAG = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const ROWS = 40;
const nameOf = (kind: string, row: number) =>
  `${kind} ${String(row).padStart(2, '0')} ${TAG}`;
const ITEM_CATEGORY = `Lists items ${TAG}`;
const PRODUCT_CATEGORY = `Lists products ${TAG}`;

test.beforeAll(() => {
  runPrisma(`
    const names = (kind) => Array.from({ length: ${ROWS} }, (_, index) =>
      kind + ' ' + String(index + 1).padStart(2, '0') + ' ${TAG}');
    const stock = await prisma.stockCategory.create({
      data: { name: '${ITEM_CATEGORY}', sortWeight: 900 },
    });
    for (const name of names('Item')) {
      await prisma.inventoryItem.create({ data: {
        name, sku: 'E2E-' + name, categoryId: stock.id, unit: 'pcs',
        countMethod: 'QUANTITY',
        parLevels: { create: ['NORMAL', 'PEAK'].map((dayType) => ({ dayType, parQty: 10 })) },
      } });
    }
    const menu = await prisma.category.create({
      data: { name: '${PRODUCT_CATEGORY}', sortWeight: 900 },
    });
    for (const name of names('Drink')) {
      await prisma.product.create({ data: {
        name, sku: 'E2E-' + name, categoryId: menu.id,
        variants: { create: { name: 'Solo', priceCents: 12000, sortWeight: 10 } },
      } });
    }
    await prisma.staffMember.createMany({ data: [
      { displayName: 'Person A ${TAG}' },
      { displayName: 'Person B ${TAG}' },
      { displayName: 'Person C ${TAG}', isActive: false },
    ] });
  `);
});

test.afterAll(() => {
  runPrisma(`
    const items = { category: { name: '${ITEM_CATEGORY}' } };
    await prisma.parLevel.deleteMany({ where: { inventoryItem: items } });
    await prisma.inventoryItem.deleteMany({ where: items });
    await prisma.stockCategory.deleteMany({ where: { name: '${ITEM_CATEGORY}' } });
    const products = { category: { name: '${PRODUCT_CATEGORY}' } };
    await prisma.productVariant.deleteMany({ where: { product: products } });
    await prisma.product.deleteMany({ where: products });
    await prisma.category.deleteMany({ where: { name: '${PRODUCT_CATEGORY}' } });
    await prisma.staffMember.deleteMany({ where: { displayName: { endsWith: '${TAG}' } } });
  `);
});

test.beforeEach(async ({ page }) => {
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
});

const row = (page: Page, name: string) =>
  page.getByRole('row').filter({ hasText: name });
const edit = (page: Page, name: string) =>
  row(page, name).getByRole('link', { name: 'Edit' });
const clearFilters = (page: Page) =>
  page
    .getByRole('region', { name: /^Filter / })
    .getByRole('button', { name: 'Clear filters' });
const scrolled = (page: Page) => page.evaluate(() => window.scrollY);

async function topOf(locator: Locator): Promise<number> {
  return (await locator.boundingBox())!.y;
}

/** The list is on screen again, and this row is where it was. */
async function expectSamePlace(page: Page, name: string, top: number) {
  await expect(row(page, name)).toBeInViewport();
  await expect
    .poll(async () => Math.abs((await topOf(row(page, name))) - top))
    .toBeLessThan(4);
}

const SCREENS = [
  ['computer', { width: 1440, height: 900 }],
  ['phone', { width: 390, height: 844 }],
] as const;

for (const [screen, viewport] of SCREENS) {
  test.describe(`on a ${screen}`, () => {
    test.use({ viewport });

    test('Inventory keeps its search, filters and place after Back, Cancel and Save @browsers', async ({
      page,
    }) => {
      const kind = 'Item';
      const [near, target] = [nameOf(kind, 24), nameOf(kind, 25)];
      const before = Number(
        runPrisma(`
          const items = { name: { endsWith: '${TAG}' } };
          await prisma.inventoryItem.updateMany({ where: items, data: { critical: false } });
          process.stdout.write(String(await prisma.inventoryItem.count({ where: items })));
        `),
      );
      await page.goto('/inventory');
      await page.getByLabel('Item name').fill(TAG);
      await page
        .getByRole('combobox', { name: 'Category' })
        .selectOption({ label: ITEM_CATEGORY });
      await page.getByRole('combobox', { name: 'Critical' }).selectOption('No');
      await page.getByRole('combobox', { name: 'Status' }).selectOption('Active');
      await expect(page).toHaveURL(/critical=false&active=true$/);
      const address = page.url();

      async function expectSameList(items: number) {
        await expect(page).toHaveURL(address);
        await expect(page.getByLabel('Item name')).toHaveValue(TAG);
        await expect(
          page.getByRole('combobox', { name: 'Critical' }),
        ).toHaveValue('false');
        await expect(page.getByText(`${items} items`, { exact: true })).toHaveCount(1);
      }

      // The links carry the last filter, so the page shows it by now.
      await expect(edit(page, target)).toHaveAttribute('href', /active=true/);
      await edit(page, target).evaluate((link) =>
        link.scrollIntoView({ block: 'center' }),
      );
      const top = await topOf(row(page, near));

      for (const leave of ['Back', 'Cancel', 'Save stock item'] as const) {
        await edit(page, target).click();
        await expect(
          page.getByRole('heading', { name: `Edit ${target}` }),
        ).toBeVisible();
        if (leave === 'Back') await page.goBack();
        else if (leave === 'Cancel') {
          await page.getByRole('link', { name: 'Cancel' }).click();
        } else {
          await page.getByLabel('Size', { exact: true }).fill(`new ${screen}`);
          await page.getByRole('button', { name: leave }).click();
        }
        await expectSameList(before);
        await expectSamePlace(page, near, top);
        // The keyboard goes on from the row that was opened.
        await expect(edit(page, target)).toBeFocused();
      }
      await expect(row(page, target)).toContainText(`new ${screen}`);

      // It no longer fits the filter, so it leaves the list and nothing jumps.
      const leaving = nameOf(kind, 26);
      await edit(page, leaving).click();
      await page.getByRole('switch', { name: 'Critical' }).click();
      await page.getByRole('button', { name: 'Save stock item' }).click();
      await expectSameList(before - 1);
      await expect(row(page, leaving)).toHaveCount(0);
      await expectSamePlace(page, near, top);
    });

    test('Products keeps its search, filters, order and place after Back, Cancel and Save', async ({
      page,
    }) => {
      const [near, target] = [nameOf('Drink', 16), nameOf('Drink', 15)];
      await page.goto('/catalog/products');
      await page.getByRole('searchbox', { name: 'Product name' }).fill(TAG);
      await page
        .getByRole('combobox', { name: 'On the menu' })
        .selectOption('Active');
      // The columns move when the shorter list arrives.
      await expect(page.getByText(`${ROWS} products`, { exact: true })).toBeVisible();
      if (screen === 'phone') {
        await page.getByLabel('Sort by').selectOption('Product name');
        await page.getByLabel('Direction').selectOption('Z to A');
      } else {
        const heading = page.getByRole('button', { name: /^Product name, / });
        await heading.click();
        await expect(heading).toHaveAccessibleName(/sorted ascending$/);
        await heading.click();
      }
      await expect(page).toHaveURL(/sort=name&direction=desc/);
      const address = page.url();
      await expect(page.getByRole('row').nth(1)).toContainText(nameOf('Drink', 40));

      // The links carry the last order, so the page shows it by now.
      await expect(edit(page, target)).toHaveAttribute('href', /direction=desc/);
      await edit(page, target).evaluate((link) =>
        link.scrollIntoView({ block: 'center' }),
      );
      const top = await topOf(row(page, near));
      for (const leave of ['Back', 'Cancel', 'Save product'] as const) {
        await edit(page, target).click();
        await expect(
          page.getByRole('heading', { name: `Edit ${target}` }),
        ).toBeVisible();
        if (leave === 'Back') await page.goBack();
        else if (leave === 'Cancel') {
          await page.getByRole('link', { name: 'Cancel' }).click();
        } else {
          await page.getByRole('button', { name: leave }).first().click();
        }
        await expect(page).toHaveURL(address);
        await expect(page.getByRole('searchbox', { name: 'Product name' })).toHaveValue(TAG);
        await expectSamePlace(page, near, top);
        await expect(page.getByRole('row').nth(1)).toContainText(
          nameOf('Drink', 40),
        );
      }
    });

    test('a list left at its top opens at its top after a save far down the editor @browsers', async ({
      page,
    }) => {
      const target = nameOf('Drink', 1);
      await page.goto(`/catalog/products?search=${TAG}`);
      await expect(edit(page, target)).toBeVisible();
      expect(await scrolled(page)).toBe(0);
      // A real click would first scroll to a link that is below the screen.
      await edit(page, target).dispatchEvent('click');
      await page.getByRole('button', { name: 'Save product' }).last().click();
      await expect(page).toHaveURL(/\/catalog\/products\?search=/);
      await expect(edit(page, target)).toBeFocused();
      expect(await scrolled(page)).toBe(0);
      await expect(page.getByText(`${target} was saved.`)).toBeInViewport();
    });
  });
}

test('a deleted item leaves the list where it was', async ({ page }) => {
  const [near, target] = [nameOf('Item', 30), nameOf('Item', 31)];
  await page.goto(`/inventory?search=${TAG}`);
  await edit(page, target).evaluate((link) =>
    link.scrollIntoView({ block: 'center' }),
  );
  const top = await topOf(row(page, near));
  await edit(page, target).click();
  await page.getByRole('button', { name: 'Delete stock item' }).click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Delete stock item' })
    .click();
  await expect(page).toHaveURL(new RegExp(`/inventory\\?search=${TAG}$`));
  await expectSamePlace(page, near, top);
  await expect(row(page, target)).toHaveCount(0);
});

test('a menu link opens the whole list at the top, and Back returns to the place', async ({
  page,
}) => {
  const target = nameOf('Item', 35);
  await page.goto('/inventory');
  await page.getByLabel('Item name').fill(TAG);
  // The links carry the search, so the page shows it by now.
  await expect(edit(page, target)).toHaveAttribute('href', new RegExp(TAG));
  await edit(page, target).evaluate((link) =>
    link.scrollIntoView({ block: 'center' }),
  );
  const top = await topOf(row(page, target));
  await page
    .getByRole('navigation', { name: 'Administrator navigation' })
    .getByRole('link', { name: 'Inventory' })
    .click();
  await expect(page).toHaveURL(/\/inventory$/);
  await expect(page.getByLabel('Item name')).toHaveValue('');
  await expect(clearFilters(page)).toHaveCount(0);
  await expect.poll(() => scrolled(page)).toBe(0);

  await page.goBack();
  await expect(page.getByLabel('Item name')).toHaveValue(TAG);
  await expectSamePlace(page, target, top);
});

test('a person who already scrolls is not moved', async ({ page }) => {
  const target = nameOf('Item', 35);
  await page.goto(`/inventory?search=${TAG}`);
  await edit(page, target).evaluate((link) =>
    link.scrollIntoView({ block: 'center' }),
  );
  await edit(page, target).click();
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/inventory\/items\?/, async (route) => {
    await held;
    await route.continue();
  });
  await page.getByRole('link', { name: 'Cancel' }).click();
  await expect(page.getByText('Loading stock items…')).toBeVisible();
  await page.mouse.wheel(0, 40);
  release();
  await expect(edit(page, target)).toBeVisible();
  await expect(edit(page, target)).not.toBeInViewport();
});

test('typing in the search adds nothing to Back', async ({ page }) => {
  for (const [path, search] of [
    ['Products', 'Product name'],
    ['Inventory', 'Item name'],
    ['Staff', 'Search staff'],
  ] as const) {
    await page.goto('/dashboard');
    await page
      .getByRole('navigation', { name: 'Administrator navigation' })
      .getByRole('link', { name: path })
      .click();
    await page.getByRole('searchbox', { name: search }).pressSequentially('abc');
    await expect(page).toHaveURL(/search=abc$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/dashboard$/);
  }
});

test('Staff keeps its search, filter and order after another page', async ({
  page,
}) => {
  await page.goto('/staff');
  await page.getByLabel('Search staff').fill(TAG);
  await page.getByRole('combobox', { name: 'Status' }).selectOption('Active');
  await page.getByRole('button', { name: /^Name, / }).click();
  const names = page.getByRole('row').filter({ hasText: TAG });
  await expect(names).toHaveText([/Person B/, /Person A/]);

  await page
    .getByRole('navigation', { name: 'Administrator navigation' })
    .getByRole('link', { name: 'Products' })
    .click();
  await expect(page.getByRole('heading', { name: 'Products' })).toBeVisible();
  await page.goBack();
  await expect(page.getByLabel('Search staff')).toHaveValue(TAG);
  await expect(names).toHaveText([/Person B/, /Person A/]);

  await clearFilters(page).click();
  await expect(page.getByLabel('Search staff')).toHaveValue('');
  await expect(row(page, `Person C ${TAG}`)).toBeVisible();
  await expect(clearFilters(page)).toHaveCount(0);
  // The order is not a filter.
  await expect(page.getByRole('button', { name: /^Name, / })).toHaveAccessibleName(
    /sorted descending$/,
  );
});

test('Reports keeps its dates after another page', async ({ page }) => {
  await page.goto('/reports');
  await page.getByLabel('From').fill('2026-01-05');
  await page.getByLabel('To', { exact: true }).fill('2026-01-09');
  await expect(page).toHaveURL(/from=2026-01-05&to=2026-01-09/);
  await page
    .getByRole('navigation', { name: 'Administrator navigation' })
    .getByRole('link', { name: 'Products' })
    .click();
  await expect(page.getByRole('heading', { name: 'Products' })).toBeVisible();
  await page.goBack();
  await expect(page.getByLabel('From')).toHaveValue('2026-01-05');
  await expect(page.getByLabel('To', { exact: true })).toHaveValue('2026-01-09');
});

test('an unknown filter in the address is ignored', async ({ page }) => {
  await page.goto(
    `/inventory?search=${TAG}&category=nonsense&critical=perhaps&active=x&countMethod=y`,
  );
  await expect(page.getByText(/^\d+ items$/)).toBeVisible();
  await expect(row(page, nameOf('Item', 1))).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Category' })).toHaveValue('');
  await expect(page.getByRole('alert')).toHaveCount(0);
});
