import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import {
  openBusinessDayDirect,
  resetBusinessDayWorld,
  seedDrinkVariant,
  seedPackagingItems,
  seedSale,
  type SeededPackagingItem,
} from './fixtures/business-day';
import { chooseItem } from './fixtures/item-search';
import {
  API,
  clearReopenedDays,
  closeOnAnotherTill,
  dayOn,
  goBackToYesterday,
  moveOnToToday,
  reopen,
  signInAsAdmin,
  signInAsStaff,
} from './fixtures/reopened-days';
import { isoShift, runPrisma, shopToday } from './fixtures/reporting-seed';
import { seedOrderStaff } from './fixtures/take-order';

/**
 * Stock on a day that an admin opened again (ADR 0030): counting again, and the
 * delivery pages of staff and the owner, which follow the open day. The API
 * tests hold the figures of every case. These follow the whole path.
 */
const RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 10_000)}`;
const YESTERDAY = isoShift(shopToday(), -1);

let staffId: string;
let variantId: string;
let cup: SeededPackagingItem;
let lid: SeededPackagingItem;

function startYesterday(): void {
  clearReopenedDays();
  resetBusinessDayWorld();
  openBusinessDayDirect({
    businessDate: YESTERDAY,
    dayType: 'NORMAL',
    openingFloatCents: 50_000,
    openedByStaffMemberId: staffId,
  });
}

test.beforeAll(() => {
  staffId = seedOrderStaff(`QA Again ${RUN}`).id;
  const items = seedPackagingItems(`AGAIN-${RUN}`, {
    cup: { name: `QA Again Cup ${RUN}`, unit: 'pcs' },
    lid: { name: `QA Again Lid ${RUN}`, unit: 'pcs' },
  });
  cup = items.cup!;
  lid = items.lid!;
  variantId = seedDrinkVariant(`AGAIN-${RUN}`, cup.id, lid.id).id;
});

test.beforeEach(() => startYesterday());

test.afterAll(() => {
  startYesterday();
  // They would ask for a count in every later suite.
  runPrisma(`
    await prisma.inventoryItem.updateMany({
      where: { id: { in: ${JSON.stringify([cup.id, lid.id])} } },
      data: { active: false },
    });
  `);
});

/** As the pages show a date, such as 28 Dec 2026. */
const words = (date: string) =>
  new Intl.DateTimeFormat('en-AU', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
    .format(new Date(`${date}T00:00:00Z`))
    .replace('Sept', 'Sep');

const savedMovements = () =>
  JSON.parse(
    runPrisma(`
      const rows = await prisma.stockMovement.findMany();
      process.stdout.write(JSON.stringify(rows.map((row) => [
        row.businessDate.toISOString().slice(0, 10), row.quantity,
      ])));
    `),
  ) as Array<[string, number]>;

const closingCounts = () =>
  JSON.parse(
    runPrisma(`
      const counts = await prisma.stockCount.findMany({
        where: { phase: 'CLOSE' },
        orderBy: { recordedAt: 'asc' },
        include: { lines: { where: { inventoryItemId: ${JSON.stringify(cup.id)} } } },
      });
      process.stdout.write(JSON.stringify(counts.map((count) => ({
        id: count.id,
        corrects: count.correctsStockCountId,
        cups: count.lines[0].quantity,
      }))));
    `),
  ) as Array<{ id: string; corrects: string | null; cups: number }>;

/** A page left open looks again when it is used after a while. */
async function comeBack(page: Page): Promise<void> {
  await page.clock.fastForward(61_000);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
}

async function count(page: Page, phase: 'open' | 'close', cups: number) {
  const saved = await page.request.post(`${API}/inventory/counts`, {
    data: {
      phase,
      clientGeneratedId: randomUUID(),
      submittedByStaffMemberId: staffId,
      lines: [cup, lid].map(({ id }) => ({
        inventoryItemId: id,
        quantity: cups,
        storageQuarters: 0,
      })),
    },
  });
  expect(saved.status(), await saved.text()).toBe(201);
}

const sell = (dayOrderNumber: number, quantity: number) =>
  seedSale({
    tradingDayId: dayOn(YESTERDAY).id,
    dayOrderNumber,
    status: 'COMPLETED',
    totalCents: 15_000 * quantity,
    payments: [{ method: 'CASH', amountCents: 15_000 * quantity }],
    lines: [{ productVariantId: variantId, quantity }],
  });

/** 100 cups, 2 sold, 98 counted and closed. */
async function workYesterday(page: Page): Promise<void> {
  await count(page, 'open', 100);
  sell(1, 2);
  await count(page, 'close', 98);
}

async function typeNewCount(page: Page, cups: number): Promise<void> {
  await page.goto('/pos/closing');
  await page.getByRole('button', { name: 'Count again' }).tap();
  await expect(page.getByText(/^This is a new count\./)).toBeInViewport();
  await page.getByLabel(`Quantity for ${cup.name}`).fill(String(cups));
  await page.getByLabel(`Quantity for ${lid.name}`).fill('97');
  await page.getByRole('button', { name: '2. Storage', exact: true }).tap();
  await page.getByLabel(`Storage for ${cup.name}`).fill('0');
  await page.getByLabel(`Storage for ${lid.name}`).fill('0');
  await page.keyboard.press('Tab');
}

async function submitCount(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Submit closing count' }).tap();
  // Items of other suites have no answer.
  const anyway = page.getByRole('button', { name: 'Submit anyway' });
  const done = page.getByText('Count submitted').or(page.getByRole('alert'));
  await expect(anyway.or(done).first()).toBeVisible();
  if (await anyway.isVisible()) await anyway.tap();
}

async function closeInPage(page: Page): Promise<void> {
  await page.goto('/pos/close');
  await page.locator('#actualCash').fill('500');
  await page.locator('#closedBy').selectOption(staffId);
  await page
    .locator('.staff-close-day-form')
    .getByRole('button', { name: 'Close day' })
    .tap();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^Close day/ })
    .tap();
  await expect(page.getByText('Business day closed.')).toBeVisible();
}

async function expectFits(page: Page): Promise<void> {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(0);
}

for (const [held, viewport] of [
  ['sideways', { width: 1180, height: 734 }],
  ['upright', { width: 820, height: 1106 }],
] as const) {
  test.describe(`counting again, iPad held ${held}`, () => {
    test.use({ viewport, hasTouch: true });

    test('a drink that was sold after the reopening leaves no gap', async ({
      page,
      browser,
    }) => {
      await signInAsStaff(page);
      await workYesterday(page);
      await closeOnAnotherTill(page, staffId);
      await reopen(browser, YESTERDAY);
      sell(2, 1);

      await page.goto('/pos/close');
      const note = page.getByRole('complementary', {
        name: 'Closing count of a reopened day',
      });
      await expect(note).toContainText(
        'Count again if somebody entered a sale, a delivery or wastage since: enter what is there now.',
      );
      await note.getByRole('link', { name: 'Check the closing count.' }).tap();

      const offer = page.getByRole('region', { name: 'This day was opened again' });
      await expect(offer).toBeInViewport();
      for (const button of await offer.getByRole('button').all()) {
        expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
      await expectFits(page);

      await typeNewCount(page, 97);
      const row = page.locator('.staff-count-row', { hasText: cup.name });
      await expect(row).toContainText('97 counted · 97 expected · No difference');
      await expectFits(page);
      await submitCount(page);
      await expect(page.getByText('Count submitted')).toBeVisible();
      await expect(offer).toHaveCount(0);
      expect(closingCounts()).toMatchObject([
        { corrects: null, cups: 98 },
        { corrects: null, cups: 97 },
      ]);

      const summary = await page.request.get(`${API}/trading-day/current/closing-summary`);
      const { packaging } = (await summary.json()) as {
        packaging: Array<{ inventoryItemId: string }>;
      };
      expect(
        packaging.find(({ inventoryItemId }) => inventoryItemId === cup.id),
      ).toMatchObject({ soldQty: 3, actualQty: 97 });

      await page.goto('/pos/close');
      await expect(page.locator('#actualCash')).toBeVisible();
      await expect(note).toContainText('Cups and lids were counted again at');
      await expect(note).toContainText('Close the day now.');
      await expectFits(page);
      await closeInPage(page);

      const context = await browser.newContext();
      const owner = await context.newPage();
      await signInAsAdmin(owner);
      const gaps = await owner.request.get(
        `${API}/inventory/gaps?businessDate=${YESTERDAY}`,
      );
      const report = (await gaps.json()) as {
        counts: Array<{
          phase: string;
          rows: Array<{ inventoryItemId: string }>;
        }>;
      };
      expect(
        report.counts
          .find(({ phase }) => phase === 'close')!
          .rows.find(({ inventoryItemId }) => inventoryItemId === cup.id),
      ).toMatchObject({ countedQty: 97, expectedQty: 97, gapQty: 0 });
      await context.close();
    });

    test('the second till hears of the newer count and decides', async ({
      page,
      browser,
    }) => {
      await signInAsStaff(page);
      await workYesterday(page);
      await closeOnAnotherTill(page, staffId);
      await reopen(browser, YESTERDAY);
      const context = await browser.newContext({ viewport, hasTouch: true });
      const other = await context.newPage();
      await signInAsStaff(other);

      await typeNewCount(page, 95);
      await typeNewCount(other, 97);
      await submitCount(other);
      await expect(other.getByText('Count submitted')).toBeVisible();

      await submitCount(page);
      const why = page.getByText(
        'Someone saved a newer closing count. This count was not saved.',
      );
      await expect(why).toBeInViewport();
      const keep = page.getByRole('button', { name: 'Use unfinished count' });
      await expect(keep).toBeInViewport();
      await expectFits(page);
      expect(closingCounts()).toHaveLength(2);

      await keep.tap();
      await page.getByRole('button', { name: '1. Counter', exact: true }).tap();
      await expect(page.getByLabel(`Quantity for ${cup.name}`)).toHaveValue('95');
      await submitCount(page);
      await expect(page.getByText('Count submitted')).toBeVisible();
      const [, second, third] = closingCounts();
      expect(third).toMatchObject({ corrects: second!.id, cups: 95 });
      await context.close();
    });

    test('a forgotten drink that staff follow the page for leaves no gap', async ({
      page,
      browser,
    }) => {
      // 100 cups and 3 drinks made, but only 2 were entered: 97 are there.
      await signInAsStaff(page);
      await count(page, 'open', 100);
      sell(1, 2);
      await count(page, 'close', 97);
      await closeOnAnotherTill(page, staffId);
      await reopen(browser, YESTERDAY);
      sell(2, 1);

      await page.goto('/pos/closing');
      const offer = page.getByRole('region', { name: 'This day was opened again' });
      await expect(offer).toContainText('also a forgotten one? Then count again');
      await expect(offer).toContainText(
        'Enter all sales, deliveries and wastage first. Count last, then close the day.',
      );
      await expectFits(page);
      await offer.getByRole('button', { name: 'Count again' }).tap();
      const back = page.getByRole('button', { name: 'Back to the saved count' });
      expect((await back.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await back.tap();
      await expect(offer).toBeVisible();

      await typeNewCount(page, 97);
      await expect(
        page.locator('.staff-count-row', { hasText: cup.name }),
      ).toContainText('97 counted · 97 expected · No difference');
      await submitCount(page);
      await expect(page.getByText('Count submitted')).toBeVisible();

      const context = await browser.newContext();
      const owner = await context.newPage();
      await signInAsAdmin(owner);
      await owner.goto(`/reports/daily-inventory?date=${YESTERDAY}#cup-gaps`);
      await expect(
        owner.getByText('Counted again after the day was reopened.'),
      ).toBeVisible();
      // The first count was 1 short, and the owner still hears of it.
      await closeInPage(page);
      await owner.goto('/dashboard');
      await expect(
        owner.getByRole('link', { name: /^Open .*: Cups and lids$/ }),
      ).toBeVisible();
      // Items of other suites were not counted. Their lines come first.
      const more = owner.getByRole('button', { name: /^Show .* more: Cups and lids$/ });
      if (await more.isVisible()) await more.click();
      await expect(
        owner.getByText(
          new RegExp(`${cup.name}: 1 short at an earlier count on .* The new count has no gap\\.`),
        ),
      ).toBeVisible();
      await context.close();
    });

    test('a count from before the day was opened once more waits for staff', async ({
      page,
      browser,
    }) => {
      await signInAsStaff(page);
      await workYesterday(page);
      await closeOnAnotherTill(page, staffId);
      await reopen(browser, YESTERDAY);
      await typeNewCount(page, 97);
      const context = await browser.newContext({ viewport, hasTouch: true });
      const other = await context.newPage();
      await signInAsStaff(other);
      await closeInPage(other);
      await reopen(browser, YESTERDAY);
      sell(2, 1);

      await submitCount(page);
      await expect(
        page.getByText('The day was closed and opened again since.'),
      ).toBeInViewport();
      const use = page.getByRole('button', { name: 'Use unfinished count' });
      await expect(use).toBeInViewport();
      await expectFits(page);
      expect(closingCounts()).toHaveLength(1);
      await use.tap();
      await expect(page.getByText(/^This is a new count\./)).toBeVisible();
      await expect(
        page.locator('.staff-count-row', { hasText: cup.name }),
      ).toContainText('97 counted · 97 expected · No difference');
      await submitCount(page);
      await expect(page.getByText('Count submitted')).toBeVisible();
      expect(closingCounts()).toMatchObject([
        { corrects: null, cups: 98 },
        { corrects: null, cups: 97 },
      ]);
      await context.close();
    });

    test('a later day that was already opened leaves only the correction', async ({
      page,
      browser,
    }) => {
      await signInAsStaff(page);
      await workYesterday(page);
      await moveOnToToday(page, staffId);
      await goBackToYesterday(page, browser, staffId);

      await page.goto('/pos/closing');
      const offer = page.getByRole('region', { name: 'This day was opened again' });
      await expect(offer).toContainText(
        `You cannot count this day again. ${words(shopToday())} was already opened`,
      );
      await expect(offer.getByRole('button')).toHaveText(['Correct this count']);
      await expectFits(page);
    });
  });
}

test.describe('deliveries follow the open day', () => {
  test.use({ viewport: { width: 1180, height: 734 }, hasTouch: true });

  test('a page of staff that was left open', async ({ page, browser }) => {
    await page.clock.install();
    await signInAsStaff(page);
    await moveOnToToday(page, staffId);
    await page.goto('/pos/movements');
    await expect(page.getByRole('heading', { name: "Today's entries" })).toBeVisible();
    await goBackToYesterday(page, browser, staffId);
    await comeBack(page);
    await expect(
      page.getByRole('heading', { name: `Entries of ${words(YESTERDAY)}` }),
    ).toBeVisible();
    await chooseItem(page, cup.name);
    await page.locator('#movement-quantity').fill('50');
    await page.getByRole('button', { name: 'Record movement' }).tap();
    await expect.poll(savedMovements).toEqual([[YESTERDAY, 50]]);
  });

  test('a typed delivery goes into no day that was not on the screen', async ({
    page,
    browser,
  }) => {
    await page.clock.install();
    await signInAsStaff(page);
    await moveOnToToday(page, staffId);
    await page.goto('/pos/movements');
    await chooseItem(page, cup.name);
    await page.locator('#movement-quantity').fill('50');
    await goBackToYesterday(page, browser, staffId);
    await comeBack(page);
    const record = page.getByRole('button', { name: 'Record movement' });
    await record.tap();
    await expect(
      page.getByText(
        `This was not saved. The open day is now ${words(YESTERDAY)}.`,
      ),
    ).toBeVisible();
    await expect(page.locator('#movement-quantity')).toHaveValue('50');
    expect(savedMovements()).toEqual([]);
    await record.tap();
    await expect.poll(savedMovements).toEqual([[YESTERDAY, 50]]);
  });

  test('the page of the owner, and the notice on the till', async ({
    page,
    browser,
  }) => {
    const context = await browser.newContext();
    const till = await context.newPage();
    await signInAsStaff(till);
    await moveOnToToday(till, staffId);
    await page.clock.install();
    await signInAsAdmin(page);
    await page.goto('/deliveries');
    await expect(
      page.getByRole('heading', { name: `Open day: ${words(shopToday())}` }),
    ).toBeVisible();
    await goBackToYesterday(till, browser, staffId);
    await comeBack(page);
    await expect(
      page.getByRole('heading', { name: `Open day: ${words(YESTERDAY)}` }),
    ).toBeVisible();

    await till.goto('/pos/closing');
    await expect(till.locator('.open-day-notice')).toContainText('is open again.');
    await context.close();
  });
});
