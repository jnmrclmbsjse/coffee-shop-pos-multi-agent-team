import { randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  openPackagingDay,
  resetPackagingWorld,
  seedPackagingCatalog,
  seedPackagingStaff,
  type PackagingCatalog,
  type SeededItem,
} from './fixtures/packaging-servings';
import { runPrisma } from './fixtures/reporting-seed';

/**
 * Cups and lids are counted first (ADR 0035). The unit and API tests cover the
 * rules. This suite covers what only the whole app can show: the expected
 * number is in no network answer of the count screen before both answers, and a
 * gap with its reason and first value reaches the owner.
 */

const STAFF_USERNAME = process.env.E2E_STAFF_USERNAME ?? 'staff';
const STAFF_PASSWORD =
  process.env.E2E_STAFF_PASSWORD ?? 'replace-before-seeding';
const ADMIN_USERNAME = process.env.E2E_ADMIN_USERNAME ?? 'admin';
const ADMIN_PASSWORD =
  process.env.E2E_ADMIN_PASSWORD ?? 'replace-before-seeding';

const TAG = `cups-${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const DAY = '2027-07-01';

let catalog: PackagingCatalog;
let staff: SeededItem;

test.describe.configure({ mode: 'serial' });

test.beforeAll(() => {
  staff = seedPackagingStaff(`Maya ${TAG}`);
  catalog = seedPackagingCatalog(TAG);
});

test.beforeEach(() => {
  resetPackagingWorld();
  openPackagingDay({ businessDate: DAY, openedByStaffMemberId: staff.id });
});

test.afterAll(() => {
  resetPackagingWorld();
  openPackagingDay({ businessDate: DAY, openedByStaffMemberId: staff.id });
});

function apiOrigin(baseURL: string | undefined): string {
  if (process.env.E2E_API_URL) return process.env.E2E_API_URL;
  const hostname = baseURL ? new URL(baseURL).hostname : '127.0.0.1';
  return `http://${hostname}:3000`;
}

async function signInAsStaff(page: Page) {
  await page.goto('/staff/sign-in');
  await page.getByRole('button', { name: 'Use Username and Password' }).click();
  await expect(page.locator('#staff-username')).toBeFocused();
  await page.locator('#staff-username').fill(STAFF_USERNAME);
  await page.locator('#staff-password').fill(STAFF_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/pos(\/order)?$/);
}

async function post(page: Page, url: string, data: unknown) {
  const response = await page.request.post(url, { data });
  expect(response.ok(), `${url}: ${await response.text()}`).toBe(true);
  return (await response.json()) as Record<string, unknown>;
}

/** Words that break in the middle. */
function wordsInTwoLines(cells: Locator): Promise<string[]> {
  return cells.evaluateAll((elements) =>
    elements.flatMap((element) => {
      const text = element.firstChild as Text;
      return [...text.data.matchAll(/\S+/g)]
        .filter(({ 0: word, index }) => {
          const range = document.createRange();
          range.setStart(text, index);
          range.setEnd(text, index + word.length);
          return range.getClientRects().length > 1;
        })
        .map(([word]) => word);
    }),
  );
}

/** Cups and lids in the morning, then one order that takes two of each. */
async function countInTheMorningAndSell(page: Page, api: string, counter = 30) {
  await post(page, `${api}/inventory/counts`, {
    clientGeneratedId: randomUUID(),
    phase: 'open',
    submittedByStaffMemberId: staff.id,
    lines: [catalog.items.cup!, catalog.items.lid!].map(({ id }) => ({
      inventoryItemId: id,
      quantity: counter,
      storageQuarters: 400,
    })),
  });
  // Two drinks in one.
  const variant = Object.values(catalog.products).find(({ name }) =>
    name.startsWith('QA Buy One Take One'),
  )!.variants.regular!;
  const orderId = randomUUID();
  const order = await post(page, `${api}/orders`, {
    clientGeneratedId: orderId,
    deviceId: `cups-${randomUUID()}`,
    productVariantId: variant.id,
    quantity: 1,
    serviceType: 'TAKE_OUT',
  });
  await post(page, `${api}/orders/${orderId}/complete`, {
    payments: [{ method: 'CASH', amountCents: order.totalCents }],
  });
}

test('the expected number comes only after both answers, and the gap reaches the owner', async ({
  page,
  browser,
  baseURL,
}) => {
  const api = apiOrigin(baseURL);
  await signInAsStaff(page);
  await countInTheMorningAndSell(page, api);

  const answers: { url: string; body: string }[] = [];
  page.on('response', async (response) => {
    if (response.url().startsWith(api)) {
      answers.push({
        url: response.url(),
        body: await response.text().catch(() => ''),
      });
    }
  });
  const asked = () =>
    answers.filter(({ url }) => url.endsWith('/expected-amounts'));

  await page.goto('/pos/closing');
  const cup = catalog.items.cup!;
  const row = page.locator('.staff-count-row', { hasText: cup.name });
  await page.getByLabel(`Quantity for ${cup.name}`).fill('27');
  await page.getByRole('button', { name: '2. Storage', exact: true }).click();
  await page.waitForLoadState('networkidle');
  await expect(row).not.toContainText('expected');
  expect(answers.length).toBeGreaterThan(0);
  expect(asked()).toEqual([]);
  for (const { url, body } of answers) {
    expect(body, url).not.toMatch(/expected(Qty|Quantity)"\s*:\s*\d/);
  }

  await page.getByLabel(`Storage for ${cup.name}`).fill('100');
  await expect(row).not.toContainText('expected');
  await page.keyboard.press('Tab');
  await expect(row).toContainText('127 counted · 128 expected');
  await expect(row).toContainText('1 piece short');
  expect(asked()).toHaveLength(1);

  // A new count after seeing the number, with a reason for the rest.
  await page.getByRole('button', { name: '1. Counter', exact: true }).click();
  await page.getByLabel(`Quantity for ${cup.name}`).fill('26');
  await expect(row).toContainText('2 pieces short');
  await row.getByRole('button', { name: /^Choose a reason/ }).click();
  await row.getByText('Cracked or damaged').click();
  await page.locator('#close-submitted-by').selectOption(staff.id);
  await page.getByRole('button', { name: 'Submit closing count' }).click();
  await page.getByRole('button', { name: 'Submit anyway' }).click();
  await expect(page.getByText('Count submitted')).toBeVisible();
  await expect(page.getByText('Reason: Cracked or damaged')).toBeVisible();

  const gapsUrl = `${api}/inventory/gaps?businessDate=${DAY}`;
  expect((await page.request.get(gapsUrl)).status()).toBe(403);

  const owner = await (await browser.newContext({ baseURL })).newPage();
  await owner.goto('/sign-in');
  await owner.locator('#username').fill(ADMIN_USERNAME);
  await owner.locator('#password').fill(ADMIN_PASSWORD);
  await owner.getByRole('button', { name: 'Sign in' }).click();
  await expect(owner).toHaveURL(/\/dashboard$/);
  const report = (await (await owner.request.get(gapsUrl)).json()) as {
    counts: { phase: string; rows: Record<string, unknown>[] }[];
  };
  const closing = report.counts.find(({ phase }) => phase === 'close')!;
  const rowOf = (item: SeededItem) =>
    closing.rows.find(({ inventoryItemId }) => inventoryItemId === item.id);
  expect(rowOf(cup)).toMatchObject({
    state: 'COUNTED',
    countedQty: 126,
    expectedQty: 128,
    gapQty: -2,
    reason: 'DAMAGED',
    firstQty: 127,
  });
  // On the page of the daily inventory report.
  await owner.goto('/reports/daily-inventory');
  await owner.getByLabel('Business date').fill(DAY);
  const gaps = owner.getByRole('table', { name: /^Closing count by/ });
  await expect(gaps.getByRole('row', { name: cup.name })).toContainText(
    /First count: 127 at \d+:\d\d [AP]M\. Changed to 126 after the expected number was shown\./,
  );
  await expect(
    gaps.getByRole('row', { name: catalog.items.lid!.name }),
  ).toContainText('Not counted');
  // 761px is the narrowest table that has its headings on screen.
  for (const width of [820, 761]) {
    await owner.setViewportSize({ width, height: 1180 });
    expect(await wordsInTwoLines(gaps.locator('thead th'))).toEqual([]);
    expect(
      await owner.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      ),
    ).toBeLessThanOrEqual(0);
  }

  // Skipped, and not zero.
  expect(rowOf(catalog.items.lid!)).toMatchObject({
    state: 'NOT_COUNTED',
    countedQty: null,
    gapQty: null,
  });
  await owner.context().close();
});

test('the slower of two devices hears of the newer count and decides', async ({
  page,
  browser,
  baseURL,
}) => {
  const api = apiOrigin(baseURL);
  const cup = catalog.items.cup!;
  const typeCount = async (device: Page, cups: number) => {
    await device.goto('/pos/closing');
    await device.getByLabel(`Quantity for ${cup.name}`).fill(String(cups));
    await device.getByRole('button', { name: '2. Storage', exact: true }).click();
    await device.getByLabel(`Storage for ${cup.name}`).fill('100');
    await device.locator('#close-submitted-by').selectOption(staff.id);
  };
  const submit = async (device: Page) => {
    await device.getByRole('button', { name: 'Submit closing count' }).click();
    await device.getByRole('button', { name: 'Submit anyway' }).click();
  };
  const closingCups = async () => {
    const sheet = await page.request.get(`${api}/inventory/counts/closing-sheet`);
    const { submittedCount } = (await sheet.json()) as {
      submittedCount: { lines: { inventoryItemId: string; quantity: number }[] };
    };
    return submittedCount.lines.find(
      ({ inventoryItemId }) => inventoryItemId === cup.id,
    )!.quantity;
  };

  // The phone opens the page first, and the iPad saves first.
  await page.setViewportSize({ width: 390, height: 844 });
  await signInAsStaff(page);
  await countInTheMorningAndSell(page, api);
  await typeCount(page, 26);
  const iPad = await (
    await browser.newContext({ baseURL, viewport: { width: 1180, height: 734 } })
  ).newPage();
  await signInAsStaff(iPad);
  await typeCount(iPad, 28);
  await submit(iPad);
  await expect(iPad.getByText('Count submitted')).toBeVisible();

  await submit(page);
  await expect(
    page.getByText(
      'Someone saved a newer closing count. This count was not saved.',
    ),
  ).toBeInViewport();
  const savedBy = page.getByText(/saved the closing count below on/);
  await expect(savedBy).toContainText(staff.name);
  await expect(savedBy).toContainText(
    'Your numbers are still on this device as an unfinished count',
  );
  // Only what happened is bold.
  const weights = await savedBy
    .locator('xpath=..')
    .locator('p')
    .evaluateAll((lines) => lines.map((line) => getComputedStyle(line).fontWeight));
  expect(weights).toEqual(['650', '400', '400', '400']);
  expect(await closingCups()).toBe(28);

  await page.getByRole('button', { name: 'Use unfinished count' }).click();
  await expect(page.getByLabel(`Storage for ${cup.name}`)).toHaveValue('100');
  await page.getByRole('button', { name: '1. Counter', exact: true }).click();
  await expect(page.getByLabel(`Quantity for ${cup.name}`)).toHaveValue('26');
  expect(await closingCups()).toBe(28);
  await submit(page);
  await expect(page.getByText('Count submitted')).toBeVisible();
  expect(await closingCups()).toBe(26);
  await iPad.context().close();
});

for (const [width, height] of [
  [1180, 734],
  [820, 1094],
] as const) {
  for (const loading of ['at once', 'after a delay', 'never'] as const) {
    test(`the next row stays where it is, ${width} wide, number loads ${loading}`, async ({
      page,
      baseURL,
    }) => {
      await page.setViewportSize({ width, height });
      await signInAsStaff(page);
      await countInTheMorningAndSell(page, apiOrigin(baseURL));
      const asksOpenOne = catalog.items.bareCup!;
      const setOpenOne = (data: object) =>
        runPrisma(`await prisma.inventoryItem.update({
          where: { id: '${asksOpenOne.id}' },
          data: ${JSON.stringify(data)},
        });`);
      setOpenOne({
        reconciled: false,
        baseUnit: 'ML',
        fullSize: 1000,
        openOneMeasured: true,
      });
      await page.route(
        '**/inventory/counts/expected-amounts',
        async (route) => {
          if (loading === 'never') return route.abort();
          if (loading === 'after a delay') await page.waitForTimeout(700);
          return route.continue();
        },
      );
      await page.goto('/pos/closing');
      await expect(page.locator('.staff-count-row').first()).toBeVisible();
      // The page slides in when it opens.
      await page.evaluate(() =>
        Promise.all(document.getAnimations().map(({ finished }) => finished)),
      );
      const names = [catalog.items.cup!.name, catalog.items.lid!.name];
      const rows = page.locator('.staff-count-row');
      const nextTo = async (name: string) => {
        await expect(rows.filter({ hasText: name })).toBeVisible();
        const texts = await rows.allInnerTexts();
        return rows.nth(texts.findIndex((text) => text.includes(name)) + 1);
      };
      /** Types at the counter, and says that no row moved. */
      const typeAtCounter = async (name: string, value: string, shown = '') => {
        const row = rows.filter({ hasText: name });
        const next = await nextTo(name);
        const box = page.getByLabel(`Quantity for ${name}`);
        await box.scrollIntoViewIfNeeded();
        const before = (await next.boundingBox())!;
        await box.fill(value);
        await box.blur();
        await expect(row).toContainText(shown);
        expect(await next.boundingBox()).toEqual(before);
      };
      for (const name of names) await typeAtCounter(name, '26');
      // An item that asks how full the open one is, on the same page.
      await typeAtCounter(asksOpenOne.name, '3');
      const openOne = rows.filter({ hasText: asksOpenOne.name });
      const half = openOne.getByText('Half', { exact: true });
      await half.scrollIntoViewIfNeeded();
      const afterOpenOne = await nextTo(asksOpenOne.name);
      const beforeLevel = (await afterOpenOne.boundingBox())!;
      await half.click();
      await expect(openOne.getByLabel('Half', { exact: true })).toBeChecked();
      expect(await afterOpenOne.boundingBox()).toEqual(beforeLevel);
      // Also low on the screen, where the browser would scroll for the focus.
      const full = openOne.getByText('Full', { exact: true });
      await full.evaluate((label) => label.scrollIntoView({ block: 'end' }));
      const beforeLow = (await afterOpenOne.boundingBox())!;
      // A tap at the place. Safari scrolls by whole pixels, so a part of a pixel
      // can be cut off here, and click() would first scroll by one pixel.
      const box = (await full.boundingBox())!;
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await expect(openOne.getByLabel('Full', { exact: true })).toBeChecked();
      expect(await afterOpenOne.boundingBox()).toEqual(beforeLow);
      // Storage is not answered, so there is no line that says so.
      await expect(page.locator('.cup-gap')).toHaveCount(0);
      await page
        .getByRole('button', { name: '2. Storage', exact: true })
        .click();
      // Safari on the iPad does not hold the page still by itself.
      await page.addStyleTag({
        content: '* { overflow-anchor: none !important; }',
      });

      for (const name of names) {
        const row = rows.filter({ hasText: name });
        const next = await nextTo(name);
        const still = row.getByRole('button', { name: /^Use 100, the last count,/ });
        // Below the header. Under it, click() would first scroll the page.
        await still.evaluate((button) => button.scrollIntoView({ block: 'center' }));
        const before = (await next.boundingBox())!;
        await still.click();
        if (loading === 'after a delay') {
          await expect(row).toContainText('Checking…');
          expect(await next.boundingBox()).toEqual(before);
        }
        await expect(row).toContainText(
          loading === 'never' ? 'not load' : '126 counted · 128 expected',
        );
        expect(await next.boundingBox()).toEqual(before);
        await expect(row.getByRole('radio')).toHaveCount(0);
      }

      // Back at the counter, with a storage answer.
      await page
        .getByRole('button', { name: '1. Counter', exact: true })
        .click();
      await expect(page.locator('.cup-gap')).toHaveCount(2);
      for (const name of names) {
        await typeAtCounter(
          name,
          '25',
          loading === 'never' ? 'not load' : '125 counted · 128 expected',
        );
      }
      await expect(page.locator('.cup-gap-reasons')).toHaveCount(0);
      await expect(openOne.getByLabel('Full', { exact: true })).toBeChecked();
      setOpenOne({
        reconciled: true,
        baseUnit: null,
        fullSize: null,
        openOneMeasured: false,
      });
    });
  }
}

test('staff can submit when the expected number cannot be loaded', async ({
  page,
  baseURL,
}) => {
  await signInAsStaff(page);
  await countInTheMorningAndSell(page, apiOrigin(baseURL));
  await page.route('**/inventory/counts/expected-amounts', (route) =>
    route.abort(),
  );
  await page.goto('/pos/closing');
  const cup = catalog.items.cup!;
  await page.getByLabel(`Quantity for ${cup.name}`).fill('27');
  await page.getByRole('button', { name: '2. Storage', exact: true }).click();
  await page.getByLabel(`Storage for ${cup.name}`).fill('100');
  await page.keyboard.press('Tab');
  await expect(
    page
      .locator('.cup-list-note')
      .getByText('Expected numbers did not load. Keep counting'),
  ).toBeVisible();
  await page.locator('#close-submitted-by').selectOption(staff.id);
  await page.getByRole('button', { name: 'Submit closing count' }).click();
  await page.getByRole('button', { name: 'Submit anyway' }).click();
  await expect(page.getByText('Count submitted')).toBeVisible();
  // The saved count has the number, but nobody asked for a reason.
  await expect(
    page.getByText('Not asked. The number did not load.'),
  ).toBeVisible();
});

test('no answer for staff has the expected number before the count, Close Day included', async ({
  page,
  baseURL,
}) => {
  const api = apiOrigin(baseURL);
  await signInAsStaff(page);
  // 3,030 + 100 less 2: a number that nothing else has.
  await countInTheMorningAndSell(page, api, 3030);
  const { currentOpenBusinessDayId } = (await (
    await page.request.get(`${api}/trading-day`)
  ).json()) as { currentOpenBusinessDayId: string };

  // Every route that staff can read, as in route-access.spec.ts.
  const expectNowhere = async (amount: RegExp, dayId: string) => {
    for (const path of [
      '/auth/session',
      '/catalog/categories',
      '/catalog/products',
      '/inventory/counts/closing-sheet',
      '/inventory/counts/opening-sheet',
      '/inventory/counts/staff',
      '/inventory/movements',
      '/inventory/restock',
      '/orders/parked',
      `/reporting/staff-order-ledger/${dayId}`,
      '/staff/selectable',
      '/trading-day',
      '/trading-day/current',
      '/trading-day/current/cash-movements',
      '/trading-day/current/closing-summary',
      '/trading-day/latest-closing',
    ]) {
      const response = await page.request.get(`${api}${path}`);
      expect(response.ok(), path).toBe(true);
      expect(await response.text(), path).not.toMatch(amount);
    }
  };
  await expectNowhere(/\b3128\b/, currentOpenBusinessDayId);

  const cup = catalog.items.cup!;
  const row = page
    .locator('.staff-packaging-table tbody tr')
    .filter({ hasText: cup.name });
  await page.goto('/pos/close');
  await expect(row.locator('td')).toHaveText([
    '— shown after the count',
    '— no closing count',
    '— needs count',
  ]);
  for (const [width, height] of [
    [1180, 734],
    [820, 1094],
  ] as const) {
    await page.setViewportSize({ width, height });
    const tooWide = await page
      .locator('html, .staff-packaging-table')
      .evaluateAll((parts) =>
        parts.map((part) => part.scrollWidth - part.clientWidth),
      );
    expect(tooWide, `${width} wide`).toEqual([0, 0]);
  }

  const count = (lines: object[]) =>
    post(page, `${api}/inventory/counts`, {
      clientGeneratedId: randomUUID(),
      phase: 'close',
      submittedByStaffMemberId: staff.id,
      lines,
    });
  // The cup is skipped in a saved count, then counted.
  await count([
    { inventoryItemId: catalog.items.lid!.id, quantity: 1, storageQuarters: 4 },
  ]);
  await page.reload();
  await expect(row.locator('td')).toHaveText([
    '— shown after the count',
    '— not in count',
    '— needs count',
  ]);
  await count([
    { inventoryItemId: cup.id, quantity: 3027, storageQuarters: 400 },
  ]);
  await page.reload();
  await expect(row.locator('td')).toHaveText(['3,128', '3,127', '▾ Short 1']);

  // The next opening count starts from last night's 3,127.
  const closed = await post(page, `${api}/trading-day/close`, {
    clientGeneratedId: randomUUID(),
    actualCashCents: 100_000,
    closedByStaffMemberId: staff.id,
  });
  expect(JSON.stringify(closed)).not.toMatch(/\b312[78]\b/);
  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'Last closed day' }),
  ).toBeVisible();
  await expect(row.locator('td')).toHaveText(['Short 1']);
  // Straight into the database, because the shop can open only recent days.
  openPackagingDay({ businessDate: '2027-07-02', openedByStaffMemberId: staff.id });
  const next = (await (
    await page.request.get(`${api}/trading-day`)
  ).json()) as {
    currentOpenBusinessDayId: string;
  };
  expect(next.currentOpenBusinessDayId).not.toBe(currentOpenBusinessDayId);
  await expectNowhere(/\b312[78]\b/, next.currentOpenBusinessDayId);
});

test('"Next" and "Go back" open the reasons below the steps, and a double tap chooses none', async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 1180, height: 734 });
  await signInAsStaff(page);
  await countInTheMorningAndSell(page, apiOrigin(baseURL));
  // Items that other specs left would need a count too.
  const own = new Set(Object.values(catalog.items).map(({ id }) => id));
  await page.route('**/inventory/counts/closing-sheet', async (route) => {
    const response = await route.fetch();
    const sheet = (await response.json()) as { items: { id: string }[] };
    await route.fulfill({
      response,
      json: { ...sheet, items: sheet.items.filter(({ id }) => own.has(id)) },
    });
  });
  await page.goto('/pos/closing');
  // Everything is counted, so only the reasons are left.
  await expect(page.locator('.staff-quantity-input').first()).toBeVisible();
  for (const box of await page.locator('.staff-quantity-input').all()) {
    await box.fill('26');
  }
  await page.getByRole('button', { name: '2. Storage', exact: true }).click();
  for (const still of await page
    .getByRole('button', { name: /, the last count, for / })
    .all()) {
    await still.click();
  }
  for (const box of await page.locator('.staff-quantity-input').all()) {
    if ((await box.inputValue()) === '') await box.fill('0');
  }
  await page.locator('#close-submitted-by').selectOption(staff.id);
  const isBelowSteps = (selector: string) =>
    page.evaluate((target) => {
      const steps = document.querySelector('.staff-count-steps')!;
      const element = document.querySelector(target)!;
      const { top, bottom } = element.getBoundingClientRect();
      return (
        top >= steps.getBoundingClientRect().bottom &&
        bottom <= window.innerHeight
      );
    }, selector);
  const submit = page.getByRole('button', { name: 'Submit closing count' });

  const lists = page.locator('.cup-gap-reasons');
  const openList = page.locator('.staff-count-row:has(.cup-gap-reasons)');
  // In every row: a second tap could also choose a level.
  const chosen = page
    .locator('.staff-count-groups')
    .getByRole('radio', { checked: true });
  const afterQuickTaps = () => page.waitForTimeout(600);
  const left = page.locator('.staff-count-steps');
  await expect(lists).toHaveCount(0);

  // The second tap lands on what is under the finger once the window closed.
  await submit.click();
  await page
    .getByRole('button', { name: 'Go back and choose a reason' })
    .dblclick();
  await expect(lists).toHaveCount(1);
  await expect(page.locator(':focus')).toHaveAttribute('type', 'radio');
  await expect(chosen).toHaveCount(0);
  await expect
    .poll(() =>
      isBelowSteps('.staff-count-row:has(:focus) .staff-count-item-name'),
    )
    .toBe(true);
  const first = await openList.locator('.staff-count-item-name').innerText();
  const before = Number(/(\d+) reasons? left/.exec(await left.innerText())![1]);
  await afterQuickTaps();
  await openList.getByText('I do not know', { exact: true }).click();
  await expect(lists).toHaveCount(0);
  await expect(left).toContainText(`${before - 1} reason`);

  // At once, and twice: one gap further, not two, and no reason chosen.
  await page.getByRole('button', { name: 'Next', exact: true }).dblclick();
  await expect(lists).toHaveCount(1);
  await expect(chosen).toHaveCount(0);
  await expect(left).toContainText(`${before - 1} reason`);
  const second = await openList.locator('.staff-count-item-name').innerText();
  expect(second).not.toBe(first);
  await expect
    .poll(() =>
      isBelowSteps('.staff-count-row:has(:focus) .staff-count-item-name'),
    )
    .toBe(true);

  // "Other" needs words, so its list stays open.
  await afterQuickTaps();
  await openList.getByRole('button', { name: 'More…' }).click();
  await openList.getByText('Other', { exact: true }).click();
  await openList.getByRole('button', { name: /^Done/ }).click();
  await expect(lists).toHaveCount(0);
  // The rest has a reason, so only the words are missing.
  for (let rest = before - 2; rest > 0; rest -= 1) {
    await page.getByRole('button', { name: 'Next', exact: true }).click();
    await afterQuickTaps();
    await openList.getByText('I do not know', { exact: true }).click();
  }
  await submit.click();
  await page
    .getByRole('button', { name: 'Go back and write a few words' })
    .click();
  await expect(page.locator(':focus')).toHaveAttribute('id', /-words$/);
  await expect.poll(() => isBelowSteps(':focus')).toBe(true);
});
