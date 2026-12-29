import { expect, type Browser, type Page } from '@playwright/test';
import { readTradingDays } from './business-day';
import { isoShift, runPrisma, shopToday } from './reporting-seed';

export const API = process.env.E2E_API_URL ?? 'http://localhost:3000';

/**
 * Removes the reopenings of earlier tests, with the closings they belong to.
 *
 * The database refuses to delete a reopening. No other fixture can then clear the
 * days, so this turns the triggers off for that one step, as
 * day-reopening.integration.spec.ts does. The rest is deleted the normal way, so
 * that what belongs to a closing goes with it.
 */
export function clearReopenedDays(): void {
  runPrisma(`
    await prisma.$transaction(async (transaction) => {
      await transaction.$executeRaw\`SET LOCAL session_replication_role = 'replica'\`;
      await transaction.shownCountAgainAmount.deleteMany({});
      await transaction.dayReopening.deleteMany({});
      await transaction.$executeRaw\`SET LOCAL session_replication_role = 'origin'\`;
      await transaction.dayClosingLine.deleteMany({});
      await transaction.dayClosing.deleteMany({});
    });
  `);
}

export async function signInAsStaff(page: Page): Promise<void> {
  await page.goto('/staff/sign-in');
  await page.getByRole('button', { name: 'Use Username and Password' }).click();
  const username = page.locator('#staff-username');
  await expect(username).toBeFocused();
  await username.fill(process.env.E2E_STAFF_USERNAME ?? 'staff');
  await page
    .locator('#staff-password')
    .fill(process.env.E2E_STAFF_PASSWORD ?? 'replace-before-seeding');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/pos(\/order)?$/);
}

export async function signInAsAdmin(page: Page): Promise<void> {
  await page.goto('/sign-in');
  await page.locator('#username').fill(process.env.E2E_ADMIN_USERNAME ?? 'admin');
  await page
    .locator('#password')
    .fill(process.env.E2E_ADMIN_PASSWORD ?? 'replace-before-seeding');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

/** Yesterday is closed and today is open, as on an ordinary day. */
export async function moveOnToToday(page: Page, staffId: string): Promise<void> {
  await closeOnAnotherTill(page, staffId);
  const opened = await page.request.post(`${API}/trading-day/open`, {
    data: {
      dayType: 'NORMAL',
      openingFloatCents: 50_000,
      openedByStaffMemberId: staffId,
    },
  });
  expect(opened.status()).toBe(201);
}

export async function closeOnAnotherTill(page: Page, staffId: string): Promise<void> {
  const closed = await page.request.post(`${API}/trading-day/close`, {
    data: {
      clientGeneratedId: crypto.randomUUID(),
      actualCashCents: 50_000,
      closedByStaffMemberId: staffId,
    },
  });
  expect(closed.status()).toBe(201);
}

/** Another till closes today, and an admin opens yesterday again. */
export async function goBackToYesterday(
  page: Page,
  browser: Browser,
  staffId: string,
): Promise<void> {
  await closeOnAnotherTill(page, staffId);
  await reopen(browser, isoShift(shopToday(), -1));
}

export async function reopen(browser: Browser, date: string): Promise<void> {
  const context = await browser.newContext();
  try {
    const admin = await context.newPage();
    await signInAsAdmin(admin);
    const reopened = await admin.request.post(
      `${API}/trading-day/${dayOn(date).id}/reopen`,
      { data: { clientGeneratedId: crypto.randomUUID(), reason: 'Late expense' } },
    );
    expect(reopened.status()).toBe(201);
  } finally {
    await context.close();
  }
}

export const dayOn = (date: string) =>
  readTradingDays().find(({ businessDate }) => businessDate === date)!;
