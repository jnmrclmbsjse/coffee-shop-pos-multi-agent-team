import type { TestInfo, ViewportSize } from '@playwright/test';

/**
 * 1024 × 768 unless the project names a till of its own in `metadata`. A
 * `test.use` in a file wins over the project's viewport, so the file must ask.
 */
export async function tillViewport(
  // Playwright reads the names of the fixtures from this pattern.
  // eslint-disable-next-line no-empty-pattern
  {}: object,
  use: (viewport: ViewportSize) => Promise<void>,
  testInfo: TestInfo,
): Promise<void> {
  const till = testInfo.project.metadata.till as ViewportSize | undefined;
  await use(till ?? { width: 1024, height: 768 });
}
