import { expect, test, type Page } from '@playwright/test';
import {
  openBusinessDayDirect,
  resetBusinessDayWorld,
  seedStaffMembers,
} from './fixtures/business-day';
import {
  cleanupExpenseReportFixture,
  seedExpenseReportFixture,
  type ExpenseReportFixture,
} from './fixtures/reporting-seed';

test.describe.configure({ mode: 'serial' });

const ADMIN_USERNAME = process.env.E2E_ADMIN_USERNAME ?? 'admin';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? 'replace-before-seeding';
const STAFF_USERNAME = process.env.E2E_STAFF_USERNAME ?? 'staff';
const STAFF_PASSWORD = process.env.E2E_STAFF_PASSWORD ?? 'replace-before-seeding';
const API_BASE_URL = process.env.E2E_API_URL ?? 'http://127.0.0.1:3000';
const RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 10_000)}`;

let fixture: ExpenseReportFixture | undefined;

async function signInAsAdmin(page: Page): Promise<void> {
  await page.goto('/sign-in');
  await page.locator('#username').fill(ADMIN_USERNAME);
  await page.locator('#password').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

async function signInAsStaff(page: Page): Promise<void> {
  await page.goto('/staff/sign-in');
  await page.getByRole('button', { name: 'Use Username and Password' }).click();
  const username = page.getByLabel('Username', { exact: true });
  // The page moves the cursor here a moment later. Typing before that can put
  // the password in this field.
  await expect(username).toBeFocused();
  await username.fill(STAFF_USERNAME);
  await page.getByLabel('Password', { exact: true }).fill(STAFF_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/pos(\/order)?$/);
}

test.describe('admin expenses report', () => {
  test.beforeAll(() => {
    fixture = seedExpenseReportFixture(RUN);
  });

  test.afterAll(() => {
    cleanupExpenseReportFixture(fixture);
  });

  test('shows the effective categorized breakdown and matches Sales cash expenses', async ({
    page,
  }) => {
    if (!fixture) throw new Error('Expense report fixture was not seeded');
    await signInAsAdmin(page);
    await page.goto('/reports');
    const expensesTab = page.getByRole('link', { name: 'Expenses' });
    await expect(expensesTab).toBeVisible();
    await expensesTab.click();
    await expect(page).toHaveURL(/\/reports\/expenses$/);

    await page.getByRole('textbox', { name: 'From' }).fill(fixture.from);
    await page.getByRole('textbox', { name: 'To' }).fill(fixture.to);
    await page.getByRole('button', { name: 'Apply range' }).click();
    await expect(page.getByRole('heading', { name: 'Expense entries' })).toBeVisible();

    await expect(page.getByText('₱130.00')).toBeVisible();
    const categories = page.getByRole('table', { name: 'Expenses by category' });
    const categoryRows = categories.locator('tbody tr');
    await expect(categoryRows).toHaveCount(3);
    await expect(categoryRows.nth(0)).toContainText('Supplies');
    await expect(categoryRows.nth(0)).toContainText('₱80.00');
    await expect(categories).toContainText('Utilities');
    await expect(categories).toContainText('Uncategorized');

    const entries = page.getByRole('table', { name: 'Expense entries' });
    await expect(entries.locator('tbody tr')).toHaveCount(3);
    await expect(entries).toContainText('Corrected cup cost');
    await expect(entries).toContainText('Amended');
    await expect(entries).not.toContainText('Original cup cost');
    await expect(entries).not.toContainText('Wrongly filed payout');
    await expect(entries).toContainText('Closed');

    const [expenseResponse, salesResponse] = await Promise.all([
      page.request.get(
        `${API_BASE_URL}/reporting/expenses?from=${fixture.from}&to=${fixture.to}`,
      ),
      page.request.get(
        `${API_BASE_URL}/reporting/report?from=${fixture.from}&to=${fixture.to}`,
      ),
    ]);
    expect(expenseResponse.ok()).toBe(true);
    expect(salesResponse.ok()).toBe(true);
    const expenseReport = (await expenseResponse.json()) as {
      totalCents: number;
    };
    const salesReport = (await salesResponse.json()) as {
      dailyReconciliation: Array<{ cashExpensesCents: number }>;
    };
    expect(expenseReport.totalCents).toBe(fixture.expectedTotalCents);
    expect(
      salesReport.dailyReconciliation.reduce(
        (total, day) => total + day.cashExpensesCents,
        0,
      ),
    ).toBe(expenseReport.totalCents);
  });

  test('staff cannot open the page or call the endpoint', async ({ page }) => {
    if (!fixture) throw new Error('Expense report fixture was not seeded');
    await signInAsStaff(page);
    const response = await page.request.get(
      `${API_BASE_URL}/reporting/expenses?from=${fixture.from}&to=${fixture.to}`,
      { failOnStatusCode: false },
    );
    expect(response.status()).toBe(403);

    await page.goto('/reports/expenses');
    await expect(page).not.toHaveURL(/\/reports\/expenses$/);
    await expect(page.getByRole('heading', { name: 'Expenses' })).toHaveCount(0);
  });
});

test('the owner adds a button, staff use it, and a new name or hiding it keeps the entry', async ({
  page,
  browser,
}) => {
  const name = `Gas ${RUN}`;
  const newName = `Fuel ${RUN}`;
  const businessDate = '2027-06-15';
  const { maya } = seedStaffMembers({
    maya: { displayName: `QA Maya ${RUN}`, isActive: true },
  });
  const openDay = () => {
    resetBusinessDayWorld();
    openBusinessDayDirect({
      businessDate,
      dayType: 'NORMAL',
      openingFloatCents: 0,
      openedByStaffMemberId: maya!.id,
    });
  };
  openDay();

  await signInAsAdmin(page);
  await page.goto('/reports/expenses');
  await page.getByRole('button', { name: 'Expense buttons' }).click();
  const list = page.getByRole('dialog', { name: 'Expense buttons' });
  await expect(list.getByRole('listitem')).not.toHaveCount(0);
  await list.getByRole('button', { name: 'Add a button' }).click();
  const editor = page.getByRole('dialog', { name: 'Add a button' });
  await editor.getByLabel(/^Name/).fill(name);
  await editor.getByRole('button', { name: 'Add a ready amount' }).click();
  await editor.getByLabel('Label (optional)').fill('One tank');
  await editor.getByLabel(/^Amount in pesos/).fill('12.50');
  await editor.getByRole('button', { name: 'Save' }).click();
  const row = list.getByRole('listitem').filter({ hasText: name });
  await expect(row).toContainText('One tank ₱12.50');

  const staffContext = await browser.newContext();
  const staffPage = await staffContext.newPage();
  await signInAsStaff(staffPage);
  const staffButton = staffPage
    .locator('.expense-choice-grid label')
    .filter({ hasText: name });
  const openExpense = async () => {
    await staffPage.goto('/pos/cash');
    await staffPage
      .locator('.gcash-choices label')
      .filter({ hasText: 'Expense' })
      .click();
    await expect(
      staffPage.locator('.expense-choice-grid label').first(),
    ).toBeVisible();
  };
  await openExpense();
  // A form that just opened takes no choice for a moment.
  await expect(async () => {
    await staffButton.click();
    await expect(staffButton.getByRole('radio')).toBeChecked({ timeout: 100 });
  }).toPass();
  await staffPage.getByRole('button', { name: 'One tank ₱12.50' }).click();
  await staffPage.getByRole('button', { name: /^Save / }).click();
  await expect(
    staffPage.locator('.staff-cash-ledger tbody tr'),
  ).toContainText(name);

  await list.getByRole('button', { name: `Edit ${name}` }).click();
  const rename = page.getByRole('dialog', { name: `Edit ${name}` });
  await rename.getByLabel(/^Name/).fill(newName);
  await rename.getByRole('button', { name: 'Save' }).click();
  await list.getByRole('button', { name: `Hide ${newName}` }).click();
  await expect(
    list.getByRole('button', { name: `Show ${newName}` }),
  ).toBeVisible();
  await list.getByRole('button', { name: 'Done' }).click();

  await openExpense();
  await expect(
    staffPage.locator('.expense-choice-grid label').filter({ hasText: RUN }),
  ).toHaveCount(0);
  await staffContext.close();

  await page.getByRole('textbox', { name: 'From' }).fill(businessDate);
  await page.getByRole('textbox', { name: 'To' }).fill(businessDate);
  await page.getByRole('button', { name: 'Apply range' }).click();
  const categories = page.getByRole('table', { name: 'Expenses by category' });
  await expect(categories.locator('tbody tr')).toHaveCount(1);
  await expect(categories).toContainText(name);
  await expect(categories).toContainText('₱12.50');

  // Leaves an empty open day, as the other suites expect.
  openDay();
});
