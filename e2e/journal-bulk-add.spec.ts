import { expect, test, type Page } from '@playwright/test';

/** The save bar of Bulk add stays on the screen, and never over the field in use. */

const ADMIN_USERNAME = process.env.E2E_ADMIN_USERNAME ?? 'admin';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? 'replace-before-seeding';
const DAYS = 20;

const days = Array.from({ length: DAYS }, (_, index) => {
  const sentCents = index === 0 ? 90_000 : 0;
  return {
    businessDate: `2026-01-${String(DAYS - index).padStart(2, '0')}`,
    grossSalesCents: 900_000,
    suggestedAmountCents: sentCents ? 0 : 50_000,
    gcash: {
      onlineSalesCents: 50_000,
      receivedCents: 0,
      sentCents,
      shortfallCents: sentCents ? 40_000 : 0,
    },
  };
});

async function openBulkAdd(page: Page): Promise<void> {
  await page.goto('/sign-in');
  await page.locator('#username').fill(ADMIN_USERNAME);
  await page.locator('#password').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.route('**/journal/ledgers/*/missing-days', (route) =>
    route.fulfill({
      json: days,
      headers: {
        'Access-Control-Allow-Origin': new URL(page.url()).origin,
        'Access-Control-Allow-Credentials': 'true',
      },
    }),
  );
  await page.goto('/journal?tab=bulk');
  await expect(page.locator('.journal-bulk-row')).toHaveCount(DAYS);
}

/** The field in use, and what a person sees at its top and bottom edge. */
const fieldInUse = (page: Page) =>
  page.evaluate(() => {
    const field = document.activeElement as HTMLElement;
    const { left, right, top, bottom } = field.getBoundingClientRect();
    const isSeen = (y: number) =>
      field.contains(document.elementFromPoint((left + right) / 2, y));
    return {
      name: field.id || field.textContent || field.getAttribute('aria-label'),
      isField: field.matches('.journal-bulk-row input'),
      isSave: field.matches('.journal-bulk-actions button'),
      isSeen: isSeen(top + 2) && isSeen(bottom - 2),
    };
  });

for (const [width, height] of [
  [1180, 820],
  [820, 1180],
  [390, 844],
] as const) {
  test(`the save bar never covers the field in use, ${width} wide`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await openBulkAdd(page);

    await page.locator('.journal-bulk-header input').focus();
    // Nothing covers the bar itself, such as the menu of a phone.
    const save = page.getByRole('button', { name: 'Save selected deposits' });
    await save.click({ trial: true });
    const seen = await save.evaluate((button) => {
      const { left, bottom } = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(left + 20, bottom - 4));
    });
    expect(seen).toBe(true);

    let fields = 0;
    for (let presses = 0; presses < DAYS * 4; presses += 1) {
      await page.keyboard.press('Tab');
      const field = await fieldInUse(page);
      if (field.isSave) break;
      if (field.isField) fields += 1;
      expect(field, `after ${presses + 1} times Tab`).toMatchObject({
        isSeen: true,
      });
    }
    expect(fields).toBe(DAYS * 2);

    // A refused save moves to the first wrong amount, from the end of the list.
    const wrong = page.locator('.journal-bulk-amount input').nth(9);
    await wrong.fill('abc');
    await page.evaluate(() => window.scrollTo(0, 0));
    await save.click();
    await expect(wrong).toBeFocused();
    expect(await fieldInUse(page)).toMatchObject({ isSeen: true });

    const bar = await page.locator('.journal-bulk-actions').boundingBox();
    expect(bar!.height).toBeLessThan(100);
  });
}
