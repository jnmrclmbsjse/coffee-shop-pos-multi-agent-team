import { randomUUID } from 'node:crypto';
import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from '@playwright/test';
import {
  openBusinessDayDirect,
  resetBusinessDayWorld,
  seedStaffMembers,
  type SeededStaff,
} from './fixtures/business-day';
import {
  deleteStoredEntriesForStaff,
  readStoredAdjustmentsForStaff,
} from './fixtures/compensation';
import { clearDrawerSalaries } from './fixtures/drawer-salary';
import { shopToday } from './fixtures/reporting-seed';

/**
 * AC19: salary taken from the drawer changes a person's pay only after the owner
 * confirms it, by exactly that amount, and only once.
 *
 * Staff record and correct entries through the real API, because the POS form has
 * its own tests. Everything the owner does goes through the page.
 */

const API_BASE_URL = process.env.E2E_API_URL ?? 'http://localhost:3000';
const ADMIN_USERNAME = process.env.E2E_ADMIN_USERNAME ?? 'admin';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? 'replace-before-seeding';
const STAFF_USERNAME = process.env.E2E_STAFF_USERNAME ?? 'staff';
const STAFF_PASSWORD = process.env.E2E_STAFF_PASSWORD ?? 'replace-before-seeding';
const RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const TODAY = shopToday();

let people: Record<'maya' | 'bruno', SeededStaff>;
let till: APIRequestContext;
let salaryButtonId: string;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ playwright }) => {
  people = seedStaffMembers({
    maya: { displayName: `Maya ${RUN}`, isActive: true },
    bruno: { displayName: `Bruno ${RUN}`, isActive: true },
  }) as typeof people;
  till = await playwright.request.newContext({ baseURL: API_BASE_URL });
  const signedIn = await till.post('/auth/staff/login', {
    data: {
      username: STAFF_USERNAME,
      password: STAFF_PASSWORD,
      deviceId: `drawer-salary-${RUN}`,
    },
  });
  expect(signedIn.ok(), await signedIn.text()).toBeTruthy();
  const buttons = (await (await till.get('/expense-categories')).json()) as {
    id: string;
    name: string;
  }[];
  salaryButtonId = buttons.find(({ name }) => name === 'Salary')!.id;
});

test.beforeEach(async ({ page }) => {
  clearDrawerSalaries();
  resetBusinessDayWorld();
  openBusinessDayDirect({
    businessDate: TODAY,
    dayType: 'NORMAL',
    openingFloatCents: 500_000,
    openedByStaffMemberId: people.maya.id,
  });
  await signIn(page);
  const pay = await page.request.post(`${API_BASE_URL}/compensation/entries`, {
    data: {
      staffMemberId: people.maya.id,
      workDate: TODAY,
      salaryCents: 300_000,
      commissionCents: 0,
    },
  });
  expect(pay.ok(), await pay.text()).toBeTruthy();
});

test.afterEach(() => {
  clearDrawerSalaries();
  deleteStoredEntriesForStaff([people.maya.id, people.bruno.id]);
});

test.afterAll(async () => {
  await till.dispose();
  // Leave one open day behind, as the other suites expect.
  resetBusinessDayWorld();
  openBusinessDayDirect({
    businessDate: TODAY,
    dayType: 'NORMAL',
    openingFloatCents: 0,
    openedByStaffMemberId: people.maya.id,
  });
});

async function signIn(page: Page): Promise<void> {
  await page.goto('/sign-in');
  await page.locator('#username').fill(ADMIN_USERNAME);
  await page.locator('#password').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

async function takeSalary(amountCents: number, corrects?: string) {
  const saved = await till.post(
    corrects
      ? `/trading-day/cash-movements/${corrects}/amendments`
      : '/trading-day/cash-movements',
    {
      data: {
        clientGeneratedId: randomUUID(),
        kind: 'EXPENSE',
        amountCents,
        expenseCategoryId: salaryButtonId,
        salaryStaffMemberId: people.maya.id,
        recordedByStaffMemberId: people.bruno.id,
      },
    },
  );
  expect(saved.ok(), await saved.text()).toBeTruthy();
  return ((await saved.json()) as { id: string }).id;
}

const drawer = (page: Page) =>
  page.getByRole('region', { name: 'Taken from the drawer' });
const inWindow = (page: Page, name: string) =>
  page.getByRole('dialog').getByRole('button', { name, exact: true });
const advanceAmounts = () =>
  readStoredAdjustmentsForStaff(people.maya.id).map(
    ({ amountCents }) => amountCents,
  );

/** The figure the owner reads on the payslip, not the one the API returns. */
async function expectNetPay(page: Page, amount: string): Promise<void> {
  await page.getByRole('button', { name: 'Payslips', exact: true }).click();
  await page.getByLabel('Staff member').selectOption(people.maya.id);
  await page.getByRole('button', { name: 'Generate payslip' }).click();
  await expect(
    page.getByText('Net payable', { exact: true }).locator('../..'),
  ).toContainText(amount);
}

/** Waits for the list itself, because the part draws nothing while it loads. */
async function expectNothingListed(page: Page): Promise<void> {
  const loaded = page.waitForResponse(
    (response) =>
      response.url().endsWith('/drawer-salaries') &&
      response.request().method() === 'GET',
  );
  await page.reload();
  expect(await (await loaded).json()).toEqual([]);
  await expect(
    page.getByRole('heading', { name: 'Compensation', exact: true }),
  ).toBeVisible();
  await expect(drawer(page)).toHaveCount(0);
}

test('pay goes down only after Confirm, by that amount, and only once', async ({
  page,
  browser,
}) => {
  const first = await takeSalary(50_000);
  await page.goto('/compensation');
  await expect(drawer(page)).toContainText(`recorded by ${people.bruno.displayName}`);
  await expect(drawer(page)).toContainText('₱3,000.00');
  await expectNetPay(page, '₱3,000.00');

  // A second owner has the same question open.
  const other = await (await browser.newContext()).newPage();
  await signIn(other);
  await other.goto('/compensation');
  await drawer(other).getByRole('button', { name: /^Confirm/ }).click();

  // The first save arrives, but its answer is lost.
  let lost = 0;
  await page.route('**/drawer-salaries/*/confirm', async (route) => {
    await route.fetch();
    lost += 1;
    await route.abort();
  }, { times: 1 });
  await drawer(page).getByRole('button', { name: /^Confirm/ }).click();
  await expect(page.getByRole('dialog')).toContainText(
    'from ₱3,000.00 to ₱2,500.00',
  );
  await inWindow(page, 'Confirm').click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText(
    'No answer from the server.',
  );
  expect(lost).toBe(1);
  await inWindow(page, 'Confirm').click();
  await expect(drawer(page)).toContainText('₱500.00 counts as already paid');
  expect(advanceAmounts()).toEqual([50_000]);

  await inWindow(other, 'Confirm').click();
  await expect(drawer(other).getByRole('alert')).toContainText(
    'This money is already an Advance. Nothing was added.',
  );
  await other.context().close();
  expect(advanceAmounts()).toEqual([50_000]);
  await expectNetPay(page, '₱2,500.00');

  // Staff correct the entry. The Advance stays until the owner decides.
  await takeSalary(40_000, first);
  await page.reload();
  await expect(drawer(page)).toContainText(
    'The drawer entry changed to ₱400.00 after you confirmed ₱500.00.',
  );
  await expectNetPay(page, '₱2,500.00');

  await drawer(page).getByRole('button', { name: /^Cancel the Advance/ }).click();
  await inWindow(page, 'Cancel the Advance').click();
  await expectNetPay(page, '₱3,000.00');
  await drawer(page).getByRole('button', { name: /^Confirm ₱400\.00/ }).click();
  await inWindow(page, 'Confirm').click();
  await expect(drawer(page)).toContainText('₱400.00 counts as already paid');
  await expectNetPay(page, '₱2,600.00');
  expect(advanceAmounts()).toEqual([40_000]);

  await expectNothingListed(page);
});

test('Not salary takes the entry off the list, and staff are refused', async ({
  page,
}) => {
  const id = await takeSalary(50_000);
  for (const reply of [
    await till.get('/drawer-salaries'),
    await till.post(`/drawer-salaries/${id}/confirm`, {
      data: { clientGeneratedId: randomUUID() },
    }),
    await till.put(`/drawer-salaries/${id}/answer`, {
      data: { answer: 'NOT_SALARY' },
    }),
  ]) {
    expect(reply.status()).toBe(403);
  }

  await page.goto('/compensation');
  await drawer(page).getByRole('button', { name: /^Not salary/ }).click();
  await inWindow(page, 'Not salary').click();
  await expect(drawer(page)).toContainText(
    '₱500.00 is off the list. Pay did not change.',
  );
  await expectNetPay(page, '₱3,000.00');
  await expectNothingListed(page);
  expect(advanceAmounts()).toEqual([]);
});
