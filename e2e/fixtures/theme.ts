import { expect, type Page } from '@playwright/test';

export const THEMES = ['light', 'dark'] as const;
export type Theme = (typeof THEMES)[number];

/** Store the choice before the page opens, as a returning device has it. */
export async function rememberTheme(
  page: Page,
  choice: Theme | 'automatic',
): Promise<void> {
  await page.addInitScript(
    (value) => window.localStorage.setItem('ucm.theme.v1', value),
    choice,
  );
}

/** Change an open page the way another tab does. */
export async function showTheme(page: Page, theme: Theme): Promise<void> {
  await page.evaluate((value) => {
    window.localStorage.setItem('ucm.theme.v1', value);
    window.dispatchEvent(new StorageEvent('storage', { key: 'ucm.theme.v1' }));
  }, theme);
  await expectTheme(page, theme);
}

export async function expectTheme(page: Page, theme: Theme): Promise<void> {
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
}

/**
 * Everything on the screen that is too faint, as readable lines: text under
 * 4.5:1, and icons, control edges and field edges under 3:1. With a window
 * open, only the window counts. Colours are mixed down as they are drawn, so
 * tints and see-through layers are right.
 *
 * WCAG leaves disabled controls out. Here their words still need 3:1, because a
 * locked button must be readable.
 */
export async function faintParts(
  page: Page,
  { edges = true }: { edges?: boolean } = {},
): Promise<string[]> {
  return page.evaluate((edges) => {
    type Colour = [number, number, number, number];
    const context = document
      .createElement('canvas')
      .getContext('2d', { willReadFrequently: true })!;
    const cache = new Map<string, Colour>();
    const read = (colour: string): Colour => {
      const known = cache.get(colour);
      if (known) return known;
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = 'transparent';
      context.fillStyle = colour;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
      const value: Colour = [r!, g!, b!, a! / 255];
      cache.set(colour, value);
      return value;
    };
    const over = (front: Colour, back: Colour, opacity = 1): Colour => {
      const a = front[3] * opacity;
      return [0, 1, 2]
        .map((i) => front[i]! * a + back[i]! * (1 - a))
        .concat(1) as Colour;
    };
    const luminance = (colour: Colour) => {
      const [r, g, b] = colour.slice(0, 3).map((channel) => {
        const value = channel / 255;
        return value <= 0.04045
          ? value / 12.92
          : ((value + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const ratio = (one: Colour, two: Colour) => {
      const [light, dark] = [luminance(one), luminance(two)].sort(
        (a, b) => b - a,
      );
      return (light! + 0.05) / (dark! + 0.05);
    };
    /** The fill under an element, with its own fill on top. */
    const fillAt = (element: Element | null): Colour => {
      if (!element)
        return read(
          getComputedStyle(document.documentElement).colorScheme === 'dark'
            ? '#121212'
            : '#fff',
        );
      const own = read(getComputedStyle(element).backgroundColor);
      return own[3] >= 0.999 ? own : over(own, fillAt(element.parentElement));
    };
    const opacityOf = (element: Element | null): number =>
      element
        ? Number(getComputedStyle(element).opacity) *
          opacityOf(element.parentElement)
        : 1;
    const isSeen = (element: Element) => {
      const box = element.getBoundingClientRect();
      return (
        box.width > 1 &&
        box.height > 1 &&
        element.checkVisibility({ visibilityProperty: true }) &&
        !element.closest('.staff-skip-link:not(:focus)') &&
        // A menu link that does not fit whole is hidden: owner-menu.spec.ts.
        !element.closest('.admin-sidebar nav [data-cut]:not(.admin-nav-group)')
      );
    };
    const name = (element: Element) =>
      `${element.tagName.toLowerCase()}.${element.getAttribute('class') ?? ''}`.slice(
        0,
        60,
      );
    const found = new Set<string>();
    const report = (
      kind: string,
      element: Element,
      value: number,
      least: number,
      text = '',
    ) => {
      // A hair of rounding is not a fault.
      if (value < least - 0.02)
        found.add(
          `${kind} ${value.toFixed(2)} < ${least}: ${name(element)} ${text}`.trim(),
        );
    };
    const root =
      [...document.querySelectorAll('.ui-dialog')].at(-1) ?? document.body;

    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = walker.currentNode.textContent!.trim();
      const parent = walker.currentNode.parentElement!;
      if (
        !text ||
        !isSeen(parent) ||
        parent.closest('svg, script, style, option')
      )
        continue;
      const fill = fillAt(parent);
      const ink = over(
        read(getComputedStyle(parent).color),
        fill,
        opacityOf(parent),
      );
      const isOff = parent.closest(
        ':disabled, [aria-disabled="true"], label:has(:disabled), input:disabled + *',
      );
      report(
        'text',
        parent,
        ratio(ink, fill),
        isOff ? 3 : 4.5,
        `"${text.slice(0, 40)}"`,
      );
    }

    for (const field of root.querySelectorAll('input, select, textarea')) {
      if (!isSeen(field) || getComputedStyle(field).opacity === '0') continue;
      const isBox = /^(checkbox|radio)$/.test(field.getAttribute('type') ?? '');
      if (isBox) continue;
      const fill = fillAt(field);
      const least = field.matches(':disabled') ? 3 : 4.5;
      report(
        'value',
        field,
        ratio(over(read(getComputedStyle(field).color), fill), fill),
        least,
      );
      if (
        field.matches(':placeholder-shown') &&
        field.getAttribute('placeholder')
      )
        report(
          'placeholder',
          field,
          ratio(
            over(read(getComputedStyle(field, '::placeholder').color), fill),
            fill,
          ),
          4.5,
        );
    }

    for (const shape of root.querySelectorAll(
      'svg :is(path, circle, rect, line, polyline, polygon, ellipse)',
    )) {
      if (
        !isSeen(shape.closest('svg')!) ||
        shape.closest(':disabled, [aria-disabled="true"], label:has(:disabled)')
      )
        continue;
      const fill = fillAt(shape.closest('svg')!.parentElement);
      const style = getComputedStyle(shape);
      if (
        style.visibility === 'hidden' ||
        shape.matches('.level-drawing-inside')
      )
        continue;
      const paints = [style.stroke, style.fill].filter(
        (paint) => paint !== 'none',
      );
      if (paints.length === 0) continue;
      const best = Math.max(
        ...paints.map((paint) =>
          ratio(over(read(paint), fill, opacityOf(shape)), fill),
        ),
      );
      report('icon', shape.closest('svg')!, best, 3);
    }

    if (edges) {
      for (const control of root.querySelectorAll(
        'button, input, select, textarea, a.ui-button, .ui-amount, .ui-search, [role="switch"], :is(input[type="radio"], input[type="checkbox"]) + :is(span, label)',
      )) {
        const style = getComputedStyle(control);
        if (
          !isSeen(control) ||
          control.matches(
            ':disabled, :disabled + *, :has(> :disabled), [aria-disabled="true"]',
          ) ||
          Number.parseFloat(style.borderBottomWidth) === 0 ||
          style.opacity === '0' ||
          /none|hidden/.test(style.borderBottomStyle) ||
          read(style.borderBottomColor)[3] === 0
        )
          continue;
        const around = fillAt(control.parentElement);
        const edge = ratio(over(read(style.borderBottomColor), around), around);
        const body = ratio(fillAt(control), around);
        report(
          'edge',
          control,
          Math.max(edge, body),
          3,
          (control.textContent ?? '').trim().slice(0, 30),
        );
      }
    }
    return [...found].sort();
  }, edges);
}
