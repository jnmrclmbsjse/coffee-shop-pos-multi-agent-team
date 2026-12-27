import { expect, type Locator, type Page } from '@playwright/test';

export function posMenuButton(page: Page): Locator {
  return page.getByRole('button', { name: 'Menu', exact: true });
}

export function posMenu(page: Page): Locator {
  return page.getByRole('dialog', { name: 'Menu', exact: true });
}

export async function openPosMenu(page: Page): Promise<Locator> {
  const menu = posMenu(page);
  if (!(await menu.isVisible())) await posMenuButton(page).click();
  await expect(menu).toBeVisible();
  return menu;
}

export async function closePosMenu(page: Page): Promise<void> {
  await posMenu(page).getByRole('button', { name: 'Close', exact: true }).click();
  await expect(posMenu(page)).toHaveCount(0);
}

/** Go to a POS screen the way staff do. */
export async function choosePosScreen(page: Page, label: string): Promise<void> {
  const menu = await openPosMenu(page);
  await menu.getByRole('link', { name: label, exact: true }).click();
  await expect(menu).toHaveCount(0);
}

/** Who is signed in is at the foot of the menu. Leaves the menu closed. */
export async function expectSignedInAs(page: Page, name: string): Promise<void> {
  const menu = await openPosMenu(page);
  await expect(menu.getByText(`Signed in as ${name}`)).toBeVisible();
  await closePosMenu(page);
}

/** `Sun 27 Dec`, as the header row shows the business date. */
export function headerDay(isoDate: string): string {
  const [weekday, day, month] = new Date(`${isoDate}T00:00:00Z`)
    .toUTCString()
    .replace(',', '')
    .split(' ');
  return `${weekday} ${Number(day)} ${month}`;
}
