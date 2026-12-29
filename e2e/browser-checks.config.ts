import { defineConfig, devices, type ViewportSize } from '@playwright/test';
import everyTest from './playwright.config';

/**
 * The tests tagged @browsers, in Chrome's and in Safari's engine, on the shop's
 * iPad Air held sideways. Every pull request runs them: see README.md.
 */
const IPAD_AIR: ViewportSize = { width: 1180, height: 734 };

const onTheIpad = { viewport: IPAD_AIR, hasTouch: true };

export default defineConfig({
  ...everyTest,
  grep: /@browsers/,
  use: { ...everyTest.use, trace: 'retain-on-failure' },
  projects: [
    {
      name: 'chromium',
      metadata: { till: IPAD_AIR },
      use: { ...devices['Desktop Chrome'], ...onTheIpad },
    },
    {
      name: 'webkit',
      metadata: { till: IPAD_AIR },
      use: { ...devices['Desktop Safari'], ...onTheIpad },
    },
  ],
});
