import type { Locator, Page } from '@playwright/test';

/** Finds an item by its name and picks the one row that starts with it. */
export async function chooseItem(
  scope: Page | Locator,
  name: string,
): Promise<void> {
  const field = scope.getByRole('combobox', { name: 'Item' });
  await field.click();
  await field.fill(name);
  const start = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  await scope
    .getByRole('option')
    .filter({ hasText: new RegExp(`^${start}`) })
    .click();
}
