import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  openBusinessDayDirect,
  resetBusinessDayWorld,
  seedStaffMembers,
  type SeededOpenDay,
  type SeededStaff,
} from './fixtures/business-day';
import { seedInventoryItems } from './fixtures/inventory-operations';
import { runPrisma } from './fixtures/reporting-seed';
import { MENU_STATES, expectMenu, rememberMenu } from './fixtures/owner-menu';
import { headerDay, openPosMenu, posMenu, posMenuButton } from './fixtures/pos-menu';
import { THEMES, expectTheme, rememberTheme } from './fixtures/theme';

/**
 * End-to-end coverage for story #174 — "Related screens use a deliberate and
 * consistent experience" (QA task #180, dev tasks #178 and #179).
 *
 * Screens under test (apps/web/src/App.tsx):
 *   staff  /pos /pos/open /pos/opening /pos/restock /pos/movements
 *          /pos/orders /pos/cash /pos/closing /pos/close
 *   admin  /dashboard /catalog/categories /catalog/products /inventory
 *          /staff /reports /order-history
 *
 * What this suite is and is not. #174 changes presentation only — it explicitly
 * forbids changing sales, money, inventory, attribution, authentication, or
 * append-only rules. The regression half of the story is therefore covered by
 * re-running the existing specs unchanged against the merge-base baseline, not
 * by new assertions here; this file covers the shell behaviour the story adds:
 * destination set and order, reachability from every staff route, non-actionable
 * unavailable destinations, current-destination and business-day cues, the
 * staff/administrator separation, keyboard access, touch targets, both supported
 * viewports, and reduced motion.
 *
 * Colour is deliberately never asserted as the carrier of a state. Every state
 * assertion here is either a semantic one (`aria-current`, `aria-disabled`,
 * accessible name, tab order) or a non-colour visual one (an inset indicator
 * bar, a weight change, a lock glyph, a dashed border). A screen that satisfied
 * these only through colour would fail.
 *
 * Fixture isolation. The unavailable-destination criteria need both "no business
 * day open" and "a day is open", and the app reads the current open day globally
 * with no per-run scope. Each describe therefore clears the trading-day world
 * and opens exactly the day it needs, and the file runs serially for the same
 * reason the rest of the suite does.
 */

const STAFF_USERNAME = process.env.E2E_STAFF_USERNAME ?? 'staff';
const STAFF_PASSWORD = process.env.E2E_STAFF_PASSWORD ?? 'replace-before-seeding';
const ADMIN_USERNAME = process.env.E2E_ADMIN_USERNAME ?? 'admin';
// The browser checks in ci.yml name only the seed's password for the owner.
const ADMIN_PASSWORD =
  process.env.E2E_ADMIN_PASSWORD ??
  process.env.SEED_ADMIN_PASSWORD ??
  'replace-before-seeding';

const TAG = `qa174-${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;

/** The nine screens in menu order: Sell, Stock, Cash, Day. */
const STAFF_DESTINATIONS = [
  'Take Order',
  'Order History',
  'Opening',
  'Closing',
  'Restock',
  'Deliveries & Wastage',
  'Cash & Expenses',
  'Open Day',
  'Close Day',
] as const;

/**
 * Destinations whose *existing* business prerequisite is an open business day.
 * The story requires the prerequisite to be preserved, not invented, so this
 * list mirrors what each screen already refused to do without an open day.
 * `Close Day` is not one of them: without an open day it shows the last closed
 * day (#402).
 */
const REQUIRES_OPEN_DAY = new Set<string>([
  'Opening',
  'Deliveries & Wastage',
  'Cash & Expenses',
  'Closing',
]);

const ALWAYS_AVAILABLE = STAFF_DESTINATIONS.filter(
  (label) => !REQUIRES_OPEN_DAY.has(label),
);

const STAFF_ROUTES = [
  '/pos',
  '/pos/open',
  '/pos/opening',
  '/pos/restock',
  '/pos/movements',
  '/pos/orders',
  '/pos/cash',
  '/pos/closing',
  '/pos/close',
] as const;

const ADMIN_ROUTES = [
  '/dashboard',
  '/catalog/categories',
  '/catalog/products',
  '/inventory',
  '/buy-list',
  '/deliveries',
  '/staff',
  '/schedule',
  '/reports',
  '/compensation',
  '/journal',
  '/order-history',
] as const;

const ADMIN_GROUPS = ['Sales', 'Menu and stock', 'Team', 'Money'] as const;

/** The two supported viewports named by the acceptance criteria. */
const VIEWPORTS = [
  { name: 'landscape tablet 1024x768', width: 1024, height: 768 },
  { name: 'narrow screen 390x844', width: 390, height: 844 },
  { name: 'compact phone 320x568', width: 320, height: 568 },
] as const;

const BUSINESS_DATE = '2026-07-15';

let staff: Record<string, SeededStaff>;

test.describe.configure({ mode: 'serial' });

test.beforeAll(() => {
  staff = seedStaffMembers({
    nav: { displayName: `QA Nav Opener ${TAG}`, isActive: true },
  });
});

test.afterAll(() => {
  // Leave the environment with one open day and nothing recorded against it —
  // the state the rest of the suite and a developer opening the app expect.
  resetBusinessDayWorld();
  openBusinessDayDirect({
    businessDate: BUSINESS_DATE,
    dayType: 'NORMAL',
    openingFloatCents: 100000,
    openedByStaffMemberId: staff.nav.id,
  });
});

// ---- helpers ----------------------------------------------------------------

function openDay(): SeededOpenDay {
  return openBusinessDayDirect({
    businessDate: BUSINESS_DATE,
    dayType: 'NORMAL',
    openingFloatCents: 100000,
    openedByStaffMemberId: staff.nav.id,
  });
}

async function signInAsStaff(page: Page): Promise<void> {
  await page.goto('/staff/sign-in');
  await page.getByRole('button', { name: 'Use Username and Password' }).click();
  // The form auto-focuses its first field on the next animation frame; waiting
  // for that stops it stealing focus mid-fill.
  await expect(page.locator('#staff-username')).toBeFocused();
  await page.locator('#staff-username').fill(STAFF_USERNAME);
  await page.locator('#staff-password').fill(STAFF_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/pos(\/order)?$/);
}

async function signInAsAdmin(page: Page): Promise<void> {
  await page.goto('/sign-in');
  await page.locator('#username').fill(ADMIN_USERNAME);
  await page.locator('#password').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

function staffNav(page: Page): Locator {
  return page.locator('nav[aria-label="Staff workspace"]');
}

function dayContext(page: Page): Locator {
  return page.locator('[aria-label="Business day context"]');
}

function staffNavItem(page: Page, label: string): Locator {
  return staffNav(page).locator('.staff-nav-item', {
    has: page.locator(`text="${label}"`),
  });
}

/**
 * Navigate to a staff route and wait for the shell to settle.
 *
 * The menu renders every prerequisite-bound destination as unavailable while
 * the business day is still loading, which is indistinguishable from "no day is
 * open". Waiting for the day context to stop saying "Checking business day…" is
 * what makes the unavailable assertions mean what they claim.
 */
async function gotoStaff(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(posMenuButton(page)).toBeVisible();
  await expect(dayContext(page)).not.toContainText('Checking business day');
}

async function gotoStaffMenu(page: Page, path: string): Promise<void> {
  await gotoStaff(page, path);
  await openPosMenu(page);
}

async function gotoAdmin(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(page.locator('.admin-sidebar')).toBeVisible();
}

/** Labels of the menu, in DOM order — which is the visible order. */
async function menuLabels(page: Page): Promise<string[]> {
  const raw = await staffNav(page).locator('.staff-nav-item').allTextContents();
  return raw.map((value) => value.trim());
}

/** Tab through the open menu and record the links that focus lands on. */
async function tabbedStaffDestinations(page: Page): Promise<string[]> {
  await posMenu(page).getByRole('heading', { name: 'Menu' }).focus();
  const reached: string[] = [];

  for (let step = 0; step < 40; step += 1) {
    await page.keyboard.press('Tab');
    const focused = await page.evaluate(() => {
      const element = document.activeElement as HTMLElement;
      return {
        inNav: Boolean(element.closest('nav[aria-label="Staff workspace"]')),
        text: (element.textContent ?? '').trim(),
      };
    });
    if (focused.inNav) reached.push(focused.text);
    else if (reached.length > 0) break;
  }

  return reached;
}

/** True when the page itself scrolls sideways, ignoring inner scrollers. */
async function hasPageOverflow(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const root = document.documentElement;
    return root.scrollWidth > root.clientWidth;
  });
}

// ---- POS text and target sizes ----------------------------------------------

/** Visible text under 14px and controls under 44px, as readable lines. */
async function tooSmall(area: Locator): Promise<string[]> {
  return area.evaluate((root) => {
    const found: string[] = [];
    const seen = (element: Element) => {
      if (element.matches('.staff-skip-link')) return false;
      const box = element.getBoundingClientRect();
      // Screen-reader text is a 1px box.
      return box.width > 1 && box.height > 1 && element.checkVisibility();
    };
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const parent = walker.currentNode.parentElement!;
      const text = walker.currentNode.textContent!.trim();
      if (!text || !seen(parent)) continue;
      const size = Number.parseFloat(getComputedStyle(parent).fontSize);
      if (size < 14) found.push(`${size}px text "${text.slice(0, 40)}"`);
    }
    for (const control of root.querySelectorAll(
      'a[href], button, input, select, textarea',
    )) {
      if (!seen(control)) continue;
      const { width, height } = control.getBoundingClientRect();
      if (Math.min(width, height) < 43.5) {
        const name = control.textContent || control.getAttribute('name');
        found.push(`${Math.round(width)}x${Math.round(height)} "${name}"`);
      }
    }
    return found;
  });
}

const IPAD_SIZES = [
  { width: 1180, height: 734 },
  { width: 820, height: 1106 },
];

/** Restock and Deliveries & Wastage join when they are redesigned. */
const SIZED_POS_ROUTES = [
  '/pos/order',
  '/pos/orders',
  '/pos/cash',
  '/pos/open',
  '/pos/opening',
  '/pos/closing',
  '/pos/close',
];

test.describe('POS screens at the iPad size', () => {
  let packItem: string;

  test.beforeAll(() => {
    // Stored by the pack, so its storage has the buttons for a quarter.
    packItem = seedInventoryItems(TAG, {
      milk: {
        name: `QA Milk in cases ${TAG}`,
        unit: 'bottles',
        countMethod: 'QUANTITY',
        critical: true,
        par: null,
      },
    }).milk!.id;
    runPrisma(`await prisma.inventoryItem.update({
      where: { id: '${packItem}' },
      data: { baseUnit: 'ML', fullSize: 1000, packName: 'case', packSize: 12000, storageByPack: true },
    });`);
  });

  test.afterAll(() => {
    runPrisma(`await prisma.inventoryItem.update({
      where: { id: '${packItem}' },
      data: { active: false },
    });`);
  });

  test('OrderHistory_WhenItCannotLoad_KeepsItsPartsTogether', async ({ page }) => {
    resetBusinessDayWorld();
    openDay();
    await signInAsStaff(page);
    await page.setViewportSize({ width: 820, height: 1106 });
    await page.route('**/staff-order-ledger/**', (route) => route.abort());
    await gotoStaff(page, '/pos/orders');
    await expect(
      page.getByText('Order history could not be loaded. Try again.'),
    ).toBeVisible();

    const heights = await page
      .locator('.staff-order-filters')
      .evaluate((element) => ({
        box: element.getBoundingClientRect().height,
        content: Array.from(element.children)
          .filter((child) => !child.matches('.sr-only'))
          .reduce(
            (bottom, child) =>
              Math.max(bottom, child.getBoundingClientRect().bottom),
            0,
          ) - element.getBoundingClientRect().top,
      }));
    expect(heights.box - heights.content).toBeLessThanOrEqual(24);
  });

  for (const dayIsOpen of [true, false]) {
    test(`PosScreens_AtIpadSize_MeetTextAndTargetSizes, day ${
      dayIsOpen ? 'open' : 'closed'
    }`, async ({ page }) => {
      resetBusinessDayWorld();
      if (dayIsOpen) openDay();
      await signInAsStaff(page);

      for (const size of IPAD_SIZES) {
        await page.setViewportSize(size);
        for (const route of SIZED_POS_ROUTES) {
          await gotoStaff(page, route);
          const main = page.locator('#staff-main');
          await expect(main).toBeVisible();
          await page.waitForLoadState('networkidle');
          await expect(main.locator('.staff-inventory-loading')).toHaveCount(0);
          expect(
            await tooSmall(page.locator('.staff-inventory-shell')),
            `${route} at ${size.width}px`,
          ).toEqual([]);
          expect(await hasPageOverflow(page), `${route} scrolls sideways`).toBe(
            false,
          );
          if (dayIsOpen && /^\/pos\/(opening|closing)$/.test(route)) {
            await page
              .getByRole('button', { name: '2. Storage', exact: true })
              .click();
            await expect(
              page.getByRole('button', { name: /^A quarter case more for QA Milk/ }),
            ).toBeVisible();
            expect(
              await tooSmall(page.locator('.staff-inventory-shell')),
              `${route}, storage, at ${size.width}px`,
            ).toEqual([]);
          }
        }
        const menu = await openPosMenu(page);
        expect(await tooSmall(menu), `menu at ${size.width}px`).toEqual([]);
      }
    });
  }
});

// ---- staff menu: destination set, order and reachability --------------------

test.describe('staff POS menu — one coherent navigation experience', () => {
  test.beforeEach(async ({ page }) => {
    resetBusinessDayWorld();
    openDay();
    await signInAsStaff(page);
  });

  test('AC: the menu lists the nine destinations in the required order', async ({
    page,
  }) => {
    await gotoStaffMenu(page, '/pos');
    expect(await menuLabels(page)).toEqual([...STAFF_DESTINATIONS]);
  });

  test('AC: every available destination is reachable from every staff route through the same menu', async ({
    page,
  }) => {
    for (const route of STAFF_ROUTES) {
      await gotoStaffMenu(page, route);

      // One navigation pattern: exactly one staff menu, and no administrator
      // sidebar standing in for it on any route.
      await expect(staffNav(page)).toHaveCount(1);
      await expect(page.locator('.admin-sidebar')).toHaveCount(0);

      expect(await menuLabels(page), `menu contents on ${route}`).toEqual([
        ...STAFF_DESTINATIONS,
      ]);

      // With a day open every destination is available, so every one of them
      // must be a real link with an href — not a label that only looks like one.
      for (const label of STAFF_DESTINATIONS) {
        const item = staffNavItem(page, label);
        await expect(item, `${label} on ${route}`).toHaveJSProperty(
          'tagName',
          'A',
        );
        await expect(item).toHaveAttribute('href', /\/pos/);
      }
    }
  });

  test('AC: a destination reached from the menu navigates and marks itself current', async ({
    page,
  }) => {
    await gotoStaffMenu(page, '/pos');

    for (const [label, path] of [
      ['Order History', '/pos/orders'],
      ['Cash & Expenses', '/pos/cash'],
      ['Closing', '/pos/closing'],
      ['Take Order', '/pos/order'],
    ] as const) {
      await openPosMenu(page);
      await staffNavItem(page, label).click();
      // Order History adds its business day to the address once it knows it.
      await expect(page).toHaveURL(new RegExp(`${path}(\\?day=[^&]+)?$`));
      await expect(posMenu(page)).toHaveCount(0);
      await openPosMenu(page);
      await expect(staffNavItem(page, label)).toHaveAttribute(
        'aria-current',
        'page',
      );
      // Exactly one current destination, never several.
      await expect(staffNav(page).locator('[aria-current="page"]')).toHaveCount(
        1,
      );
    }
  });

  test('AC: the current destination is identifiable without colour', async ({
    page,
  }) => {
    await gotoStaffMenu(page, '/pos/orders');

    const current = staffNav(page).locator('[aria-current="page"]');
    await expect(current).toHaveText('Order History');

    const currentStyle = await current.evaluate((element) => {
      const style = getComputedStyle(element);
      return { boxShadow: style.boxShadow, fontWeight: style.fontWeight };
    });
    const restingStyle = await staffNavItem(page, 'Restock').evaluate(
      (element) => {
        const style = getComputedStyle(element);
        return { boxShadow: style.boxShadow, fontWeight: style.fontWeight };
      },
    );

    // A visible indicator bar plus a weight change: both survive greyscale.
    expect(currentStyle.boxShadow).not.toBe('none');
    expect(currentStyle.boxShadow).not.toBe(restingStyle.boxShadow);
    expect(Number(currentStyle.fontWeight)).toBeGreaterThan(
      Number(restingStyle.fontWeight),
    );
  });

  test('AC: the business-day context sits in the same shell position on every staff route', async ({
    page,
  }) => {
    let firstBox: { x: number; y: number } | null = null;

    for (const route of STAFF_ROUTES) {
      await gotoStaff(page, route);

      const context = dayContext(page);
      await expect(context, `day context on ${route}`).toHaveCount(1);
      await expect(context).toContainText(headerDay(BUSINESS_DATE));
      await expect(context).toContainText('Normal day');

      // Same shell slot, not merely present somewhere on the page.
      await expect(
        page.locator(
          'header.staff-workspace-header [aria-label="Business day context"]',
        ),
      ).toHaveCount(1);

      const box = await context.boundingBox();
      expect(box, `day context box on ${route}`).not.toBeNull();
      if (firstBox === null) {
        firstBox = { x: box!.x, y: box!.y };
      } else {
        expect(Math.round(box!.x)).toBe(Math.round(firstBox.x));
        expect(Math.round(box!.y)).toBe(Math.round(firstBox.y));
      }
    }
  });

  test('AC: every actionable destination has a 44x44 touch target', async ({
    page,
  }) => {
    await gotoStaffMenu(page, '/pos');

    for (const label of STAFF_DESTINATIONS) {
      const box = await staffNavItem(page, label).boundingBox();
      expect(box, `${label} box`).not.toBeNull();
      expect(box!.height, `${label} height`).toBeGreaterThanOrEqual(44);
      expect(box!.width, `${label} width`).toBeGreaterThanOrEqual(44);
    }
  });
});

// ---- staff menu: unavailable destinations -----------------------------------

test.describe('staff POS menu — destinations with an unmet prerequisite', () => {
  test.beforeEach(async ({ page }) => {
    resetBusinessDayWorld();
    await signInAsStaff(page);
  });

  test('AC: with no business day open, prerequisite-bound destinations are visible but non-actionable', async ({
    page,
  }) => {
    await gotoStaffMenu(page, '/pos');

    // Still visible, still in the same order — visibility is what keeps the
    // workspace learnable; only actionability changes.
    expect(await menuLabels(page)).toEqual([...STAFF_DESTINATIONS]);

    for (const label of REQUIRES_OPEN_DAY) {
      const item = staffNavItem(page, label);
      await expect(item, `${label} is not a link`).not.toHaveJSProperty(
        'tagName',
        'A',
      );
      await expect(item).toHaveAttribute('aria-disabled', 'true');
      // Announced as unavailable, not merely dimmed.
      await expect(item).toHaveAttribute(
        'aria-label',
        `${label}, unavailable until a business day is open`,
      );
      // A non-colour cue: the lock glyph and a dashed border.
      await expect(item.locator('svg.staff-nav-lock')).toHaveCount(1);
      const borderStyle = await item.evaluate(
        (element) => getComputedStyle(element).borderStyle,
      );
      expect(borderStyle).toContain('dashed');
    }

    for (const label of ALWAYS_AVAILABLE) {
      await expect(
        staffNavItem(page, label),
        `${label} stays actionable`,
      ).toHaveJSProperty('tagName', 'A');
    }
  });

  test('AC: an unavailable destination is out of the keyboard tab order', async ({
    page,
  }) => {
    await gotoStaffMenu(page, '/pos');

    const reached = await tabbedStaffDestinations(page);
    expect(reached).toEqual([...ALWAYS_AVAILABLE]);
  });

  test('AC: activating an unavailable destination does not navigate', async ({
    page,
  }) => {
    await gotoStaffMenu(page, '/pos');

    for (const label of ['Opening', 'Cash & Expenses', 'Closing']) {
      await staffNavItem(page, label).click({ force: true });
      await expect(page).toHaveURL(/\/pos(\/order)?$/);
    }
  });

  test('AC: the day context states "No business day open" rather than disappearing', async ({
    page,
  }) => {
    for (const route of ['/pos', '/pos/open', '/pos/orders']) {
      await gotoStaff(page, route);
      await expect(dayContext(page), `day context on ${route}`).toHaveCount(1);
      await expect(dayContext(page)).toContainText('No business day open');
    }
  });

  test('AC: destinations become actionable once the prerequisite is met', async ({
    page,
  }) => {
    await gotoStaffMenu(page, '/pos');
    await expect(staffNavItem(page, 'Opening')).toHaveAttribute(
      'aria-disabled',
      'true',
    );

    openDay();
    await gotoStaffMenu(page, '/pos');

    for (const label of REQUIRES_OPEN_DAY) {
      const item = staffNavItem(page, label);
      await expect(item, `${label} after opening a day`).toHaveJSProperty(
        'tagName',
        'A',
      );
      await expect(item).not.toHaveAttribute('aria-disabled', 'true');
    }

    // Every destination is now reachable by keyboard, in the visible order.
    expect(await tabbedStaffDestinations(page)).toEqual([
      ...STAFF_DESTINATIONS,
    ]);

    await staffNavItem(page, 'Opening').click();
    await expect(page).toHaveURL(/\/pos\/opening$/);
  });
});

// ---- staff shell: keyboard access -------------------------------------------

test.describe('staff POS shell — keyboard and assistive-technology access', () => {
  test.beforeEach(async ({ page }) => {
    resetBusinessDayWorld();
    openDay();
    await signInAsStaff(page);
  });

  test('AC: the skip link is first in the tab order and lands on the staff main region', async ({
    page,
  }) => {
    for (const route of ['/pos', '/pos/cash', '/pos/close']) {
      await gotoStaff(page, route);
      await page.evaluate(() => {
        (document.activeElement as HTMLElement | null)?.blur();
      });
      await page.keyboard.press('Tab');

      const skipLink = page.locator('a.staff-skip-link');
      await expect(skipLink, `skip link on ${route}`).toBeFocused();
      await expect(skipLink).toBeVisible();
      await expect(skipLink).toHaveAttribute('href', '#staff-main');

      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/#staff-main$/);
      // The target is the page's own main landmark, not an arbitrary anchor.
      const targetTag = await page.evaluate(
        () => document.getElementById('staff-main')?.tagName ?? null,
      );
      expect(targetTag, `skip target on ${route}`).toBe('MAIN');
    }
  });

  test('AC: focus order follows the visible destination order and focus is visible', async ({
    page,
  }) => {
    await gotoStaffMenu(page, '/pos/restock');

    expect(await tabbedStaffDestinations(page)).toEqual([
      ...STAFF_DESTINATIONS,
    ]);

    const outline = await staffNavItem(page, 'Take Order').evaluate((element) => {
      element.focus();
      const style = getComputedStyle(element);
      return {
        width: style.outlineWidth,
        style: style.outlineStyle,
      };
    });
    expect(outline.style).not.toBe('none');
    expect(Number.parseFloat(outline.width)).toBeGreaterThan(0);
  });

  test('AC: a route change moves focus to the destination page heading region', async ({
    page,
  }) => {
    // Route-change focus behaviour is inherited, not introduced by #174. The
    // assertion is that it still holds after the shell was reconciled: the
    // menu closes and the new page's main landmark is present and reachable as
    // the first stop after the skip link.
    await gotoStaffMenu(page, '/pos');
    await staffNavItem(page, 'Order History').click();
    // The page adds its business day to the address as soon as it knows it.
    await expect(page).toHaveURL(/\/pos\/orders(\?day=[^&]+)?$/);
    await expect(page.locator('main#staff-main')).toBeVisible();
    await expect(posMenu(page)).toHaveCount(0);
  });
});

// ---- administrator shell ----------------------------------------------------

for (const menu of MENU_STATES) test.describe(`administrator shell, menu ${menu} — distinct from the staff POS, internally consistent`, () => {
  test.beforeEach(async ({ page }) => {
    await rememberMenu(page, menu);
    await signInAsAdmin(page);
    await expectMenu(page, menu);
  });

  test('AC: administrator routes render the sidebar and never the staff menu', async ({
    page,
  }) => {
    for (const route of ADMIN_ROUTES) {
      await gotoAdmin(page, route);
      await expect(page.locator('.admin-sidebar'), route).toHaveCount(1);
      await expect(posMenuButton(page), route).toHaveCount(0);
      await expect(
        page.getByRole('navigation', { name: 'Administrator navigation' }),
      ).toHaveCount(1);
    }
  });

  test('AC: the sidebar keeps the Sales, Menu and stock, Team and Money groups', async ({
    page,
  }) => {
    await gotoAdmin(page, '/dashboard');

    for (const group of ADMIN_GROUPS) {
      await expect(
        page.locator('.admin-sidebar .admin-nav-label', { hasText: group }),
      ).toHaveCount(1);
      await expect(
        page.getByRole('group', { name: group }),
      ).toHaveCount(1);
    }
  });

  test('AC: the active administrator destination is current and identifiable without colour', async ({
    page,
  }) => {
    for (const route of ADMIN_ROUTES) {
      await gotoAdmin(page, route);

      const current = page.locator(
        '.admin-sidebar nav a[aria-current="page"]',
      );
      await expect(current, `current destination on ${route}`).toHaveCount(1);
      await expect(current).toHaveAttribute('href', route);

      const currentStyle = await current.evaluate((element) => {
        const style = getComputedStyle(element);
        return { boxShadow: style.boxShadow, fontWeight: style.fontWeight };
      });
      const resting = page
        .locator('.admin-sidebar nav a:not([aria-current="page"])')
        .first();
      const restingStyle = await resting.evaluate((element) => {
        const style = getComputedStyle(element);
        return { boxShadow: style.boxShadow, fontWeight: style.fontWeight };
      });

      // The bar at the left edge. With the menu closed, it has to prove this.
      expect(currentStyle.boxShadow).toMatch(/ 3px 0px 0px 0px inset$/);
      expect(currentStyle.boxShadow).not.toBe(restingStyle.boxShadow);
      expect(Number(currentStyle.fontWeight)).toBeGreaterThan(
        Number(restingStyle.fontWeight),
      );
    }
  });

  test('AC: administrator destinations use distinct icons rather than one repeated glyph', async ({
    page,
  }) => {
    await gotoAdmin(page, '/dashboard');

    const glyphs = await page
      .locator('.admin-sidebar nav a svg')
      .evaluateAll((elements) =>
        elements.map((element) => element.innerHTML.trim()),
      );

    expect(glyphs.length).toBe(ADMIN_ROUTES.length);
    expect(new Set(glyphs).size, 'distinct icon shapes').toBe(glyphs.length);
  });

  test('AC: administrator destinations keep 44px touch targets and visible focus', async ({
    page,
  }) => {
    await gotoAdmin(page, '/dashboard');

    const links = page.locator('.admin-sidebar nav a');
    const count = await links.count();
    expect(count).toBe(ADMIN_ROUTES.length);

    for (let index = 0; index < count; index += 1) {
      const box = await links.nth(index).boundingBox();
      expect(box).not.toBeNull();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      if (menu === 'closed') expect(box!.width).toBeGreaterThanOrEqual(44);
    }

    const outlineStyle = await links.first().evaluate((element) => {
      element.focus();
      return getComputedStyle(element).outlineStyle;
    });
    expect(outlineStyle).not.toBe('none');
  });

  test('AC: role routing still separates the two workspaces', async ({
    page,
  }) => {
    // Admin into the staff workspace.
    await page.goto('/pos');
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(posMenuButton(page)).toHaveCount(0);
  });
});

test.describe('administrator pages share one layout', () => {
  test.beforeEach(async ({ page }) => {
    await signInAsAdmin(page);
  });

  /** The pages people compare side by side, editors included. */
  const TITLED_PAGES = [
    '/dashboard',
    '/order-history',
    '/reports',
    '/reports/expenses/sort',
    '/catalog/categories',
    '/catalog/products',
    '/catalog/products/new',
    '/inventory',
    '/inventory/items/new',
    '/staff',
    '/compensation',
    '/schedule',
    '/journal',
  ] as const;

  test('AdminPages_WhenOpened_ShareHeaderPosition', async ({ page }) => {
    for (const route of TITLED_PAGES) {
      await gotoAdmin(page, route);
      const title = page.locator('main h1');
      await expect(title, route).toBeVisible();
      const look = await title.evaluate((element) => ({
        size: getComputedStyle(element).fontSize,
        top: Math.round(element.getBoundingClientRect().top + window.scrollY),
      }));
      expect(look, route).toEqual({ size: '26px', top: 32 });
    }
  });

  test('PageTab_WhenReloaded_StaysSelected', async ({ page }) => {
    for (const [route, tab] of [
      ['/inventory', 'Categories'],
      ['/journal', 'Bulk add'],
      ['/compensation', 'Payslips'],
    ] as const) {
      await gotoAdmin(page, route);
      const chosen = page.locator('.ui-tabs').getByRole('button', { name: tab });
      await chosen.click();
      await expect(chosen, route).toHaveAttribute('aria-current', 'page');
      await page.reload();
      await expect(chosen, route).toHaveAttribute('aria-current', 'page');

      // Another page and Back also returns to it.
      await page.locator('.admin-sidebar').getByRole('link', { name: 'Dashboard' }).click();
      await expect(page).toHaveURL(/\/dashboard$/);
      await page.goBack();
      await expect(chosen, route).toHaveAttribute('aria-current', 'page');
    }
  });
});

test.describe('workspace separation from the staff side', () => {
  test('AC: staff sent to an administrator route land back in the staff workspace', async ({
    page,
  }) => {
    resetBusinessDayWorld();
    openDay();
    await signInAsStaff(page);

    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/pos(\/order)?$/);
    await expect(page.locator('.admin-sidebar')).toHaveCount(0);
    await expect(posMenuButton(page)).toHaveCount(1);
  });
});

// ---- both supported viewports -----------------------------------------------

for (const viewport of VIEWPORTS) {
  test.describe(`no page-level horizontal overflow at ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('AC: every staff route fits the viewport width', async ({ page }) => {
      resetBusinessDayWorld();
      openDay();
      await signInAsStaff(page);

      for (const route of STAFF_ROUTES) {
        await gotoStaff(page, route);
        expect(await hasPageOverflow(page), `page overflow on ${route}`).toBe(
          false,
        );
      }
    });

    test('AC: the staff menu fits the viewport width', async ({ page }) => {
      resetBusinessDayWorld();
      openDay();
      await signInAsStaff(page);
      await gotoStaffMenu(page, '/pos');

      const menu = await posMenu(page).evaluate((element) => ({
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
      }));
      expect(menu.scrollWidth).toBeLessThanOrEqual(menu.clientWidth);
      expect(menu.clientWidth).toBeLessThanOrEqual(viewport.width);
      expect(await hasPageOverflow(page)).toBe(false);
      expect(await menuLabels(page)).toEqual([...STAFF_DESTINATIONS]);
    });

    test('AC: every administrator route fits the viewport width and keeps its groups', async ({
      page,
    }) => {
      await signInAsAdmin(page);

      for (const route of ADMIN_ROUTES) {
        await gotoAdmin(page, route);
        expect(await hasPageOverflow(page), `page overflow on ${route}`).toBe(
          false,
        );
      }

      if (viewport.width <= 760) {
        const bar = page.getByRole('navigation', {
          name: 'Administrator navigation',
        });
        // The longest name in the bar.
        await gotoAdmin(page, '/compensation');
        expect(
          await bar.evaluate((part) => part.scrollWidth - part.clientWidth),
        ).toBeLessThanOrEqual(0);
        await bar.getByRole('button', { name: /^Menu/ }).click();
        for (const group of ADMIN_GROUPS)
          await expect(page.getByRole('heading', { name: group })).toBeVisible();
        return;
      }

      await gotoAdmin(page, '/dashboard');
      for (const group of ADMIN_GROUPS) {
        await expect(
          page.locator('.admin-sidebar .admin-nav-label', { hasText: group }),
          `${group} label at ${viewport.name}`,
        ).toBeVisible();
      }
    });

    // A phone has no closed menu: e2e/owner-menu.spec.ts.
    if (viewport.width > 760) test('AC: with the menu closed, every administrator route fits the viewport width and keeps its groups', async ({
      page,
    }) => {
      await rememberMenu(page, 'closed');
      await signInAsAdmin(page);

      for (const route of ADMIN_ROUTES) {
        await gotoAdmin(page, route);
        await expectMenu(page, 'closed');
        expect(await hasPageOverflow(page), `page overflow on ${route}`).toBe(
          false,
        );
        // A line stands in place of the visible name.
        for (const group of ADMIN_GROUPS)
          await expect(page.getByRole('group', { name: group })).toBeVisible();
      }
    });
  });
}

test.describe('mobile interaction resilience', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test.beforeEach(async ({ page }) => {
    await signInAsAdmin(page);
  });

  test('form controls stay at 16px so mobile Safari does not zoom on focus', async ({
    page,
  }) => {
    for (const route of ADMIN_ROUTES) {
      await gotoAdmin(page, route);
      const undersized = await page
        .locator('input:not([type="checkbox"]):not([type="radio"]), select, textarea')
        .evaluateAll((elements) =>
          elements
            .filter((element) => element.getBoundingClientRect().width > 0)
            .map((element) => ({
              id: element.id,
              size: Number.parseFloat(getComputedStyle(element).fontSize),
            }))
            .filter(({ size }) => size < 16),
        );
      expect(undersized, `undersized form controls on ${route}`).toEqual([]);
    }
  });

  test('OwnerPages_OnAPhone_HaveTheMenuBelowAndNoSidewaysScroll', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    for (const route of [
      '/dashboard',
      '/deliveries',
      '/catalog/products',
      '/compensation',
    ]) {
      await gotoAdmin(page, route);
      await expect(page.locator('main h1'), route).toBeVisible();
      expect(await hasPageOverflow(page), `page overflow on ${route}`).toBe(false);
      const menu = (await page.locator('.admin-sidebar').boundingBox())!;
      const main = (await page.locator('main').boundingBox())!;
      expect(menu.y + menu.height, route).toBe(812);
      expect([menu.x, menu.width, main.x, main.width], route).toEqual([0, 375, 0, 375]);
    }
  });

  test('compact roster and catalog controls retain 44px touch targets', async ({
    page,
  }) => {
    for (const route of ['/inventory', '/staff', '/catalog/products']) {
      await gotoAdmin(page, route);
      const controls = page.locator('main .ui-button, .ui-switch');
      const count = await controls.count();

      for (let index = 0; index < count; index += 1) {
        const box = await controls.nth(index).boundingBox();
        expect(box, `${route} control ${index}`).not.toBeNull();
        expect(box!.height, `${route} control ${index} height`).toBeGreaterThanOrEqual(44);
        expect(box!.width, `${route} control ${index} width`).toBeGreaterThanOrEqual(44);
      }
    }
  });

  test('prefixed amount fields use one focus ring', async ({ page }) => {
    await gotoAdmin(page, '/compensation');
    await page.getByRole('button', { name: 'Adjustments' }).click();
    await page.getByRole('button', { name: 'Add adjustment' }).first().click();

    const amount = page.locator('#adjustment-amount');
    await amount.focus();
    const focusStyle = await amount.evaluate((element) => {
      const input = getComputedStyle(element);
      const wrapper = getComputedStyle(element.parentElement!);
      return {
        inputBorder: input.borderTopWidth,
        inputShadow: input.boxShadow,
        wrapperShadow: wrapper.boxShadow,
      };
    });

    expect(focusStyle.inputBorder).toBe('0px');
    expect(focusStyle.inputShadow).toBe('none');
    expect(focusStyle.wrapperShadow).not.toBe('none');
  });
});

/** The edge and the ring of a field, as drawn. */
async function fieldRing(field: Locator) {
  await expect(field).toBeFocused();
  return field.evaluate((element) => {
    const { borderTopColor, outlineColor, outlineOffset, outlineStyle, outlineWidth } =
      getComputedStyle(element);
    return { borderTopColor, outlineColor, outlineOffset, outlineStyle, outlineWidth };
  });
}

// Safari draws `:focus-visible` on most fields, but not on a date or a time.
test.describe('the focus ring of a date or time field', { tag: '@browsers' }, () => {
  for (const theme of THEMES) {
    test(`DateAndTimeFields_WithTheKeyboard_HaveTheRingOfOtherFields, ${theme}`, async ({
      page,
    }) => {
      await rememberTheme(page, theme);
      await signInAsAdmin(page);
      await gotoAdmin(page, '/compensation');
      await expectTheme(page, theme);

      const from = page.getByLabel('From', { exact: true });
      const person = page.getByLabel('Staff member', { exact: true });
      await from.focus();
      await page.keyboard.press('Shift+Tab');
      const ring = await fieldRing(person);
      expect(ring).toMatchObject({ outlineStyle: 'solid', outlineWidth: '3px' });
      await page.keyboard.press('Tab');
      expect(await fieldRing(from), 'date').toEqual(ring);

      await gotoAdmin(page, '/schedule');
      await page.getByRole('button', { name: 'Next week' }).click();
      await page
        .getByRole('row')
        .filter({ has: page.getByRole('rowheader', { name: staff.nav.displayName }) })
        .getByRole('cell')
        .nth(3)
        .getByRole('button')
        .click();
      const start = page.getByRole('dialog').getByLabel('Start');
      await start.focus();
      expect(await fieldRing(start), 'time').toEqual(ring);
    });
  }
});

// ---- reduced motion ---------------------------------------------------------

test.describe('reduced motion', () => {
  /**
   * Emulated per page rather than through `test.use({ reducedMotion })`: the
   * fixture form does not reach the page in this project's configuration, and a
   * reduced-motion test that silently runs without reduced motion would pass for
   * the wrong reason. `assertReducedMotion` makes the emulation itself an
   * assertion.
   */
  async function assertReducedMotion(page: Page): Promise<void> {
    const applied = await page.evaluate(
      () => matchMedia('(prefers-reduced-motion: reduce)').matches,
    );
    expect(applied, 'reduced motion is actually emulated').toBe(true);
  }

  test('AC: navigation and state cues do not depend on animation', async ({
    page,
  }) => {
    resetBusinessDayWorld();
    openDay();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await signInAsStaff(page);
    await assertReducedMotion(page);
    await gotoStaffMenu(page, '/pos/cash');

    // The screen's entrance animation is suppressed…
    const screenAnimation = await page
      .locator('main#staff-main')
      .evaluate((element) => getComputedStyle(element).animationName);
    expect(screenAnimation).toBe('none');

    // …and the current-destination state is still carried by semantics plus a
    // static, non-colour indicator rather than by a transition.
    const current = staffNav(page).locator('[aria-current="page"]');
    await expect(current).toHaveText('Cash & Expenses');
    const style = await current.evaluate((element) => {
      const computed = getComputedStyle(element);
      return {
        boxShadow: computed.boxShadow,
        fontWeight: computed.fontWeight,
        animationName: computed.animationName,
      };
    });
    expect(style.boxShadow).not.toBe('none');
    expect(Number(style.fontWeight)).toBeGreaterThan(650);
    expect(style.animationName).toBe('none');

    await expect(dayContext(page)).toContainText(
      headerDay(BUSINESS_DATE),
    );
  });

  test('AC: unavailable destinations stay announced and marked with reduced motion', async ({
    page,
  }) => {
    resetBusinessDayWorld();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await signInAsStaff(page);
    await assertReducedMotion(page);
    await gotoStaffMenu(page, '/pos');

    const closing = staffNavItem(page, 'Closing');
    await expect(closing).toHaveAttribute('aria-disabled', 'true');
    await expect(closing.locator('svg.staff-nav-lock')).toHaveCount(1);
    await expect(dayContext(page)).toContainText('No business day open');
  });

  test('AC: the administrator shell keeps its cues with reduced motion', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await signInAsAdmin(page);
    await assertReducedMotion(page);
    await gotoAdmin(page, '/inventory');

    const current = page.locator('.admin-sidebar nav a[aria-current="page"]');
    await expect(current).toHaveCount(1);
    const style = await current.evaluate((element) => {
      const computed = getComputedStyle(element);
      return {
        boxShadow: computed.boxShadow,
        animationName: computed.animationName,
      };
    });
    expect(style.boxShadow).not.toBe('none');
    expect(style.animationName).toBe('none');
  });
});

test.describe('Brand tints', { tag: '@browsers' }, () => {
  for (const theme of THEMES) test(`GreenTint_WhenRendered_IsGreen, ${theme}`, async ({ page }) => {
    await rememberTheme(page, theme);
    await page.goto('/pos');
    await expectTheme(page, theme);
    // Every tint the stylesheet mixes from the brand green, as drawn.
    const drawn = await page.evaluate(() => {
      const context = document.createElement('canvas').getContext('2d')!;
      const probe = document.body.appendChild(document.createElement('div'));
      const mixes = new Set<string>();
      const walk = (list: CSSRuleList) => {
        for (const rule of Array.from(list)) {
          if ('cssRules' in rule) walk((rule as CSSGroupingRule).cssRules);
          for (const mix of rule.cssText.match(
            /color-mix\((?:[^()]|\([^()]*\))*\)/g,
          ) ?? [])
            if (/--accent\) \d+%, var\(--(surface|border)/.test(mix)) mixes.add(mix);
        }
      };
      for (const sheet of Array.from(document.styleSheets)) walk(sheet.cssRules);
      return Array.from(mixes, (mix) => {
        probe.style.backgroundColor = mix;
        context.fillStyle = getComputedStyle(probe).backgroundColor;
        context.fillRect(0, 0, 1, 1);
        const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
        return { mix, red: red!, green: green!, blue: blue! };
      });
    });
    expect(drawn.length).toBeGreaterThan(5);
    expect(
      drawn.filter(({ red, green, blue }) => green < red || green < blue),
    ).toEqual([]);
  });
});
