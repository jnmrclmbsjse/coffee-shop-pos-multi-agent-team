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

/**
 * How far the cue at the end of the list stands out, as drawn: the last line of
 * pixels with the cue against the same line without it.
 */
async function cueContrast(page: Page, edge: 'top' | 'bottom'): Promise<number> {
  const box = (await ownerMenu(page).locator('nav').boundingBox())!;
  const clip = {
    x: box.x + box.width - 6,
    y: edge === 'top' ? Math.ceil(box.y) : Math.floor(box.y + box.height) - 1,
    width: 4,
    height: 1,
  };
  await page.mouse.move(600, 20);
  const shown = await page.screenshot({ clip });
  const hide = await page.addStyleTag({
    content: '.admin-sidebar nav::before, .admin-sidebar nav::after { visibility: hidden !important; }',
  });
  const hidden = await page.screenshot({ clip });
  await hide.evaluate((element) => (element as HTMLElement).remove());

  return page.evaluate(
    async (pictures) => {
      const [one, two] = await Promise.all(
        pictures.map(async (data) => {
          const image = new Image();
          image.src = `data:image/png;base64,${data}`;
          await image.decode();
          const context = document.createElement('canvas').getContext('2d')!;
          context.drawImage(image, 0, 0);
          const [r, g, b] = Array.from(
            context.getImageData(1, 0, 1, 1).data.slice(0, 3),
            (channel) => {
              const value = channel / 255;
              return value <= 0.04045
                ? value / 12.92
                : ((value + 0.055) / 1.055) ** 2.4;
            },
          );
          return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
        }),
      );
      return (Math.max(one!, two!) + 0.05) / (Math.min(one!, two!) + 0.05);
    },
    [shown.toString('base64'), hidden.toString('base64')],
  );
}

/** How much of a link lies under the bands at the edges of the list. */
async function coveredByTheBand(link: Locator): Promise<number> {
  return link.evaluate((element) => {
    const list = element.closest('nav')!;
    const edge = list.getBoundingClientRect();
    const box = element.getBoundingClientRect();
    const band = (side: '::before' | '::after') =>
      Number.parseFloat(getComputedStyle(list, side).height) || 0;
    return Math.max(
      0,
      edge.top + band('::before') - box.top,
      box.bottom - (edge.bottom - band('::after')),
    );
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
    expect(await page.evaluate(() => window.scrollY)).toBe(60);
  }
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
    const shadow = (edge: 'before' | 'after') =>
      list.evaluate(
        (element, edge) => getComputedStyle(element, `::${edge}`).height,
        edge,
      );
    const expectButtons = async () => {
      await expectInSight(menuButton(page), 'the menu button');
      await expectInSight(signOut(page), 'Sign out');
      await expectInSight(appearance(page), 'Appearance');
    };

    await expectButtons();
    await expect.poll(() => shadow('after')).toBe('14px');
    expect(await shadow('before')).toBe('auto');

    await list.hover();
    await page.mouse.wheel(0, 2000);
    await expectInSight(links(page).last(), 'the last link');
    await expectButtons();
    await expect.poll(() => shadow('after')).toBe('auto');
    expect(await shadow('before')).toBe('14px');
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
      expect(await cueContrast(page, 'bottom')).toBeGreaterThanOrEqual(3);

      const list = ownerMenu(page).locator('nav');
      await list.evaluate((element) => element.scrollTo(0, 999));
      await expect
        .poll(() => cueContrast(page, 'top'))
        .toBeGreaterThanOrEqual(3);
      expect(await cueContrast(page, 'bottom')).toBe(1);
    });
  }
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
      await expect
        .poll(() => coveredByTheBand(current), {
          message: `pixels of the current page under the band, ${state}`,
        })
        // The end of the list can stop on a part of a pixel.
        .toBeLessThan(1);
    }
  });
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
