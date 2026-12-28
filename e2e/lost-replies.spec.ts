import { expect, test, type Page } from '@playwright/test';
import {
  countStoredAdjustmentsForStaff,
  countStoredEntriesForStaff,
  deleteStoredAdjustmentsForStaff,
  deleteStoredEntriesForStaff,
} from './fixtures/compensation';
import { seedStaffMembers, type SeededStaff } from './fixtures/business-day';
import { adminDate, isoShift, shopToday } from './fixtures/reporting-seed';

/**
 * The server saves, and its answer never reaches the page. Each test then does
 * what the page tells the owner to do, and counts the stored rows.
 */

const ADMIN_USERNAME = process.env.E2E_ADMIN_USERNAME ?? 'admin';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? 'replace-before-seeding';
const API = process.env.E2E_API_URL ?? 'http://localhost:3000';
/** Before the pay cutoff that the page opens on. */
const EARLIER = isoShift(shopToday(), -40);

let person: SeededStaff;

test.describe.configure({ timeout: 60_000 });

test.beforeAll(() => {
  person = seedStaffMembers({
    lost: { displayName: `QA Lost Reply ${Date.now()}`, isActive: true },
  }).lost!;
});

test.afterAll(() => {
  deleteStoredAdjustmentsForStaff([person.id]);
  deleteStoredEntriesForStaff([person.id]);
});

test.beforeEach(async ({ page }) => {
  await page.goto('/sign-in');
  await page.getByLabel('Username').fill(ADMIN_USERNAME);
  await page.getByLabel('Password', { exact: true }).fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('link', { name: 'Categories' })).toBeVisible();
});

/** The next write to this address is stored, and its answer is dropped. */
async function loseNextReply(page: Page, method: string, path: string) {
  let isLost = false;
  await page.route(`${API}${path}`, async (route) => {
    if (isLost || route.request().method() !== method) return route.continue();
    isLost = true;
    await route.fetch();
    return route.abort();
  });
}

const PAY = [
  {
    what: 'adjustment',
    tab: '?tab=adjustments',
    add: 'Add adjustment',
    save: 'Add adjustment',
    path: '/compensation/adjustments',
    place: 'the adjustments for',
    count: countStoredAdjustmentsForStaff,
    fill: async (page: Page) => {
      const dialog = page.getByRole('dialog');
      await dialog.getByLabel('Effective date').fill(EARLIER);
      await dialog.getByLabel('Amount').fill('450');
      await dialog.getByLabel(/^Description/).fill('Meals');
    },
  },
  {
    what: 'daily record',
    tab: '',
    add: 'Add daily record',
    save: 'Add record',
    path: '/compensation/entries',
    place: 'the daily records for',
    count: countStoredEntriesForStaff,
    fill: async (page: Page) => {
      const dialog = page.getByRole('dialog');
      await dialog.getByLabel(/Work date/).fill(EARLIER);
      await dialog.getByLabel(/Salary amount/).fill('500');
      await expect(dialog.getByLabel(/^Commission amount/)).toHaveValue('0.00');
    },
  },
];

for (const pay of PAY) {
  test(`a ${pay.what} for an earlier day is stored once`, async ({ page }) => {
    const before = pay.count(person.id);
    await page.goto(`/compensation${pay.tab}`);
    await loseNextReply(page, 'POST', pay.path);
    await page.getByRole('button', { name: pay.add }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel(/Staff member/).selectOption(person.id);
    await pay.fill(page);
    const save = dialog.getByRole('button', { name: pay.save });
    await save.click();
    const alert = dialog.getByRole('alert');
    await expect(alert).toContainText(`that this ${pay.what} was saved`);
    await expect(alert).toContainText(`${pay.place} ${adminDate(EARLIER)}`);
    expect(pay.count(person.id)).toBe(before + 1);

    // The text says that saving again in this window is safe.
    await save.click();
    await expect(dialog).toHaveCount(0);
    expect(pay.count(person.id)).toBe(before + 1);

    // It also says where to look when the window is gone.
    await page.reload();
    await page.getByLabel('From').fill(EARLIER);
    await page.getByLabel('To', { exact: true }).fill(EARLIER);
    await expect(
      page.getByRole('row').filter({ hasText: person.displayName }),
    ).toHaveCount(1);
  });
}
