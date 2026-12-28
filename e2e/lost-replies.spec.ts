import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  countStoredAdjustmentsForStaff,
  countStoredEntriesForStaff,
  deleteStoredAdjustmentsForStaff,
  deleteStoredEntriesForStaff,
} from './fixtures/compensation';
import { seedStaffMembers, type SeededStaff } from './fixtures/business-day';
import {
  adminDate,
  isoShift,
  runPrisma,
  shopToday,
} from './fixtures/reporting-seed';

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

function countStoredItems(name: string): number {
  return Number(
    runPrisma(`
      const count = await prisma.inventoryItem.count({
        where: { name: ${JSON.stringify(name)} },
      });
      process.stdout.write(String(count));
    `),
  );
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

  test(`a ${pay.what} without an answer is still named after a reload`, async ({ page }) => {
    await page.goto('/dashboard');
    await page.goto(`/compensation${pay.tab}`);
    await loseNextReply(page, 'POST', pay.path);
    await page.getByRole('button', { name: pay.add }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel(/Staff member/).selectOption(person.id);
    await pay.fill(page);
    await dialog.getByRole('button', { name: pay.save }).click();
    await expect(dialog.getByRole('alert')).toContainText('could not confirm');

    await page.reload();
    const reminder = page.getByRole('alert').filter({ hasText: `${pay.what} for ` });
    await expect(reminder).toContainText(
      `Check the ${pay.what}s for ${adminDate(EARLIER)} before you add it again.`,
    );
    await reminder.getByRole('button', { name: 'Dismiss' }).click();
    await expect(reminder).toHaveCount(0);
  });
}

test('a new stock item whose par setting has no answer is stored once', async ({ page }) => {
  const name = `QA Lost Par ${Date.now()}`;
  const stored = () => countStoredItems(name);
  await page.goto('/inventory/items/new');
  await page.getByLabel(/Category/).selectOption({ index: 1 });
  await page.getByLabel(/Item name/).fill(name);
  await page.locator('#normal-par').fill('7');
  await page.locator('#peak-par').fill('9');
  await loseNextReply(page, 'PUT', '/inventory/items/*/par-levels/NORMAL');
  await page.getByRole('button', { name: 'Save stock item' }).click();
  const alert = page.getByRole('alert');
  await expect(alert).toContainText(
    'The item is saved. We could not confirm its Normal day par setting. Tap Save stock item again: the item will not be added twice.',
  );
  await expect(alert).toBeInViewport();
  expect(stored()).toBe(1);

  // A reload opens the stored item, not an empty form.
  page.once('dialog', (question) => void question.accept());
  await page.reload();
  await expect(page.getByRole('heading', { name: `Edit ${name}` })).toBeVisible();
  await expect(page.locator('#normal-par')).toHaveValue('7');
  await page.getByRole('button', { name: 'Save stock item' }).click();
  await expect(page).toHaveURL(/\/inventory$/);
  expect(stored()).toBe(1);
});

test('a new stock item is stored once when it is saved again in place', async ({ page }) => {
  const name = `QA Lost Par Again ${Date.now()}`;
  await page.goto('/inventory/items/new');
  await page.getByLabel(/Category/).selectOption({ index: 1 });
  await page.getByLabel(/Item name/).fill(name);
  await loseNextReply(page, 'PUT', '/inventory/items/*/par-levels/PEAK');
  const save = page.getByRole('button', { name: 'Save stock item' });
  await save.click();
  await expect(page.getByRole('alert')).toContainText('its Peak day par setting');
  await save.click();
  await expect(page).toHaveURL(/\/inventory$/);
  expect(countStoredItems(name)).toBe(1);
});

test('an employment type that was stored first keeps its date, and the window says so', async ({ page }) => {
  await page.goto('/staff');
  await page.getByLabel(/Search/).fill(person.displayName);
  await page.getByRole('row').filter({ hasText: person.displayName }).getByRole('button').last().click();
  await page.getByRole('menuitem', { name: 'Employment details' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Employment type', { exact: true }).selectOption('TRAINEE');
  await dialog.getByLabel('Type change date').fill('2026-06-01');
  await loseNextReply(page, 'PUT', '/staff/*/employment');
  const save = dialog.getByRole('button', { name: 'Save employment details' });
  await save.click();
  await expect(dialog.getByRole('alert')).toContainText('could not confirm');

  await dialog.getByLabel('Type change date').fill('2026-06-15');
  await save.click();
  const stays = dialog.getByText(
    'The employment details are saved. The change to Trainee was already saved with the date 1 Jun 2026. That date stays.',
  );
  await expect(stays).toBeInViewport();
  await expect(dialog.getByText(/^1 Jun 2026 · Trainee/)).toBeAttached();
  await expect(dialog.getByText(/^15 Jun 2026/)).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
  await expect(page.getByText(`${person.displayName}'s employment details were saved.`)).toBeVisible();
});

for (const viewport of [{ width: 1180, height: 820 }, { width: 820, height: 1180 }]) {
  test(`a rate that never arrived is not called saved at ${viewport.width} px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/staff');
    await page.getByLabel(/Search/).fill(person.displayName);
    await page
      .getByRole('row')
      .filter({ hasText: person.displayName })
      .getByRole('button')
      .last()
      .click();
    await page.getByRole('menuitem', { name: 'Employment details' }).click();
    const dialog = page.getByRole('dialog');
    const form = dialog.locator('.employment-rate-form');
    const add = form.getByRole('button', { name: 'Add rate' });
    const addRate = async (date: string) => {
      await form.getByLabel('Start date').fill(date);
      await form.getByLabel(/^Rate/).fill('20');
      await add.click();
    };
    /** The buttons of the window stay in view, and lie over what is below. */
    const expectAboveTheButtons = async (item: Locator) => {
      await expect(item).toBeInViewport({ ratio: 1 });
      const bar = (await dialog.locator('.ui-dialog-actions').boundingBox())!;
      const box = (await item.boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(bar.y);
    };
    for (const month of [1, 2, 3, 4, 5]) {
      const date = `2026-0${month}-01`;
      await addRate(date);
      await expect(dialog.getByRole('cell', { name: adminDate(date), exact: true })).toBeVisible();
    }
    const rates = `${API}/compensation/staff/*/commission-rates`;
    await page.route(rates, (route) => route.abort());
    await addRate('2026-07-01');
    const message = dialog.getByText(
      'We could not confirm that the rate from 1 Jul 2026 was saved. Tap Add rate again with the same start date: nothing is saved twice.',
    );
    await expectAboveTheButtons(message);
    await expectAboveTheButtons(add);

    // The next one is stored, but the list cannot be read.
    await page.unroute(rates);
    await page.route(rates, (route) =>
      route.request().method() === 'GET' ? route.abort() : route.continue(),
    );
    await addRate('2026-06-01');
    await expectAboveTheButtons(dialog.getByText(/The rates could not be loaded\.$/));
    await expectAboveTheButtons(dialog.getByRole('button', { name: 'Try again' }));
    await expectAboveTheButtons(message);
    await expectAboveTheButtons(add);

    await dialog.getByRole('button', { name: 'Save employment details' }).click();
    const notice = page.locator('.ui-notice').filter({ hasText: 'is not confirmed' });
    await expect(notice).toHaveText(
      `${person.displayName}'s employment details were saved. The rate from 1 Jul 2026 is not confirmed. Open Employment details to check it.`,
    );
    await expect(notice).toHaveClass(/is-warning/);
  });
}

for (const button of ['Save employment details', 'Cancel']) {
  test(`a rate in doubt is named inside the view after ${button}`, async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1180 });
    const stamp = Date.now();
    const people = Object.values(
      seedStaffMembers(
        Object.fromEntries(
          [1, 2, 3, 4, 5, 6, 7, 8].map((number) => [
            `row${number}`,
            { displayName: `QA Long List ${stamp} ${number}`, isActive: true },
          ]),
        ),
      ),
    );
    const last = people.at(-1)!;
    await page.goto('/staff');
    const more = page.getByRole('button', { name: `More actions for ${last.displayName}` });
    await more.scrollIntoViewIfNeeded();
    await more.click();
    await page.getByRole('menuitem', { name: 'Employment details' }).click();
    const dialog = page.getByRole('dialog');
    const form = dialog.locator('.employment-rate-form');
    await form.getByLabel('Start date').fill('2026-06-01');
    await form.getByLabel(/^Rate/).fill('20');
    await page.route(`${API}/compensation/staff/*/commission-rates`, (route) => route.abort());
    await form.getByRole('button', { name: 'Add rate' }).click();
    await expect(dialog.getByText(/could not confirm/)).toBeVisible();
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(200);

    const listed = page.waitForResponse(
      (response) => new URL(response.url()).pathname === '/staff' && response.ok(),
    );
    await dialog.getByRole('button', { name: button }).click();
    await expect(dialog).toHaveCount(0);
    await listed;
    const text = page.getByText(/^(.*were saved\. )?The rate from 1 Jun 2026 is not confirmed/);
    await expect(page.locator('.ui-notice', { has: text })).toBeFocused();
    const { top, bottom, isOnTop } = await text.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const front = document.elementFromPoint(box.x + 2, box.y + 2);
      return { top: box.top, bottom: box.bottom, isOnTop: element.contains(front) };
    });
    expect(top).toBeGreaterThanOrEqual(0);
    expect(bottom).toBeLessThanOrEqual(1180);
    expect(isOnTop).toBe(true);
  });
}
