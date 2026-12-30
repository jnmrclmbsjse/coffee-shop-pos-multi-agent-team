import type { Page } from '@playwright/test';

/**
 * A person looks at a window or a message before the next press. The app ignores
 * presses in the first 700 ms after one opens (apps/web/src/ui/tap-guard.ts), and
 * a test is faster than that. Call this after the window or message is there.
 */
export async function lookFirst(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 750))),
      ),
  );
}
