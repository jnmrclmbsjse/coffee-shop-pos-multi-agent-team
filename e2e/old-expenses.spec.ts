import { expect, test, type Page } from '@playwright/test';
import {
  removeOldExpenses,
  seedOldExpenses,
  type OldExpensesFixture,
} from './fixtures/old-expenses';

const ADMIN_USERNAME = process.env.E2E_ADMIN_USERNAME ?? 'admin';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? 'replace-before-seeding';
const RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 10_000)}`;
const DATE = '2091-03-11';
const words = (text: string) => `${text} ${RUN}`;

let fixture: OldExpensesFixture | undefined;

test.beforeAll(() => {
  fixture = seedOldExpenses(RUN, DATE, [
    { description: words('Tube ice'), amountCents: 1_500 },
    { description: words('TUBE  ice'), amountCents: 2_500 },
    { description: words('Water and grab'), amountCents: 700, category: 'Misc' },
    { description: words('Sweldo'), amountCents: 9_000 },
  ]);
});

test.afterAll(() => {
  if (fixture) removeOldExpenses(fixture);
});

async function signInAsAdmin(page: Page): Promise<void> {
  await page.goto('/sign-in');
  await page.locator('#username').fill(ADMIN_USERNAME);
  await page.locator('#password').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

const report = `/reports/expenses?from=${DATE}&to=${DATE}`;
const row = (page: Page, text: string) =>
  page.getByRole('row').filter({ hasText: new RegExp(words(text), 'i') });
const choice = (page: Page, text: string) =>
  row(page, text).getByRole('combobox');
const total = (page: Page, category: string) =>
  page
    .getByRole('table', { name: 'Expenses by category' })
    .getByRole('row')
    .filter({ has: page.getByRole('cell', { name: category, exact: true }) });

test('the owner sorts old expenses, and the report follows', async ({ page }) => {
  await signInAsAdmin(page);
  await page.goto(report);
  await expect(total(page, 'Uncategorised')).toContainText('₱130.00');
  await expect(page.getByText(/^\d+ old expenses from all dates still need sorting\.$/)).toBeVisible();
  await page.getByRole('link', { name: 'Sort old expenses' }).click();

  await expect(
    page.getByRole('heading', { level: 1, name: 'Sort old expenses' }),
  ).toBeVisible();
  await expect(
    page
      .getByRole('navigation', { name: 'Administrator navigation' })
      .getByRole('link', { name: 'Reports' }),
  ).toHaveAttribute('aria-current', 'page');

  // The two spellings of ice are one row, with the category filled in.
  await expect(row(page, 'Tube ice')).toHaveCount(1);
  await expect(row(page, 'Tube ice')).toContainText('2 times');
  await expect(row(page, 'Tube ice')).toContainText('₱40.00');
  await expect(row(page, 'Tube ice')).toContainText('Suggested');
  const chosen = choice(page, 'Tube ice').locator('option:checked');
  await expect(chosen).toHaveText('Ice');
  await expect(row(page, 'Sweldo')).toContainText(
    'This does not change anyone’s pay.',
  );
  // It fits water and transport, so the owner chooses.
  const mixed = choice(page, 'Water and grab');
  await expect(mixed.locator('option:checked')).toHaveText('Choose a category');
  await mixed.selectOption({ label: 'Water' });

  await page.getByRole('button', { name: /^Save \d+ categories$/ }).click();
  const message = page.locator('.ui-notice.is-success');
  await expect(message).toContainText(/\d+ wordings sorted\./);
  await expect(message).toBeFocused();
  await expect(row(page, 'Tube ice')).toHaveCount(0);

  await page.goto(report);
  await expect(total(page, 'Ice')).toContainText('₱40.00');
  await expect(total(page, 'Water')).toContainText('₱7.00');
  await expect(total(page, 'Salary')).toContainText('₱90.00');
  await expect(total(page, 'Uncategorised')).toHaveCount(0);
  await expect(page.locator('.report-totals')).toContainText('₱137.00');

  // A choice can be changed again, and is not lost by a wrong tap.
  await page.goto('/reports/expenses/sort?tab=sorted');
  await expect(
    page.getByRole('button', { name: /^Save/ }),
  ).toHaveCount(0);
  await choice(page, 'Water and grab').selectOption({ label: 'Transport' });
  page.once('dialog', (dialog) => void dialog.dismiss());
  await page.getByRole('link', { name: 'Back to the expenses report' }).click();
  await expect(page).toHaveURL(/\/sort\?tab=sorted$/);
  await page.getByRole('button', { name: 'Save 1 category' }).click();
  await expect(message).toContainText('1 wording changed.');

  await page.goto(report);
  await expect(total(page, 'Transport')).toContainText('₱7.00');
  await expect(total(page, 'Water')).toHaveCount(0);
});

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
]) {
  test(`150 wordings stay easy to use at ${viewport.width}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await signInAsAdmin(page);
    const categories = ['Ice', 'Water', 'Transport', 'Supplies'].map((name) => ({
      id: name,
      name,
      isHidden: false,
      needsStaffName: false,
    }));
    await page.route(/\/old-expenses$/, (route) =>
      route.fulfill({
        json: {
          categories,
          wordings: Array.from({ length: 150 }, (_, index) => ({
            id: String(index),
            category: index % 3 ? null : 'Typed long ago by a person',
            description: `Made-up words number ${index} with a longer text`,
            entryCount: 1 + (index % 12),
            totalCents: 100_000 + index,
            firstDate: '2091-01-02',
            lastDate: '2091-02-03',
            savedCategoryId: null,
            suggestedCategoryId: index % 2 ? 'Ice' : null,
          })),
        },
        headers: {
          'access-control-allow-origin': new URL(page.url()).origin,
          'access-control-allow-credentials': 'true',
        },
      }),
    );
    await page.goto('/reports/expenses/sort');
    const lists = page.getByRole('combobox');
    await expect(lists).toHaveCount(150);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);

    if (viewport.width < 760) {
      // Many rows, so a card shows only the labels that it needs.
      const card = page.getByRole('row').filter({ hasText: 'number 1 with' });
      expect((await card.boundingBox())!.height).toBeLessThan(200);
    }

    // On a small laptop the words stay whole, and the table fits.
    await page.setViewportSize({ width: 1024, height: 768 });
    const words = page.getByRole('rowheader').first().locator('div');
    expect((await words.boundingBox())!.width).toBeGreaterThanOrEqual(128);
    await expect(page.getByText(/Swipe the table/)).toHaveCount(0);
    await page.setViewportSize(viewport);

    // The bar shows at the top of the list, above the menu of a phone.
    const save = page.getByRole('button', { name: 'Save 75 categories' });
    await expect(save).toBeInViewport({ ratio: 1 });
    await save.click({ trial: true });

    // Neither the bar nor the menu covers a list that has the focus.
    for (const index of [20, 90, 149]) {
      const list = lists.nth(index);
      await list.focus();
      await expect(list).toBeInViewport({ ratio: 1 });
      await list.click({ trial: true });
      expect((await list.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }

    const took = await lists.first().evaluate(async (list) => {
      const start = performance.now();
      (list as HTMLSelectElement).value = 'Water';
      list.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      return performance.now() - start;
    });
    await expect(
      page.getByRole('button', { name: 'Save 76 categories' }),
    ).toBeVisible();
    // Far above the usual time, so a busy computer does not fail it.
    expect(took).toBeLessThan(1_000);
  });
}
