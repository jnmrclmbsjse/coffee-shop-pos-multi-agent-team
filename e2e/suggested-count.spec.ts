import { randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  openBusinessDayDirect,
  resetBusinessDayWorld,
  seedSale,
} from './fixtures/business-day';
import { chooseLevel, switchToPictures } from './fixtures/level-view';
import {
  API,
  clearReopenedDays,
  dayOn,
  moveOnToToday,
  signInAsAdmin,
  signInAsStaff,
} from './fixtures/reopened-days';
import { isoShift, shopToday } from './fixtures/reporting-seed';
import {
  clearSuggestedWorld,
  seedSuggestedWorld,
  type SuggestedWorld,
} from './fixtures/suggested-count';
import { seedOrderStaff } from './fixtures/take-order';

/**
 * The suggested count at closing (ADR 0041), from the count of staff to the
 * report and the Buy list of the owner. The API tests hold the amounts.
 */
const RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 10_000)}`;
const TODAY = shopToday();
const YESTERDAY = isoShift(TODAY, -1);

let staffId: string;
let world: SuggestedWorld;

function clearDays(): void {
  clearReopenedDays();
  resetBusinessDayWorld();
}

test.beforeAll(() => {
  staffId = seedOrderStaff(`QA Closer ${RUN}`).id;
  world = seedSuggestedWorld(RUN);
});

test.beforeEach(async ({ page }) => {
  clearDays();
  openBusinessDayDirect({
    businessDate: YESTERDAY,
    dayType: 'NORMAL',
    openingFloatCents: 50_000,
    openedByStaffMemberId: staffId,
  });
  await signInAsStaff(page);
  // Last night everything was full.
  const saved = await page.request.post(`${API}/inventory/counts`, {
    data: {
      phase: 'close',
      clientGeneratedId: randomUUID(),
      submittedByStaffMemberId: staffId,
      lines: [
        ...[world.syrup, world.cocoa, world.beans].map(({ id }) => ({
          inventoryItemId: id,
          level: 'FULL',
          storageQuarters: 0,
        })),
        {
          inventoryItemId: world.oat.id,
          quantity: 10,
          openLevel: 'EMPTY',
          storageQuarters: 0,
        },
      ],
    },
  });
  expect(saved.status(), await saved.text()).toBe(201);
  await moveOnToToday(page, staffId);
  seedSale({
    tradingDayId: dayOn(TODAY).id,
    dayOrderNumber: 1,
    status: 'COMPLETED',
    totalCents: 75_000,
    payments: [{ method: 'CASH', amountCents: 75_000 }],
    lines: [{ productVariantId: world.latteId, quantity: 5 }],
  });
});

test.afterAll(() => {
  clearDays();
  clearSuggestedWorld(world);
});

const rowOf = (page: Page, { name }: { name: string }) =>
  page.locator('.staff-count-row', { hasText: name });
const looksRight = (row: Locator) =>
  row.getByRole('button', { name: /^Looks right/ });

/** Where each row is on the page, and how high it is. */
const places = (page: Page) =>
  page.locator('.staff-count-row').evaluateAll((rows) =>
    rows.map((row) => {
      const { top, height } = row.getBoundingClientRect();
      return [Math.round(top + window.scrollY), Math.round(height)];
    }),
  );

async function expectFits(page: Page): Promise<void> {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(0);
}

for (const [device, viewport] of [
  ['iPad sideways', { width: 1180, height: 734 }],
  ['iPad upright', { width: 820, height: 1106 }],
  ['phone', { width: 390, height: 844 }],
] as const) {
  for (const view of ['Words', 'Pictures'] as const) {
    test(`nothing on the page moves, ${device}, ${view}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      seedSale({
        tradingDayId: dayOn(TODAY).id,
        dayOrderNumber: 2,
        status: 'COMPLETED',
        totalCents: 15_000,
        payments: [{ method: 'CASH', amountCents: 15_000 }],
        lines: [{ productVariantId: world.mysteryId, quantity: 1 }],
      });
      let release!: () => void;
      const isReleased = new Promise<void>((resolve) => (release = resolve));
      await page.route('**/closing-suggestions', async (route) => {
        await isReleased;
        await route.continue();
      });
      await page.goto('/pos/closing');
      const syrup = rowOf(page, world.syrup);
      await expect(syrup).toBeVisible();
      if (view === 'Pictures') await switchToPictures(page);
      // The page slides in when it opens.
      await page.evaluate(() =>
        Promise.all(document.getAnimations().map(({ finished }) => finished)),
      );
      const before = await places(page);

      release();
      await expect(syrup).toContainText('Suggestion: about half');
      await expect(syrup).toContainText('May be too high. No recipe: QA Latte');
      expect(await places(page)).toEqual(before);
      await expectFits(page);
      const button = looksRight(syrup);
      const size = (await button.boundingBox())!;
      expect(size.height).toBeGreaterThanOrEqual(44);

      await button.click();
      await expect(syrup).toContainText('Suggestion accepted');
      await chooseLevel(rowOf(page, world.cocoa), 'Low');
      await looksRight(rowOf(page, world.oat)).click();
      expect(await places(page)).toEqual(before);
    });
  }
}

test('staff accept one, change one and forget one, and the owner sees it', async ({
  page,
  browser,
}) => {
  await page.setViewportSize({ width: 1180, height: 734 });
  await page.goto('/pos/closing');
  const syrup = rowOf(page, world.syrup);
  const cocoa = rowOf(page, world.cocoa);
  const oat = rowOf(page, world.oat);

  await expect(syrup).toContainText('Suggestion: about half');
  await expect(oat).toContainText(
    'Suggestion: 9 full cartons, the open one a quarter',
  );
  // A suggestion is not an answer.
  await expect(page.locator('.staff-count-row input:checked')).toHaveCount(0);
  await expect(page.getByLabel(`Quantity for ${world.oat.name}`)).toHaveValue('');
  await expect(syrup.getByRole('radio', { name: /^Half\s*, Suggested$/ })).not.toBeChecked();

  await looksRight(syrup).click();
  await expect(syrup.getByRole('radio', { name: 'Half', exact: true })).toBeChecked();
  await expect(syrup).toContainText('Suggestion accepted');
  await chooseLevel(cocoa, 'Low');
  await expect(cocoa).toContainText('You chose another answer.');
  await looksRight(oat).click();
  await expect(page.getByLabel(`Quantity for ${world.oat.name}`)).toHaveValue('9');

  // Another person signs in, or the page reloads: the answers are still there.
  await page.reload();
  await expect(syrup).toContainText('Suggestion accepted');
  await expect(looksRight(rowOf(page, world.beans))).toBeVisible();

  await page.getByRole('button', { name: '2. Storage', exact: true }).click();
  await expect(page.getByText(/Suggest(ion|ed\b)/)).toHaveCount(0);
  for (const item of [world.syrup, world.cocoa, world.oat]) {
    await page.getByLabel(new RegExp(`^(Sealed|Storage).* for ${item.name}`)).fill('0');
  }
  await page.getByRole('button', { name: 'Submit closing count' }).click();
  await page.getByRole('button', { name: 'Submit anyway' }).click();
  await expect(page.getByText('Count submitted')).toBeVisible();

  const closed = await page.request.post(`${API}/trading-day/close`, {
    data: {
      clientGeneratedId: randomUUID(),
      actualCashCents: 125_000,
      closedByStaffMemberId: staffId,
    },
  });
  expect(closed.status(), await closed.text()).toBe(201);

  const context = await browser.newContext({
    viewport: { width: 1180, height: 734 },
  });
  const owner = await context.newPage();
  await signInAsAdmin(owner);
  await owner.goto(`/reports/daily-inventory?date=${TODAY}`);
  const guide = owner.getByRole('table', {
    name: 'Ingredients: expected and counted',
  });
  const reported = ({ name }: { name: string }) =>
    guide.getByRole('row').filter({ hasText: name });
  await expect(reported(world.syrup)).toContainText('Suggestion accepted');
  await expect(reported(world.syrup)).toContainText('No difference');
  await expect(reported(world.cocoa)).toContainText(
    'Suggested: half. Staff chose low.',
  );
  await expect(reported(world.beans)).toContainText('Not counted');
  await expect(reported(world.beans)).toContainText('700 g in total');
  await expectFits(owner);

  // 700 g of the forgotten beans is under three-quarters of a bag.
  await owner.goto('/buy-list');
  const beans = owner
    .getByRole('region', { name: /^Buy/ })
    .getByRole('listitem')
    .filter({ hasText: world.beans.name });
  await expect(beans).toContainText('Estimate');
  await expect(beans).toContainText('Buy 1 bag');
  await expect(beans).toContainText('Expected: about ⅔ bag left');
  await expectFits(owner);
  await owner.setViewportSize({ width: 390, height: 844 });
  await expectFits(owner);
  await owner.goto(`/reports/daily-inventory?date=${TODAY}`);
  await expect(reported(world.cocoa)).toContainText('Staff chose low.');
  await expectFits(owner);
  await context.close();

  // Staff still see only what was counted.
  await page.goto('/pos/restock');
  await expect(page.getByText('Buy', { exact: false }).first()).toBeVisible();
  await expect(page.getByText('Estimate')).toHaveCount(0);
});
