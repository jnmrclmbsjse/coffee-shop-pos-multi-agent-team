import type { Locator } from '@playwright/test';

/**
 * WCAG contrast of an element's own text on its own fill, as drawn. With
 * 'edge': its border against the surface it stands on.
 */
export async function contrast(
  target: Locator,
  part?: '::placeholder' | 'edge',
): Promise<number> {
  return target.evaluate((element, part) => {
    const context = document.createElement('canvas').getContext('2d')!;
    const luminance = (colour: string) => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = colour;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b] = Array.from(
        context.getImageData(0, 0, 1, 1).data.slice(0, 3),
        (channel) => {
          const value = channel / 255;
          return value <= 0.04045
            ? value / 12.92
            : ((value + 0.055) / 1.055) ** 2.4;
        },
      );
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const surfaceBehind = () => {
      let behind = element.parentElement!;
      const isClear = () =>
        /^(transparent|rgba\(0, 0, 0, 0\))$/.test(
          getComputedStyle(behind).backgroundColor,
        );
      while (isClear()) behind = behind.parentElement!;
      return getComputedStyle(behind).backgroundColor;
    };
    const style = getComputedStyle(element);
    const [front, back] =
      part === 'edge'
        ? [style.borderTopColor, surfaceBehind()]
        : [
            part ? getComputedStyle(element, part).color : style.color,
            style.backgroundColor,
          ];
    const [light, dark] = [luminance(front), luminance(back)].sort((first, second) => second - first);
    return (light! + 0.05) / (dark! + 0.05);
  }, part);
}
