import { expect, type Locator, type Page } from '@playwright/test';

/** Shows the levels as pictures. The switch must stay under the finger. */
export async function switchToPictures(page: Page): Promise<void> {
  const toggle = page.locator('.level-view-switch');
  // Brings it clear of the header, so that the tap itself does not scroll.
  await toggle.getByText('Pictures', { exact: true }).hover();
  const before = await toggle.boundingBox();
  expect(before).not.toBeNull();
  await toggle.getByText('Pictures', { exact: true }).click();
  await expectPictures(page);
  await expect(page.locator('.level-choice .level-drawing').first()).toBeVisible();
  expect(await toggle.boundingBox()).toEqual(before);
}

export async function expectPictures(page: Page): Promise<void> {
  await expect(
    page.getByRole('radio', { name: 'Pictures', exact: true }),
  ).toBeChecked();
}

/** Taps a level. The page must stay where it is. */
export async function chooseLevel(row: Locator, name: string | RegExp): Promise<void> {
  const radio = row.getByRole('radio', { name, exact: true });
  const id = await radio.getAttribute('id');
  const label = row.locator(`label[for="${id}"]`);
  // Low on the screen, where the browser would like to scroll for the focus.
  await label.evaluate((element) => element.scrollIntoView({ block: 'end' }));
  const before = (await label.boundingBox())!;
  // A tap at the place. Safari scrolls by whole pixels, so a part of a pixel can
  // be cut off here, and click() would first scroll by one pixel.
  await row
    .page()
    .mouse.click(before.x + before.width / 2, before.y + before.height / 2);
  await expect(radio).toBeChecked();
  expect(await label.boundingBox()).toEqual(before);
}
