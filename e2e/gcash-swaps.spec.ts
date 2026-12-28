import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  openBusinessDayDirect,
  resetBusinessDayWorld,
  seedSale,
  seedStaffMembers,
  type SeededStaff,
} from './fixtures/business-day';
import { readStoredDeposits, resetJournal } from './fixtures/journal';
import { isoShift, runPrisma, shopToday } from './fixtures/reporting-seed';

/**
 * A GCash swap from the POS to the owner's Journal: the drawer moves, the day
 * closes, the Gcash ledger suggests online sales less the swap, and the saved
 * deposit is still there after a reload (ADR 0037).
 */

test.describe.configure({ mode: 'serial' });

const TODAY = shopToday();
const YESTERDAY = isoShift(TODAY, -1);
const API = process.env.E2E_API_URL ?? 'http://127.0.0.1:3000';
const TAG = Date.now().toString(36);

let staff: Record<string, SeededStaff>;

test.beforeAll(() => {
  staff = seedStaffMembers({
    maya: { displayName: `Maya ${TAG}`, isActive: true },
  });
  resetBusinessDayWorld();
  resetJournal(isoShift(TODAY, -90));
  const day = openBusinessDayDirect({
    businessDate: YESTERDAY,
    dayType: 'NORMAL',
    openingFloatCents: 100_000,
    openedByStaffMemberId: staff.maya!.id,
  });
  seedSale({
    tradingDayId: day.id,
    dayOrderNumber: 1,
    status: 'COMPLETED',
    totalCents: 63_600,
    payments: [{ method: 'ONLINE', amountCents: 63_600 }],
  });
});

test.afterAll(() => {
  // Other specs expect one open day with nothing in it.
  resetJournal(isoShift(TODAY, -90));
  resetBusinessDayWorld();
  openBusinessDayDirect({
    businessDate: TODAY,
    dayType: 'NORMAL',
    openingFloatCents: 0,
    openedByStaffMemberId: staff.maya!.id,
  });
});

async function signInAsStaff(page: Page) {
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
  await expect(page).toHaveURL(/\/pos(\/order)?$/);
}

async function signInAsAdmin(page: Page) {
  await page.goto('/sign-in');
  await page.locator('#username').fill(process.env.E2E_ADMIN_USERNAME ?? 'admin');
  await page
    .locator('#password')
    .fill(process.env.E2E_ADMIN_PASSWORD ?? 'replace-before-seeding');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

/** A form that just opened takes no choice for a moment. */
async function choose(radio: Locator) {
  await expect(async () => {
    await radio.click();
    await expect(radio).toBeChecked({ timeout: 100 });
  }).toPass();
}

const storedPurposes = () =>
  JSON.parse(
    runPrisma(`
      const rows = await prisma.cashMovement.findMany({
        orderBy: { recordedAt: 'asc' },
        select: { kind: true, purpose: true, amountCents: true },
      });
      process.stdout.write(JSON.stringify(rows));
    `),
  ) as unknown;

test('staff record a swap, and the drawer goes up by exactly that amount', async ({
  page,
}) => {
  await signInAsStaff(page);
  await page.goto('/pos/cash');
  const types = page.getByRole('radiogroup', { name: /What happened/ });
  // The page moves up to the next question. The second tap lands where the
  // finger still is, and chooses nothing.
  const swap = types.getByRole('radio', { name: /^GCash swap/ });
  await swap.scrollIntoViewIfNeeded();
  const box = (await swap.boundingBox())!;
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  await expect(swap).toBeChecked();

  const form = page.getByRole('form', { name: 'New GCash swap' });
  const gaveCash = form.getByRole('radio', { name: /^Customer gave cash/ });
  await expect(gaveCash).toBeInViewport({ ratio: 1 });
  await expect(form.getByRole('radio', { checked: true })).toHaveCount(0);
  await choose(gaveCash);
  const save = form.getByRole('button', { name: 'Save swap' });
  const place = async () => (await save.boundingBox())!.y;
  const before = await place();
  await form.getByLabel(/^Amount/).fill('54');
  await expect(form).toContainText(
    'Customer gave ₱54.00 cash. We sent ₱54.00 GCash. The drawer goes up.',
  );
  expect(await place()).toBe(before);
  await form.getByRole('button', { name: 'Save swap' }).click();
  await expect(page.getByRole('main')).toContainText(
    '₱54.00 added to the drawer. ₱54.00 GCash sent to the customer.',
  );

  const summary = page.getByRole('region', { name: 'Effective cash summary' });
  await expect(summary).toContainText('Expected cash₱1,054.00');
  expect(storedPurposes()).toEqual([
    { kind: 'CASH_IN', purpose: 'GCASH_SENT', amountCents: 5_400 },
  ]);

  // Staff cannot reach the Journal, by address or by request.
  await page.goto('/journal');
  await expect(page.getByRole('heading', { name: 'Journal' })).toHaveCount(0);
  const refused = await page.request.get(`${API}/journal/ledgers`);
  expect(refused.status()).toBe(403);
});

test('the closed day is suggested less the swap, saved once, and kept', async ({
  page,
}) => {
  await signInAsStaff(page);
  await page.goto('/pos/close');
  await page.locator('#actualCash').fill('1054');
  await page
    .locator('#closedBy')
    .selectOption({ label: staff.maya!.displayName });
  await page.getByRole('button', { name: 'Close day' }).click();
  const anyway = page.getByRole('button', { name: 'Close day anyway' });
  const closed = page.locator('.staff-close-success');
  await expect(anyway.or(closed)).toBeVisible();
  if (await anyway.isVisible()) await anyway.click();
  await expect(closed).toBeVisible();
  await page.context().clearCookies();

  await signInAsAdmin(page);
  const created = await page.request.post(`${API}/journal/ledgers`, {
    data: { name: 'Gcash', startDate: YESTERDAY, startingBalanceCents: 0 },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const { id } = (await created.json()) as { id: string };
  const switched = await page.request.put(
    `${API}/journal/ledgers/${id}/suggestion`,
    { data: { suggestionKind: 'ONLINE_SALES' } },
  );
  expect(switched.ok(), await switched.text()).toBe(true);

  await page.goto('/journal');
  await page.getByRole('button', { name: /^Gcash/ }).click();
  await page.getByRole('button', { name: 'Bulk add', exact: true }).click();

  const amount = page.locator(`#journal-bulk-amount-${YESTERDAY}`);
  await expect(amount).toHaveValue('582.00');
  await expect(
    page.getByText('Online ₱636.00 − GCash sent ₱54.00'),
  ).toBeVisible();
  const totals = page.locator('.gcash-total');
  await expect(totals).toHaveCount(2);
  for (const total of await totals.all()) {
    await expect(total).toContainText('Total to move ₱582.00');
  }

  // A tick and a wrong amount change the words, and move nothing.
  const row = page.locator('.journal-bulk-row').first();
  const save = page.getByRole('button', { name: 'Save selected deposits' });
  const places = async () => [await row.boundingBox(), await save.boundingBox()];
  let before = await places();
  await row.getByRole('checkbox').uncheck();
  await expect(totals.first()).toContainText('Total to move ₱0.00');
  expect(await places()).toEqual(before);
  await row.getByRole('checkbox').check();
  await amount.fill('5');
  before = await places();
  await amount.fill('');
  await expect(totals.last()).toContainText('Fix 1 amount to see the total');
  expect(await places()).toEqual(before);
  await amount.fill('582.00');

  await save.click();
  await expect(page.getByText('1 deposit was recorded.')).toBeVisible();
  const saved = readStoredDeposits(id);
  expect(saved).toMatchObject([
    { businessDate: YESTERDAY, amountCents: 58_200 },
  ]);

  // The address keeps the ledger and the tab.
  await page.reload();
  await page.getByRole('button', { name: 'Activity', exact: true }).click();
  await expect(page.locator('.journal-activity-table')).toContainText('₱582.00');
  await page.getByRole('button', { name: 'Bulk add', exact: true }).click();
  await expect(page.getByText('No deposits to add')).toBeVisible();

  // One day cannot be recorded twice.
  const twice = await page.request.post(`${API}/journal/ledgers/${id}/deposits`, {
    data: { businessDate: YESTERDAY, amountCents: 58_200 },
  });
  expect(twice.status()).toBe(409);
  expect(readStoredDeposits(id)).toEqual(saved);
});
