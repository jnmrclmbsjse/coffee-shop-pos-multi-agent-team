import { expect, type Locator, type Page } from '@playwright/test';

export const MENU_STATES = ['open', 'closed'] as const;
export type MenuState = (typeof MENU_STATES)[number];
export const MENU_WIDTH = { open: 228, closed: 88 } as const;

/** Store the choice before the page opens, as a returning device has it. */
export async function rememberMenu(page: Page, state: MenuState): Promise<void> {
  await page.addInitScript(
    (value) => window.localStorage.setItem('ucm.admin-menu.v1', value),
    state,
  );
}

export function ownerMenu(page: Page): Locator {
  return page.locator('.admin-sidebar');
}

export function menuButton(page: Page): Locator {
  return page.getByRole('button', { name: 'Full menu', exact: true });
}

export async function expectMenu(page: Page, state: MenuState): Promise<void> {
  await expect(menuButton(page)).toHaveAttribute(
    'aria-expanded',
    String(state === 'open'),
  );
  await expect
    .poll(async () => (await ownerMenu(page).boundingBox())?.width)
    .toBe(MENU_WIDTH[state]);
}
