import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  clearPreviousWorkspaceFixtures,
  closeWorkspaceDay,
  openWorkspaceDay,
  reopenWorkspaceDay,
  resetWorkspaceWorld,
  seedWorkspaceCatalog,
  seedWorkspaceOrders,
  seedWorkspaceStaff,
  seedWorkspaceStockItems,
  shopToday,
  type SeededWorkspaceCatalog,
  type SeededWorkspaceDay,
  type SeededWorkspaceStaff,
} from './fixtures/pos-workspace-space';
import { closePosMenu, openPosMenu } from './fixtures/pos-menu';

/**
 * The space the POS header row leaves for work.
 *
 * Story #349 measured this with a menu that could be hidden. The Menu button
 * replaced that menu, so the header row now has one height on every screen.
 * Everything here is arithmetic over measured boxes, to 2 CSS pixels.
 *
 * Serial: every test shares the seeded day, catalog, orders and stock items.
 * Nothing here mutates them.
 */

test.describe.configure({ mode: 'serial' });
test.beforeEach(({ page }) => page.emulateMedia({ reducedMotion: 'reduce' }));

const STAFF_USERNAME = process.env.E2E_STAFF_USERNAME ?? 'staff';
const STAFF_PASSWORD = process.env.E2E_STAFF_PASSWORD ?? 'replace-before-seeding';
const RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 10_000)}`;

/** The tolerance every geometry criterion on #349 is written to. */
const TOLERANCE_PX = 2;

const HEADER_HEIGHT = 64;

/** Desktop and tablet POS widths. Both are above the 767px breakpoint (AC3). */
const DESKTOP = { width: 1440, height: 900 };
const TABLET = { width: 1024, height: 768 };
/** Just above the narrow breakpoint, where the fitted layout still applies. */
const NARROW_DESKTOP = { width: 800, height: 900 };
/** Below it, where Take Order is stacked and document-scrolling (AC8). */
const PHONE = { width: 390, height: 844 };

interface ScreenUnderTest {
  name: string;
  path: string;
  /** The element that proves the route rendered, not just that the shell did. */
  ready: (page: Page) => Locator;
}

const TAKE_ORDER: ScreenUnderTest = {
  name: 'Take Order',
  path: '/pos/order',
  ready: (page) => page.getByRole('heading', { name: 'Take order', level: 1, exact: true }),
};

const FLOW_SCREENS: ScreenUnderTest[] = [
  {
    name: 'Order History',
    path: '/pos/orders',
    ready: (page) => page.locator('.staff-order-ledger > li').first(),
  },
  {
    name: 'Stock Counts',
    path: '/pos/opening',
    ready: (page) => page.locator('.staff-count-groups'),
  },
  {
    name: 'Cash & Expenses',
    path: '/pos/cash',
    ready: (page) => page.getByRole('radiogroup', { name: 'What happened?' }),
  },
  {
    name: 'Trading Day',
    path: '/pos/close',
    ready: (page) => page.getByRole('button', { name: 'Close day' }),
  },
];

let staffMember: SeededWorkspaceStaff;
let day: SeededWorkspaceDay;
let catalog: SeededWorkspaceCatalog;

test.beforeAll(() => {
  resetWorkspaceWorld();
  clearPreviousWorkspaceFixtures();
  staffMember = seedWorkspaceStaff(`QA 349 Opener ${RUN}`);
  day = openWorkspaceDay({
    businessDate: shopToday(),
    openedByStaffMemberId: staffMember.id,
  });
  catalog = seedWorkspaceCatalog(RUN);
  seedWorkspaceStockItems(RUN);
  seedWorkspaceOrders({
    tradingDayId: day.id,
    variantIds: catalog.variantIds,
    cashierName: staffMember.displayName,
  });
});

test.afterAll(() => {
  // Leave the shared catalog no larger than this suite found it.
  clearPreviousWorkspaceFixtures();
});

// ---------------------------------------------------------------------------
// Page objects
// ---------------------------------------------------------------------------

function operationalArea(page: Page): Locator {
  return page.locator('main#staff-main');
}

/**
 * Take Order's primary order action — "Charge ₱x", which is present for an
 * empty draft as well as a filled one, unlike the "Park" label beside it.
 */
function orderAction(page: Page): Locator {
  return page.locator('.current-order-actions button.is-primary');
}

async function signInAsStaff(page: Page): Promise<void> {
  await page.goto('/staff/sign-in');
  await page.getByRole('button', { name: 'Use Username and Password' }).click();
  const username = page.locator('#staff-username');
  await expect(username).toBeVisible();
  // The form autofocuses on a requestAnimationFrame; clicking pins focus so the
  // password fill cannot be re-routed into the username box.
  await username.click();
  await username.fill(STAFF_USERNAME);
  await page.locator('#staff-password').fill(STAFF_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/pos(\/order)?$/);
}

async function gotoScreen(page: Page, screen: ScreenUnderTest): Promise<void> {
  await page.goto(screen.path);
  await expect(screen.ready(page)).toBeVisible();
  // Measure the header with its final text: the date of the business day.
  await expect(page.locator('.staff-workspace-day-context')).not.toContainText(
    'Checking business day',
  );
  await settle(page);
}

// ---------------------------------------------------------------------------
// Measurement
// ---------------------------------------------------------------------------

interface Geometry {
  headerHeight: number;
  headerBottom: number;
  mainTop: number;
  mainBottom: number;
  mainHeight: number;
  viewportHeight: number;
  documentScrollHeight: number;
  documentClientHeight: number;
  documentScrollWidth: number;
  documentClientWidth: number;
}

/**
 * Wait until the shell has stopped moving.
 *
 * Reduced motion is emulated for every test, but a layout change still lands
 * over a frame or two. Measuring before it settles would read as random
 * sub-pixel drift against a 2px tolerance, so the header rect must repeat
 * across consecutive animation frames before anything is measured.
 */
async function settle(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const header = document.querySelector('header.staff-workspace-header');
    if (!header) return;
    const frame = () =>
      new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    let previous = -1;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      await frame();
      const height = header.getBoundingClientRect().height;
      if (Math.abs(height - previous) < 0.01) return;
      previous = height;
    }
  });
}

/**
 * Measure from the top of the document.
 *
 * The header is `position: sticky`, so every "the content sits under the
 * header" and "the content moved up by the header delta" claim is only
 * meaningful at scroll offset 0. Tests that scroll do so after measuring.
 */
async function measure(page: Page): Promise<Geometry> {
  await page.evaluate(() => window.scrollTo(0, 0));
  await settle(page);
  return page.evaluate(() => {
    const header = document.querySelector('header.staff-workspace-header')!;
    const main = document.querySelector('main#staff-main')!;
    const headerRect = header.getBoundingClientRect();
    const mainRect = main.getBoundingClientRect();
    return {
      headerHeight: headerRect.height,
      headerBottom: headerRect.bottom,
      mainTop: mainRect.top,
      mainBottom: mainRect.bottom,
      mainHeight: mainRect.height,
      viewportHeight: window.innerHeight,
      documentScrollHeight: document.documentElement.scrollHeight,
      documentClientHeight: document.documentElement.clientHeight,
      documentScrollWidth: document.documentElement.scrollWidth,
      documentClientWidth: document.documentElement.clientWidth,
    };
  });
}

function expectClose(
  actual: number,
  expected: number,
  what: string,
): void {
  expect(
    Math.abs(actual - expected),
    `${what}: expected ${expected.toFixed(2)}px, measured ${actual.toFixed(2)}px`,
  ).toBeLessThanOrEqual(TOLERANCE_PX);
}

/** The header row is 64px and the screen starts right under it. */
async function measureUnderHeader(page: Page, what: string): Promise<Geometry> {
  const geometry = await measure(page);
  expectClose(geometry.headerHeight, HEADER_HEIGHT, `${what}: header height`);
  expectClose(geometry.mainTop, geometry.headerBottom, `${what}: content top`);
  return geometry;
}

/**
 * Is this element the thing a finger would hit at its own centre?
 *
 * The sticky header overlaps rather than clips, so "the control is in the DOM
 * and has a box" is not the criterion — AC6 is that the top bar does not cover
 * it. `elementFromPoint` is the only honest answer to that.
 */
async function expectHittable(control: Locator, what: string): Promise<void> {
  await expect(control, `${what} should be visible`).toBeVisible();
  const covered = await control.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return 'has no box';
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    if (y < 0 || y > window.innerHeight || x < 0 || x > window.innerWidth) {
      return 'centre is outside the viewport';
    }
    const hit = document.elementFromPoint(x, y);
    if (hit === null) return 'nothing is painted at its centre';
    if (hit === element || element.contains(hit) || hit.contains(element)) {
      return null;
    }
    const header = document.querySelector('header.staff-workspace-header');
    const blocker = header?.contains(hit)
      ? 'the workspace header'
      : `<${hit.tagName.toLowerCase()} class="${hit.className}">`;
    return `covered by ${blocker}`;
  });
  expect(covered, `${what} should be reachable, but it is ${covered}`).toBeNull();
}

// ---------------------------------------------------------------------------
// Take Order fills the screen above 760px
// ---------------------------------------------------------------------------

for (const viewport of [DESKTOP, TABLET, NARROW_DESKTOP]) {
  test.describe(`Take Order at ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport });

    test('reaches the viewport bottom under a 64px header', async ({ page }) => {
      await signInAsStaff(page);
      await gotoScreen(page, TAKE_ORDER);

      const geometry = await measureUnderHeader(page, 'Take Order');
      expectClose(
        geometry.mainBottom,
        geometry.viewportHeight,
        'the operational area should reach the viewport bottom',
      );
      expect(
        Math.round(geometry.documentScrollHeight),
        'the fitted workspace should not introduce document scrolling',
      ).toBeLessThanOrEqual(
        Math.round(geometry.documentClientHeight) + TOLERANCE_PX,
      );
    });
  });
}

test.describe('Every screen at 1440x900', () => {
  test.use({ viewport: DESKTOP });

  for (const screen of [TAKE_ORDER, ...FLOW_SCREENS]) {
    test(`${screen.name} starts under the header, and the menu moves nothing`, async ({
      page,
    }) => {
      await signInAsStaff(page);
      await gotoScreen(page, screen);
      const before = await measureUnderHeader(page, screen.name);

      await openPosMenu(page);
      expect(await measure(page), `${screen.name} with the menu open`).toEqual(
        before,
      );
      await closePosMenu(page);
      expect(await measure(page), `${screen.name} after the menu`).toEqual(before);
    });
  }
});

test.describe('Named controls stay reachable', () => {
  test.use({ viewport: TABLET });

  test('Take Order item selection, current order and order action', async ({
    page,
  }) => {
    await signInAsStaff(page);
    await gotoScreen(page, TAKE_ORDER);

    const search = page.getByRole('searchbox', { name: 'Search products' });
    await search.fill(catalog.firstProductName);
    const card = page
      .getByRole('article')
      .filter({ has: page.getByRole('heading', { name: catalog.firstProductName }) });
    await expect(card).toBeVisible();

    await expectHittable(search, 'the product search');
    await expectHittable(
      card.getByRole('button', { name: /^Regular\b/ }),
      'an item size button',
    );
    await expectHittable(page.getByRole('complementary'), 'the current order');
    await expectHittable(orderAction(page), 'the order action');

    await card.getByRole('button', { name: /^Regular\b/ }).click();
    await expect(
      page.getByRole('complementary').getByText('Order is empty'),
    ).toBeHidden();
    await expectHittable(
      page.getByRole('complementary').getByRole('article').first(),
      'the order line',
    );
  });

  test('Order History filters and the final displayed order', async ({ page }) => {
    await signInAsStaff(page);
    await gotoScreen(page, FLOW_SCREENS[0]);

    const filters = page.locator('.staff-order-filters');
    await expectHittable(
      filters.getByRole('combobox', { name: 'Status' }),
      'the Status filter',
    );
    await expectHittable(
      filters.getByRole('searchbox', { name: 'Customer name' }),
      'the customer search',
    );

    const lastOrder = page.locator('.staff-order-ledger > li').last();
    await lastOrder.scrollIntoViewIfNeeded();
    await settle(page);
    await expectHittable(lastOrder, 'the final order');
    const fullyVisible = await lastOrder.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const header = document
        .querySelector('header.staff-workspace-header')!
        .getBoundingClientRect();
      return rect.top >= header.bottom - 1 && rect.bottom <= window.innerHeight + 1;
    });
    expect(fullyVisible, 'the final order should sit clear of the header').toBe(true);
  });

  test('Stock Counts entry and completion action', async ({ page }) => {
    await signInAsStaff(page);
    await gotoScreen(page, FLOW_SCREENS[1]);

    await expectHittable(
      page.locator('input.staff-quantity-input').first(),
      'the first count entry',
    );
    const lastEntry = page.locator('input.staff-quantity-input').last();
    await lastEntry.scrollIntoViewIfNeeded();
    await settle(page);
    await expectHittable(lastEntry, 'the last count entry');
    await lastEntry.fill('7');
    await expect(lastEntry).toHaveValue('7');

    const submit = page.getByRole('button', { name: /^Submit opening count$/ });
    await submit.scrollIntoViewIfNeeded();
    await settle(page);
    await expectHittable(submit, 'the completion action');
    await expect(submit).toBeEnabled();
  });

  test('Cash & Expenses entry and submission action', async ({ page }) => {
    await signInAsStaff(page);
    await gotoScreen(page, FLOW_SCREENS[2]);

    // The entry fields show only after staff say what happened.
    await page
      .getByRole('radiogroup', { name: 'What happened?' })
      .locator('label')
      .filter({ hasText: 'Add cash to drawer' })
      .click();
    const amount = page.locator('#cash-amount');
    await amount.scrollIntoViewIfNeeded();
    await settle(page);
    await expectHittable(amount, 'the amount field');
    await amount.fill('12.50');
    await expect(amount).toHaveValue('12.50');

    const record = page.getByRole('button', { name: 'Record entry' });
    await record.scrollIntoViewIfNeeded();
    await settle(page);
    await expectHittable(record, 'the submission action');
  });

  test('the Trading Day close action', async ({ page }) => {
    await signInAsStaff(page);
    await gotoScreen(page, FLOW_SCREENS[3]);

    const close = page.getByRole('button', { name: 'Close day' });
    await close.scrollIntoViewIfNeeded();
    await settle(page);
    await expectHittable(close, 'the close-day action');
  });

  test('the last product, by scrolling inside Take Order', async ({ page }) => {
    await signInAsStaff(page);
    await gotoScreen(page, TAKE_ORDER);

    const lastCard = page
      .getByRole('article')
      .filter({ has: page.getByRole('heading', { name: catalog.lastProductName }) });
    await lastCard.scrollIntoViewIfNeeded();
    await settle(page);
    await expectHittable(
      lastCard.getByRole('button', { name: /^Regular\b/ }),
      'the last product',
    );
    const geometry = await measure(page);
    expect(
      Math.round(geometry.documentScrollHeight),
      'the fitted page should scroll internally, not as a document',
    ).toBeLessThanOrEqual(
      Math.round(geometry.documentClientHeight) + TOLERANCE_PX,
    );
  });
});

test.describe('Take Order at 390x844', () => {
  test.use({ viewport: PHONE });

  test('stays stacked and keeps every action reachable', async ({ page }) => {
    await signInAsStaff(page);
    await gotoScreen(page, TAKE_ORDER);
    await expect(
      page.getByRole('heading', { name: catalog.lastProductName }),
    ).toBeAttached();

    const geometry = await measureUnderHeader(page, 'Take Order on a phone');
    expect(
      Math.round(geometry.documentScrollHeight),
      'the narrow layout should still scroll as a document',
    ).toBeGreaterThan(Math.round(geometry.documentClientHeight));
    expect(
      await operationalArea(page).evaluate(
        (element) => getComputedStyle(element).display,
      ),
    ).toBe('block');
    expect(
      Math.round(geometry.documentScrollWidth),
      'the narrow layout should not clip horizontally',
    ).toBeLessThanOrEqual(Math.round(geometry.documentClientWidth));

    const action = orderAction(page);
    await action.scrollIntoViewIfNeeded();
    await settle(page);
    await expectHittable(action, 'the order action on the narrow layout');
  });
});

test.describe('Take Order state screens at 1440x900', () => {
  test.use({ viewport: DESKTOP });

  /** Every state screen is `.take-order-state`, and must be fitted like the page. */
  async function expectFittedStateScreen(
    page: Page,
    heading: string,
  ): Promise<void> {
    await expect(page.getByRole('heading', { name: heading })).toBeVisible();
    await expect(operationalArea(page)).toHaveClass(/take-order-state/);
    const geometry = await measureUnderHeader(page, heading);
    expectClose(
      geometry.mainBottom,
      geometry.viewportHeight,
      `"${heading}" should reach the viewport bottom`,
    );
  }

  test('the loading state is fitted while it is on screen', async ({ page }) => {
    await signInAsStaff(page);

    // Hold the business-day response open so the transient state can be
    // measured rather than waited out.
    await page.route('**/trading-day/current', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 15_000));
      await route.continue();
    });
    await page.goto('/pos/order');

    await expectFittedStateScreen(page, 'Loading Take Order');
    await page.unroute('**/trading-day/current');
  });

  test('the no-business-day state is fitted', async ({ page }) => {
    await signInAsStaff(page);
    closeWorkspaceDay(day.id);
    try {
      await page.goto('/pos/order');
      await expectFittedStateScreen(page, 'No business day is open');
    } finally {
      // Every later test runs against this day; put it back.
      reopenWorkspaceDay(day.id);
    }
  });

  test('the load-failure state is fitted', async ({ page }) => {
    await signInAsStaff(page);
    await page.route('**/catalog/products*', (route) => route.abort());
    await page.goto('/pos/order');
    await expectFittedStateScreen(page, 'Take Order could not be loaded');
  });

  test('the business-day failure state is fitted', async ({ page }) => {
    await signInAsStaff(page);
    await page.route('**/trading-day/current', (route) => route.abort());
    await page.goto('/pos/order');
    await expectFittedStateScreen(page, 'Business day could not be checked');
  });
});
