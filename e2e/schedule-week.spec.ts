import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * The owner plans, saves, reopens and copies a week on Schedule, and the week
 * fits the screen.
 *
 * Every test works on next week, which the server always lets an
 * administrator edit. Staff cannot be deleted (ADR 0003), so the people seeded
 * here are made inactive at the end, and names carry a tag for this run.
 */

const ADMIN_USERNAME = process.env.E2E_ADMIN_USERNAME ?? 'admin';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? 'replace-before-seeding';
const API_BASE_URL = process.env.E2E_API_URL ?? 'http://localhost:3000';

const TAG = Date.now().toString(36).slice(-5);
const NAMES = [
  `Aa Bea Villanueva-Fernandez ${TAG}`,
  `Ab Maria Concepcion Dela Rosa-Santiago ${TAG}`,
  `Ac Jun Dela Cruz ${TAG}`,
  `Ad Mara Santos ${TAG}`,
  `Ae Christopher Montenegro ${TAG}`,
  `Af Ana ${TAG}`,
];
const [BEA, MARIA] = NAMES as [string, string];

const staffIds: string[] = [];

test.describe.configure({ mode: 'serial' });

async function signInAsAdmin(page: Page): Promise<void> {
  await page.goto('/sign-in');
  await page.locator('#username').fill(ADMIN_USERNAME);
  await page.locator('#password').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

async function openNextWeek(page: Page): Promise<void> {
  await page.goto('/schedule');
  await showNextWeek(page);
}

async function showNextWeek(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Next week', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Next week', exact: true }),
  ).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('rowheader', { name: BEA })).toBeVisible();
}

function row(page: Page, name: string): Locator {
  return page.getByRole('row').filter({
    has: page.getByRole('rowheader', { name }),
  });
}

/** `day` counts from Sunday, 0 to 6. */
function cell(page: Page, name: string, day: number): Locator {
  return row(page, name).getByRole('cell').nth(day).getByRole('button');
}

async function setShift(
  page: Page,
  target: Locator,
  start: string,
  end: string,
): Promise<void> {
  await target.click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Start').fill(start);
  await dialog.getByLabel('End').fill(end);
  await dialog.getByRole('button', { name: /^(Add|Update) shift$/ }).click();
  await expect(dialog).toBeHidden();
}

async function expectNoSidewaysScroll(page: Page): Promise<void> {
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBe(0);
}

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await signInAsAdmin(page);
  for (const displayName of NAMES) {
    const response = await page.request.post(`${API_BASE_URL}/staff`, {
      data: { displayName, isActive: true },
    });
    expect(response.ok(), await response.text()).toBeTruthy();
    staffIds.push(((await response.json()) as { id: string }).id);
  }
  await page.close();
});

test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await signInAsAdmin(page);
  for (const id of staffIds) {
    const response = await page.request.patch(`${API_BASE_URL}/staff/${id}`, {
      data: { isActive: false },
    });
    expect(response.ok(), await response.text()).toBeTruthy();
  }
  await page.close();
});

test('J3: the owner plans, saves, reopens and copies a week', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await signInAsAdmin(page);
  // Through the menu, so Back stays inside the app instead of leaving it.
  await page
    .locator('.admin-sidebar')
    .getByRole('link', { name: 'Schedule' })
    .click();
  await showNextWeek(page);

  await setShift(page, cell(page, BEA, 0), '14:00', '00:00');
  await setShift(page, cell(page, MARIA, 1), '08:00', '16:00');
  await expect(page.getByText('Unsaved changes')).toBeVisible();

  // Give Monday's shift to somebody who is off that day.
  await cell(page, MARIA, 1).click();
  await page
    .getByLabel('Give this shift to')
    .selectOption({ label: `${BEA} (off this day)` });
  await page.getByRole('button', { name: 'Update shift' }).click();
  await expect(cell(page, MARIA, 1)).toHaveText('Off');
  await expect(cell(page, MARIA, 1)).toBeFocused();

  await row(page, 'Event note').getByRole('button').nth(1).click();
  await page.getByLabel('Note', { exact: true }).fill(`Latte class ${TAG}`);
  await page.getByRole('button', { name: /^(Add|Update) note$/ }).click();

  // A menu link, Back and Sign out all ask first, and staying keeps the edits.
  const warnings: string[] = [];
  const stay = (dialog: import('@playwright/test').Dialog) => {
    warnings.push(dialog.type());
    void dialog.dismiss();
  };
  page.on('dialog', stay);
  await page
    .locator('.admin-sidebar')
    .getByRole('link', { name: 'Dashboard' })
    .click();
  await expect(page).toHaveURL(/\/schedule$/);
  await page.evaluate(() => window.history.back());
  await expect.poll(() => warnings).toEqual(['confirm', 'confirm']);
  await expect(page).toHaveURL(/\/schedule$/);
  await page.getByRole('button', { name: 'Sign out' }).click();
  expect(warnings).toEqual(['confirm', 'confirm', 'confirm']);
  await expect(page).toHaveURL(/\/schedule$/);
  await expect(page.getByText('Unsaved changes')).toBeVisible();
  page.off('dialog', stay);

  // Copying an unsaved plan saves it first, and the copy holds the saved plan.
  await page.getByRole('button', { name: 'Copy week' }).click();
  await page.getByRole('button', { name: 'Save and copy' }).click();
  await expect(page.getByText('Schedule saved.')).toBeVisible();
  await expect(page.getByText('Unsaved changes')).toBeHidden();
  await expect(
    page.getByRole('button', { name: 'Copied', exact: true }),
  ).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
    `• ${BEA}: 2:00 PM – 12:00 AM`,
  );

  await openNextWeek(page);
  await expect(cell(page, BEA, 0)).toHaveText('2:00 PM to 12:00 AM');
  await expect(cell(page, BEA, 1)).toHaveText('8:00 AM to 4:00 PM');
  await expect(cell(page, MARIA, 1)).toHaveText('Off');

  await page.getByRole('button', { name: 'Copy week' }).click();
  await expect(
    page.getByRole('button', { name: 'Copied', exact: true }),
  ).toBeVisible();
  const week = await page.evaluate(() => navigator.clipboard.readText());
  expect(week).toMatch(/^🗓️ Weekly schedule: /);
  expect(week.split('\n\n')).toHaveLength(8);
  expect(week).toContain(`• ${BEA}: 2:00 PM – 12:00 AM`);

  await row(page, 'Day message').getByRole('button').nth(1).click();
  await expect(
    row(page, 'Day message').getByRole('button').nth(1),
  ).toHaveText('Copied');
  const monday = await page.evaluate(() => navigator.clipboard.readText());
  expect(week).toContain(monday);
  expect(monday).toContain(`🎉 Event: Latte class ${TAG}`);
  expect(monday).toContain(`• ${BEA}: 8:00 AM – 4:00 PM`);

  // The week after next is copied forward and cannot be edited.
  await page.getByRole('button', { name: 'Following week' }).click();
  await expect(
    page.getByText('Only this week and next week can be edited.'),
  ).toBeVisible();
  await expect(page.getByText(/^Copied from the week of /)).toBeVisible();
  await expect(row(page, BEA).getByRole('button')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Save week' })).toBeHidden();
});

test('Schedule_AtIpadWidth_ShowsSevenDays', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 734 });
  await signInAsAdmin(page);
  await openNextWeek(page);
  await expect(page.getByRole('group', { name: 'Day' })).toBeHidden();
  const headings = page.getByRole('columnheader');
  await expect(headings).toHaveCount(8);
  for (const heading of await headings.all()) {
    const box = (await heading.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(1180);
  }
  await expectNoSidewaysScroll(page);
  for (const name of NAMES) {
    const box = (await cell(page, name, 3).boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(52);
  }
});

test('Schedule_BelowIpadWidth_ShowsOneDay', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1106 });
  await signInAsAdmin(page);
  await openNextWeek(page);
  const picker = page.getByRole('group', { name: 'Day' }).getByRole('button');
  await expect(picker).toHaveCount(7);
  for (const [index, shift] of [
    [0, '2:00 PM to 12:00 AM'],
    [1, '8:00 AM to 4:00 PM'],
  ] as const) {
    await picker.nth(index).click();
    await expect(picker.nth(index)).toHaveAttribute('aria-pressed', 'true');
    // "Staff" and the picked day.
    await expect(page.getByRole('columnheader')).toHaveCount(2);
    await expect(page.getByRole('columnheader').nth(1)).toContainText(
      (await picker.nth(index).getAttribute('aria-label'))!,
    );
    await expect(row(page, BEA).getByRole('cell')).toHaveText([shift]);
  }
  for (const name of NAMES)
    await expect(row(page, name).getByRole('button')).toHaveCount(1);
  await expectNoSidewaysScroll(page);
});
