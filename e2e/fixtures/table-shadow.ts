import { expect, type Locator } from '@playwright/test';

/**
 * The shadow is a pseudo-element, so it has no box of its own to ask for. This
 * photographs the 14px strip left of the cut edge with and without it: at the
 * heading, the first row and the last row, the pictures must differ.
 */
export async function expectCutEdgeShadow(table: Locator): Promise<void> {
  const page = table.page();
  const region = table.locator('xpath=..');
  await expect(region).toHaveClass(/is-cut/);
  await region.evaluate((node) => node.scrollIntoView({ block: 'center' }));

  const strips = await region.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const fixed = node.querySelector('tbody .is-fixed');
    const edge = fixed ? fixed.getBoundingClientRect().left : box.right;
    const top = (part: string) =>
      node.querySelector(part)!.getBoundingClientRect().top + 4;
    const last = node.querySelector('tbody tr:last-child')!;
    const height = 12;
    return [
      top('thead tr'),
      top('tbody tr'),
      last.getBoundingClientRect().bottom - height - 4,
    ].map((y) => ({
      x: edge - 14,
      y: y + window.scrollY,
      width: 14,
      height,
    }));
  });
  const photograph = () =>
    Promise.all(
      strips.map((clip) =>
        page.screenshot({ clip, fullPage: true, animations: 'disabled' }),
      ),
    );

  const shown = await photograph();
  const style = await page.addStyleTag({
    content: '.ui-table-frame::after, .is-fixed::after { visibility: hidden !important; }',
  });
  const hidden = await photograph();
  await style.evaluate((node) => (node as Element).remove());

  for (const [index, place] of ['heading', 'first row', 'last row'].entries()) {
    expect(
      shown[index]!.equals(hidden[index]!),
      `no shadow at the ${place}`,
    ).toBe(false);
  }
}
