import { expect, test, type Locator, type Page } from '@playwright/test';
import { contrast } from './fixtures/contrast';
import {
  MENU_STATES,
  MENU_WIDTH,
  expectMenu,
  menuButton,
  ownerMenu,
  rememberMenu,
} from './fixtures/owner-menu';
import { THEMES, expectTheme, showTheme } from './fixtures/theme';

/**
 * The owner can close the side menu: issue 173, "Closing the side menu" in
 * docs/plans/consistent-screens/UI-SPEC.md. The unit half is in
 * apps/web/src/AdminMenu.test.tsx.
 */

const OWNER_PAGES = [
  '/dashboard',
  '/order-history',
  '/reports',
  '/reports/expenses',
  '/reports/daily-inventory',
  '/catalog/categories',
  '/catalog/products',
  '/catalog/products/new',
  '/inventory',
  '/inventory/items/new',
  '/buy-list',
  '/deliveries',
  '/staff',
  '/schedule',
  '/compensation',
  '/journal',
] as const;

async function signInAsOwner(page: Page): Promise<void> {
  await page.goto('/sign-in');
  await page.locator('#username').fill(process.env.E2E_ADMIN_USERNAME ?? 'admin');
  await page
    .locator('#password')
    .fill(process.env.E2E_ADMIN_PASSWORD ?? 'replace-before-seeding');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

const links = (page: Page) => ownerMenu(page).locator('nav a');
const signOut = (page: Page) =>
  ownerMenu(page).getByRole('button', { name: 'Sign out' });
const appearance = (page: Page) =>
  ownerMenu(page).getByRole('button', { name: 'Appearance' });

/** There only when the list has more links on that side. */
const arrow = (page: Page, side: 'above' | 'below') =>
  ownerMenu(page).locator(`.admin-menu-more.is-${side} svg`);

/** Fully on the screen, with nothing over it. */
async function expectInSight(target: Locator, name: string): Promise<void> {
  await expect
    .poll(
      () =>
        target.evaluate((element) => {
          const box = element.getBoundingClientRect();
          const onTop = document.elementFromPoint(
            box.x + box.width / 2,
            box.y + box.height / 2,
          );
          return (
            box.x >= 0 &&
            box.y >= 0 &&
            box.right <= window.innerWidth &&
            box.bottom <= window.innerHeight &&
            element.contains(onTop)
          );
        }),
      { message: name },
    )
    .toBe(true);
}

/** Links and group names that show only in part, or under an arrow. */
async function partlyShown(page: Page): Promise<string[]> {
  return ownerMenu(page).evaluate(async (menu) => {
    for (let frame = 0; frame < 3; frame += 1)
      await new Promise(requestAnimationFrame);
    const list = menu.querySelector('nav')!.getBoundingClientRect();
    const arrows = [...menu.querySelectorAll('.admin-menu-more')].map((row) =>
      row.getBoundingClientRect(),
    );
    return [...menu.querySelectorAll('nav a, .admin-nav-label')]
      .filter((part) => {
        const box = part.getBoundingClientRect();
        if (!box.height || getComputedStyle(part).opacity === '0') return false;
        if (box.bottom <= list.top || box.top >= list.bottom) return false;
        return (
          box.top < list.top - 1 ||
          box.bottom > list.bottom + 1 ||
          arrows.some(
            (row) => box.bottom > row.top + 1 && box.top < row.bottom - 1,
          )
        );
      })
      .map((part) => part.textContent!);
  });
}

/** The empty space above the first link or group name that shows. */
async function holeAtTheTop(page: Page): Promise<number> {
  return ownerMenu(page).evaluate((menu) => {
    const list = menu.querySelector('nav')!.getBoundingClientRect();
    const arrow = menu.querySelector('.admin-menu-more.is-above');
    const top = arrow?.getBoundingClientRect().bottom ?? list.top;
    const first = [...menu.querySelectorAll('nav a, .admin-nav-label')].find(
      (part) =>
        part.getBoundingClientRect().height > 0 &&
        getComputedStyle(part).opacity === '1',
    )!;
    return first.getBoundingClientRect().top - top;
  });
}

/** Every word drawn in the menu stays inside its own control and the menu. */
async function cutOffWords(page: Page): Promise<string[]> {
  return ownerMenu(page).evaluate((menu) => {
    const cut: string[] = [];
    const edge = menu.getBoundingClientRect();
    const walker = document.createTreeWalker(menu, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = walker.currentNode;
      const control = text.parentElement!.closest('a, button');
      if (!control || !text.textContent!.trim()) continue;
      if (!text.parentElement!.checkVisibility()) continue;
      const range = document.createRange();
      range.selectNodeContents(text);
      const words = range.getBoundingClientRect();
      const box = control.getBoundingClientRect();
      if (
        words.width < 1 ||
        words.left < Math.max(box.left, edge.left) ||
        words.right > Math.min(box.right, edge.right) ||
        words.top < box.top ||
        words.bottom > box.bottom
      )
        cut.push(text.textContent!);
    }
    return cut;
  });
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await signInAsOwner(page);
});

test('MenuButton_InOnePlace_ClosesAndOpens', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 600 });
  await page.goto('/catalog/products/new');
  await expectMenu(page, 'open');
  await expect(page.getByLabel(/^Price/).first()).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 60));
  const box = (await menuButton(page).boundingBox())!;
  const middle = [box.x + 32, box.y + box.height / 2] as const;

  for (const state of ['closed', 'open'] as const) {
    await page.mouse.click(...middle);
    await expectMenu(page, state);
    await expect(menuButton(page)).toBeFocused();
    expect(await menuButton(page).boundingBox()).toMatchObject({
      x: box.x,
      y: box.y,
      height: box.height,
    });
    expect(await page.evaluate(() => window.scrollY)).toBe(60);
  }
});

test('OpenMenu_ButtonAndLogo_ShareOneRow', async ({ page }) => {
  const button = (await menuButton(page).boundingBox())!;
  const logo = (await ownerMenu(page).locator('.ucm-logo').boundingBox())!;
  const name = (await ownerMenu(page).getByText('UCM Coffee Studio').boundingBox())!;

  await menuButton(page).hover();
  await expect(menuButton(page)).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');
  expect(button.width).toBeGreaterThanOrEqual(44);
  expect(logo.x).toBeGreaterThanOrEqual(button.x + button.width);
  expect(logo.y + logo.height / 2).toBeCloseTo(button.y + button.height / 2, 0);
  expect(name.x).toBeGreaterThan(logo.x + logo.width);
  expect(name.x + name.width).toBeLessThanOrEqual(MENU_WIDTH.open);
});

test('ClosedMenu_ForAScreenReader_KeepsEveryName', async ({ page }) => {
  await page.goto('/order-history');
  const names = async () =>
    (await ownerMenu(page).ariaSnapshot())
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => /^- '?(navigation|group|link|button|img) /.test(line))
      .map((line) => line.replace(/ \[expanded\]|:$/g, ''));

  const open = await names();
  expect(open.filter((line) => line.includes('link'))).toHaveLength(12);
  expect(open.filter((line) => line.includes('group'))).toHaveLength(4);

  await menuButton(page).click();
  await expectMenu(page, 'closed');
  // Only Sign out and Appearance change places.
  const closed = await names();
  expect(closed.slice(0, -2)).toEqual(open.slice(0, -2));
  expect(closed.slice(-2)).toEqual(open.slice(-2).reverse());
  await expect(signOut(page)).toHaveAccessibleDescription(/^Signed in as \S+/);
});

for (const width of [1440, 1180, 820]) {
  for (const state of MENU_STATES) {
    test(`ClosedMenu_OnEveryOwnerPage_LeavesNoSidewaysScroll, ${width}, ${state}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await rememberMenu(page, state);
      for (const route of OWNER_PAGES) {
        await page.goto(route);
        await expect(page.locator('main h1'), route).toBeVisible();
        await expectMenu(page, state);
        await expect
          .poll(
            () =>
              page.evaluate(
                () => document.documentElement.scrollWidth - window.innerWidth,
              ),
            { message: route },
          )
          .toBeLessThanOrEqual(0);
      }
    });
  }
}

// From 1000px of height the word Appearance shows too.
for (const height of [820, 1106]) test(`ClosedMenu_OnATouchScreen_HasLargeTargetsAndWholeNames, ${height} high`, async ({
  page,
}) => {
  await page.setViewportSize({ width: 820, height });
  await rememberMenu(page, 'closed');
  // The longest name, so its bold form has to fit too.
  await page.goto('/compensation');
  await expectMenu(page, 'closed');

  const targets = ownerMenu(page).locator('a, button');
  await expect(targets).toHaveCount(15);
  for (const target of await targets.all()) {
    const box = (await target.boundingBox())!;
    const name = await target.textContent();
    expect(box.width, `${name} width`).toBeGreaterThanOrEqual(44);
    expect(box.height, `${name} height`).toBeGreaterThanOrEqual(44);
  }
  expect(await cutOffWords(page)).toEqual([]);

  for (const link of await links(page).all()) {
    const [icon, name] = await link.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element.lastChild!);
      return [
        element.querySelector('svg')!.getBoundingClientRect().bottom,
        range.getBoundingClientRect().top,
      ];
    });
    expect(name, 'the name is under the icon').toBeGreaterThanOrEqual(icon!);
    expect(
      await link.evaluate((element) =>
        Number.parseFloat(getComputedStyle(element).fontSize),
      ),
    ).toBeGreaterThanOrEqual(12);
  }
});

for (const state of MENU_STATES) {
  for (const height of [734, 1106]) {
    test(`SignOut_BesideAppearance_KeepsItsWordsAndItsDistance, ${state}, ${height} high`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 820, height });
      await rememberMenu(page, state);
      await page.goto('/order-history');
      await expectMenu(page, state);
      const word = appearance(page).getByText('Appearance');
      await expect(word).toBeVisible({ visible: height >= 1000 });
      expect(await cutOffWords(page)).toEqual([]);
      if (height >= 1000) {
        const edge = (await appearance(page).boundingBox())!;
        const inside = (await word.boundingBox())!;
        expect(inside.x - edge.x).toBeGreaterThanOrEqual(5);
        expect(edge.x + edge.width - inside.x - inside.width).toBeGreaterThanOrEqual(5);
      }

      const leave = (await signOut(page).boundingBox())!;
      const colours = (await appearance(page).boundingBox())!;
      expect(
        Math.max(
          colours.x - (leave.x + leave.width),
          colours.y - (leave.y + leave.height),
          leave.y - (colours.y + colours.height),
        ),
      ).toBeGreaterThanOrEqual(16);
    });
  }
}

for (const theme of THEMES) {
  test(`ClosedMenu_CurrentPage_HasTheBarAtItsLeftEdge, ${theme}`, async ({
    page,
  }) => {
    await rememberMenu(page, 'closed');
    await page.goto('/order-history');
    await expectMenu(page, 'closed');
    await showTheme(page, theme);
    await expectTheme(page, theme);
    const current = ownerMenu(page).locator('a[aria-current="page"]');
    await expect(current).toHaveText('Order History');

    // currentColor, so the colour of the bar is the colour of the name.
    await expect(current).toHaveCSS('box-shadow', / 3px 0px 0px 0px inset$/);
    expect(await contrast(current)).toBeGreaterThanOrEqual(4.5);
    const resting = links(page).first();
    await expect(resting).toHaveCSS('box-shadow', 'none');
    await expect(resting).toHaveCSS('font-weight', '600');
    await expect(current).toHaveCSS('font-weight', '700');
  });
}

test('ClosedMenu_WithMoreRoom_UnfoldsTheColumns', async ({ page }) => {
  await page.setViewportSize({ width: 1300, height: 900 });
  // Made-up orders, so the widths do not depend on what other tests left.
  await page.route('**/reporting/order-history*', (route) =>
    route.fulfill({
      json: {
        items: [1, 2, 3].map((dayOrderNumber) => ({
          id: `made-up-${dayOrderNumber}`,
          businessDay: '2026-12-27',
          dayOrderNumber,
          customerName: 'Ana',
          serviceType: 'DINE_IN',
          status: 'Completed',
          paymentMethod: 'Cash',
          totalCents: 22800,
          tipCents: 2000,
          changeOwedCents: 0,
          changeSettled: null,
          completedAt: '2026-12-27T11:10:00.000Z',
        })),
        page: 1,
        pageSize: 10,
        totalItems: 3,
        totalPages: 1,
      },
      headers: {
        'access-control-allow-origin': new URL(page.url()).origin,
        'access-control-allow-credentials': 'true',
      },
    }),
  );
  await page.goto('/order-history');
  const tip = page.getByRole('columnheader', { name: /^Tip/ });
  const owed = page.getByRole('columnheader', { name: /^Change owed/ });
  await expect(page.getByRole('button', { name: /^Details for/ }).first()).toBeVisible();
  await expect(tip).toHaveCount(0);

  await menuButton(page).click();
  await expect(tip).toBeVisible();
  await expect(owed).toBeVisible();

  await menuButton(page).click();
  await expect(tip).toHaveCount(0);
  await expect(owed).toHaveCount(0);
});

test('ClosedMenu_AfterAReload_NeverShowsTheOpenOne', async ({ page }) => {
  await page.goto('/catalog/categories');
  await menuButton(page).click();
  await expectMenu(page, 'closed');

  await page.addInitScript(() => {
    const widths = ((window as unknown as { menuWidths: number[] }).menuWidths =
      []) as number[];
    const record = () => {
      const menu = document.querySelector('.admin-sidebar');
      if (menu) widths.push(menu.getBoundingClientRect().width);
    };
    new MutationObserver(record).observe(document, {
      attributes: true,
      childList: true,
      subtree: true,
    });
    const everyFrame = () => {
      record();
      requestAnimationFrame(everyFrame);
    };
    requestAnimationFrame(everyFrame);
  });
  await page.reload();
  await expect(page.locator('main h1')).toBeVisible();
  await expectMenu(page, 'closed');

  const widths = await page.evaluate(
    () => (window as unknown as { menuWidths: number[] }).menuWidths,
  );
  expect(widths.length).toBeGreaterThan(0);
  expect([...new Set(widths)]).toEqual([MENU_WIDTH.closed]);
});

test('ClosedMenu_WhenALinkIsTapped_OpensThePageAtOnce', async ({ browser }) => {
  const context = await browser.newContext({
    hasTouch: true,
    viewport: { width: 820, height: 1106 },
  });
  const page = await context.newPage();
  await rememberMenu(page, 'closed');
  await signInAsOwner(page);
  await links(page).filter({ hasText: 'Journal' }).tap();
  await expect(page).toHaveURL(/\/journal$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Journal' })).toBeVisible();
  await expectMenu(page, 'closed');
  await context.close();
});

for (const state of MENU_STATES) {
  test(`ClosedMenu_OnAShortScreen_KeepsItsButtons, ${state}`, async ({ page }) => {
    await page.setViewportSize({ width: 1180, height: 600 });
    await rememberMenu(page, state);
    await page.goto('/dashboard');
    await expectMenu(page, state);
    const list = ownerMenu(page).locator('nav');
    const expectButtons = async () => {
      await expectInSight(menuButton(page), 'the menu button');
      await expectInSight(signOut(page), 'Sign out');
      await expectInSight(appearance(page), 'Appearance');
    };

    await expectButtons();
    await list.hover();
    await page.mouse.wheel(0, 2000);
    await expectInSight(links(page).last(), 'the last link');
    await expectButtons();
  });
}

for (const theme of THEMES) {
  for (const state of MENU_STATES) {
    test(`MenuList_WithMoreLinks_ShowsItAtTheEdge, ${state}, ${theme}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1180, height: 600 });
      await rememberMenu(page, state);
      await page.goto('/dashboard');
      await showTheme(page, theme);
      await expectMenu(page, state);
      const list = ownerMenu(page).locator('nav');
      const place = await list.boundingBox();
      const address = page.url();

      await expect(arrow(page, 'below')).toBeVisible();
      await expect(arrow(page, 'above')).toHaveCount(0);
      const expectArrow = async (side: 'above' | 'below') => {
        // An svg has no border, so its edge colour is the colour of its lines.
        expect(await contrast(arrow(page, side), 'edge')).toBeGreaterThanOrEqual(3);
        const box = (await arrow(page, side).boundingBox())!;
        const edges = (await list.boundingBox())!;
        expect(
          Math.abs(box.x + box.width / 2 - (edges.x + edges.width / 2)),
        ).toBeLessThanOrEqual(1);
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        expect(page.url()).toBe(address);
      };
      await expectArrow('below');

      await list.evaluate((element) => element.scrollTo(0, 60));
      await expect(arrow(page, 'above')).toBeVisible();
      await expect(arrow(page, 'below')).toBeVisible();
      expect(await list.boundingBox()).toEqual(place);

      await list.evaluate((element) => element.scrollTo(0, 999));
      await expect(arrow(page, 'below')).toHaveCount(0);
      await expectArrow('above');
      expect(await list.boundingBox()).toEqual(place);
      await expect(
        ownerMenu(page).locator('.admin-menu-more:not([aria-hidden="true"])'),
      ).toHaveCount(0);
    });
  }
}

for (const state of MENU_STATES) {
  test(`MenuList_AtEveryScrollPlace_ShowsNoPartOfALink, ${state}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1180, height: 600 });
    await rememberMenu(page, state);
    await page.goto('/dashboard');
    await expectMenu(page, state);
    const list = ownerMenu(page).locator('nav');
    const firstLink = async () => (await links(page).first().boundingBox())!.y;
    const start = await firstLink();
    const end = await list.evaluate(
      (element) => element.scrollHeight - element.clientHeight,
    );
    expect(end).toBeGreaterThan(100);
    for (let place = 0; place < end + 7; place += 7) {
      await list.evaluate((element, top) => element.scrollTo(0, top), place);
      expect(await partlyShown(page), `scrolled ${place}`).toEqual([]);
      // The links move with the scroll only, also when an arrow comes or goes.
      expect(
        Math.abs(start - (await firstLink()) - Math.min(place, end)),
      ).toBeLessThanOrEqual(1);
    }
    await expect(links(page).last()).toHaveCSS('opacity', '1');
  });

  test(`MenuList_OnEachPage_HasAWholeLinkAtTheTop, ${state}`, async ({ page }) => {
    await rememberMenu(page, state);
    for (const height of [600, 734]) {
      await page.setViewportSize({ width: 1180, height });
      for (const path of ['/dashboard', '/buy-list', '/staff', '/compensation', '/journal']) {
        await page.goto(path);
        await expectMenu(page, state);
        const current = ownerMenu(page).locator('a[aria-current="page"]');
        await expect(current, `${path}, ${height} high`).toHaveCSS('opacity', '1');
        expect(await partlyShown(page)).toEqual([]);
        // A group name has 8px above it.
        expect(await holeAtTheTop(page), `${path}, ${height} high`).toBeLessThanOrEqual(9);
      }
    }
  });

  test(`MenuList_WhenTheIpadTurns_KeepsTheCurrentPageInSight, ${state}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 820, height: 1106 });
    await rememberMenu(page, state);
    await page.goto('/compensation');
    await expectMenu(page, state);
    const current = ownerMenu(page).locator('a[aria-current="page"]');
    await expectInSight(current, 'the current page, upright');
    await page.setViewportSize({ width: 1180, height: 734 });
    await expectInSight(current, 'the current page, sideways');
    await expect(current).toHaveCSS('opacity', '1');
    expect(await partlyShown(page)).toEqual([]);
  });

  test(`MenuList_InAVeryLowWindow_LetsEveryLinkBeTapped, ${state}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 844, height: 320 });
    await rememberMenu(page, state);
    await page.goto('/dashboard');
    await expectMenu(page, state);
    const tappable = await ownerMenu(page)
      .locator('nav')
      .evaluate(async (list) => {
        const found = new Set<string>();
        for (let place = 0; place <= list.scrollHeight; place += 6) {
          list.scrollTo(0, place);
          for (let frame = 0; frame < 2; frame += 1)
            await new Promise(requestAnimationFrame);
          const edge = list.getBoundingClientRect();
          for (let y = edge.top + 2; y < edge.bottom; y += 6) {
            const link = document
              .elementFromPoint(edge.left + edge.width / 2, y)
              ?.closest('nav a');
            if (link && getComputedStyle(link).opacity === '1')
              found.add(link.textContent!);
          }
        }
        return [...found];
      });
    expect(tappable).toEqual(await links(page).allTextContents());
  });

  for (const height of [345, 390]) {
    test(`MenuList_InALowWindow_AlwaysShowsALink, ${state}, ${height} high`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 844, height });
      await rememberMenu(page, state);
      await page.goto('/dashboard');
      await expectMenu(page, state);
      const least = await ownerMenu(page)
        .locator('nav')
        .evaluate(async (list) => {
          let least = Infinity;
          const end = list.scrollHeight - list.clientHeight;
          for (let place = 0; place <= end; place += 3) {
            list.scrollTo(0, place);
            for (let frame = 0; frame < 2; frame += 1)
              await new Promise(requestAnimationFrame);
            const edge = list.getBoundingClientRect();
            const parts = Array.from(list.querySelectorAll('a'), (link) => {
              if (getComputedStyle(link).opacity !== '1') return 0;
              const box = link.getBoundingClientRect();
              const part =
                Math.min(box.bottom, edge.bottom) - Math.max(box.top, edge.top);
              return part / box.height;
            });
            least = Math.min(least, Math.max(...parts));
          }
          return least;
        });
      // Closed at 345 the list is lower than two links and the line between
      // them, so at a few places the best link misses some pixels.
      const isTooLow = state === 'closed' && height === 345;
      expect(least).toBeGreaterThanOrEqual(isTooLow ? 0.8 : 0.98);
    });
  }

  test(`MenuList_WhenLinksGetHigher_ShowsNoPartOfALink, ${state}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1180, height: 600 });
    await rememberMenu(page, state);
    await page.goto('/dashboard');
    await expectMenu(page, state);
    await page.addStyleTag({
      content: '.admin-sidebar nav a { min-height: 63px !important; }',
    });
    await expect.poll(() => partlyShown(page)).toEqual([]);
  });

  test(`MenuList_WithTheKeyboard_ShowsEveryLinkItReaches, ${state}`, async ({
    page,
    browserName,
  }) => {
    await page.setViewportSize({ width: 1180, height: 600 });
    await rememberMenu(page, state);
    await page.goto('/dashboard');
    await expectMenu(page, state);
    // Safari steps to links with Option and Tab, unless the owner sets it.
    const key = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
    const count = await links(page).count();
    await links(page).first().focus();
    for (let index = 0; index < count; index += 1) {
      await expect(links(page).nth(index)).toBeFocused();
      await expect(links(page).nth(index)).toHaveCSS('opacity', '1');
      expect(await holeAtTheTop(page)).toBeLessThanOrEqual(9);
      if (index < count - 1) await page.keyboard.press(key);
    }
    for (let index = count - 2; index >= 0; index -= 1) {
      await page.keyboard.press(`Shift+${key}`);
      await expect(links(page).nth(index)).toBeFocused();
      await expect(links(page).nth(index)).toHaveCSS('opacity', '1');
    }
  });

  test(`MenuList_WhenItFits_HasNoArrowsAndEveryLink, ${state}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1180, height: 1500 });
    await rememberMenu(page, state);
    await page.goto('/dashboard');
    await expectMenu(page, state);
    await expect(ownerMenu(page).locator('.admin-menu-more')).toHaveCount(0);
    await expect(ownerMenu(page).locator('a[data-cut]')).toHaveCount(0);
  });
}

test('ClosedMenu_OnAShortScreen_KeepsSignOutLastAndApart', async ({
  page,
  browserName,
}) => {
  await page.setViewportSize({ width: 1180, height: 600 });
  await page.goto('/dashboard');
  await expectMenu(page, 'open');
  const order = () =>
    ownerMenu(page)
      .locator('.admin-sidebar-user button')
      .evaluateAll((buttons) =>
        buttons.map((button) => button.getAttribute('aria-label')),
      );
  expect(await order()).toEqual(['Sign out', 'Appearance']);

  await menuButton(page).click();
  await expectMenu(page, 'closed');
  await expect(menuButton(page)).toBeFocused();
  expect(await order()).toEqual(['Appearance', 'Sign out']);
  const leave = (await signOut(page).boundingBox())!;
  const colours = (await appearance(page).boundingBox())!;
  expect(leave.y - (colours.y + colours.height)).toBeGreaterThanOrEqual(16);

  await appearance(page).focus();
  // Safari steps to buttons with Option and Tab, unless the owner sets it.
  await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
  await expect(signOut(page)).toBeFocused();
});

test('ClosedMenu_WhenANameIsTooWide_BreaksItAndCutsNothing', async ({ page }) => {
  await rememberMenu(page, 'closed');
  await page.goto('/compensation');
  await expectMenu(page, 'closed');
  const current = ownerMenu(page).locator('a[aria-current="page"]');
  const before = (await current.boundingBox())!.height;

  // Another device can draw the same letters wider.
  await page.addStyleTag({
    content: '.admin-sidebar nav a { letter-spacing: 0.06em !important; }',
  });
  await expect
    .poll(async () => (await current.boundingBox())!.height)
    .toBeGreaterThan(before);
  expect(await cutOffWords(page)).toEqual([]);
});

for (const { path, name, height } of [
  { path: '/journal', name: 'Journal', height: 600 },
  { path: '/compensation', name: 'Compensation', height: 734 },
]) {
  test(`MenuButton_OnAShortScreen_BringsTheCurrentPageIntoView, ${name}, ${height} high`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1180, height });
    await page.goto(path);
    const current = ownerMenu(page).locator('a[aria-current="page"]');
    await expect(current).toHaveText(name);
    for (const state of ['closed', 'open'] as const) {
      await ownerMenu(page)
        .locator('nav')
        .evaluate((element) => element.scrollTo(0, 0));
      await menuButton(page).click();
      await expectMenu(page, state);
      await expectInSight(current, `the current page, ${state}`);
      await expect(current).toHaveCSS('opacity', '1');
      expect(await partlyShown(page), state).toEqual([]);
    }
  });
}

for (const theme of THEMES) {
  for (const state of MENU_STATES) {
    test(`SignOut_WithAnUnconfirmedSave_AsksFirst, ${state}, ${theme}`, async ({
      page,
    }) => {
      await rememberMenu(page, state);
      await page.goto('/dashboard');
      await showTheme(page, theme);
      await expectMenu(page, state);
      // What a cash entry without an answer leaves in this tab.
      await page.evaluate(() =>
        sessionStorage.setItem('ucm.unconfirmed-save.v1.cash', 'entry'),
      );
      const questions: string[] = [];
      let isAccepted = false;
      page.on('dialog', async (dialog) => {
        questions.push(dialog.message());
        await (isAccepted ? dialog.accept() : dialog.dismiss());
      });

      await signOut(page).click();
      await expect.poll(() => questions).toHaveLength(1);
      expect(questions[0]).toContain('A cash entry may not be saved.');
      await expect(signOut(page)).toBeEnabled();
      await expect(page).toHaveURL(/\/dashboard$/);
      await page.reload();
      await expectMenu(page, state);

      isAccepted = true;
      await signOut(page).click();
      await expect(page).toHaveURL(/\/sign-in/);
      expect(questions).toHaveLength(2);
    });
  }
}

test('SignOut_FailsWithClosedMenu_ShowsTheWholeMessage', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1106 });
  await rememberMenu(page, 'closed');
  await page.goto('/order-history');
  await page.route('**/auth/logout', (route) => route.abort());
  await signOut(page).click();

  const message = ownerMenu(page).getByRole('alert');
  await expect(message).toHaveText(
    'Sign out failed. Check the connection and try again.',
  );
  await expectInSight(message, 'the message');
  expect(
    await message.evaluate(
      (element) =>
        element.scrollWidth <= element.clientWidth &&
        element.scrollHeight <= element.clientHeight,
    ),
    'no words are cut off',
  ).toBe(true);
  expect((await message.boundingBox())!.x).toBeGreaterThanOrEqual(
    MENU_WIDTH.closed,
  );
  await expect(page).toHaveURL(/\/order-history$/);

  const close = ownerMenu(page).getByRole('button', { name: 'Close message' });
  const box = (await close.boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  await close.click();
  await expect(message).toHaveCount(0);

  await page.unroute('**/auth/logout');
  await signOut(page).click();
  await expect(page).toHaveURL(/\/sign-in$/);
});

for (const width of [760, 390]) {
  test(`PhoneMenu_WithAClosedChoice_StaysTheSame, ${width}`, async ({ page }) => {
    await page.goto('/order-history');
    await expectMenu(page, 'open');
    const picture = async () => {
      await page.setViewportSize({ width, height: 844 });
      await expect(ownerMenu(page)).toHaveCSS('position', 'fixed');
      await expect(menuButton(page)).toHaveCount(0);
      await expect(signOut(page)).toHaveAccessibleDescription('');
      await expect(ownerMenu(page)).toHaveText(/Dashboard.*Journal/s);
      return ownerMenu(page).screenshot({ animations: 'disabled' });
    };

    const withOpenChoice = await picture();
    await page.setViewportSize({ width: 1180, height: 820 });
    await menuButton(page).click();
    await expectMenu(page, 'closed');
    await page.locator('main h1').click();
    const withClosedChoice = await picture();
    expect(withClosedChoice.equals(withOpenChoice)).toBe(true);

    await page.setViewportSize({ width: 1180, height: 820 });
    await expectMenu(page, 'closed');
  });
}
