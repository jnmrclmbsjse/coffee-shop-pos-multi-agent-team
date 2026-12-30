import { createServer, request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test, type Page, type Route } from '@playwright/test';
import {
  openBusinessDayDirect,
  resetBusinessDayWorld,
  seedDrinkVariant,
  seedPackagingItems,
  seedStaffMembers,
  type SeededStaff,
} from './fixtures/business-day';
import { expectMenu, menuButton, MENU_WIDTH } from './fixtures/owner-menu';
import { posMenuButton } from './fixtures/pos-menu';
import { shopToday } from './fixtures/reporting-seed';
import { lookFirst } from './fixtures/tap-guard';

const ADMIN_USERNAME = process.env.E2E_ADMIN_USERNAME ?? 'admin';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? 'replace-before-seeding';
const STAFF_USERNAME = process.env.E2E_STAFF_USERNAME ?? 'staff';
const STAFF_PASSWORD = process.env.E2E_STAFF_PASSWORD ?? 'replace-before-seeding';
const API = process.env.E2E_API_URL ?? 'http://localhost:3000';

const SIZES = [
  { width: 1180, height: 820 },
  { width: 820, height: 1180 },
  { width: 1440, height: 900 },
];
/** The limit of 10 seconds, and some time for a busy machine. */
const AFTER_THE_LIMIT = { timeout: 16_000 };

let staff: Record<string, SeededStaff>;

test.describe.configure({ mode: 'serial', timeout: 90_000 });

test.beforeAll(() => {
  // The order page needs something to sell, also on a new database.
  const tag = `STALLED-${Date.now()}`;
  const { cup, lid } = seedPackagingItems(tag, {
    cup: { name: `QA Cup ${tag}`, unit: 'pcs' },
    lid: { name: `QA Lid ${tag}`, unit: 'pcs' },
  });
  seedDrinkVariant(tag, cup!.id, lid!.id);
  staff = seedStaffMembers({
    lead: { displayName: `QA Stalled Lead ${Date.now()}`, isActive: true },
  });
});

/** The wifi is on, and nothing answers. Call what it returns to end that. */
async function stall(page: Page, path = '/**') {
  const never = () => undefined;
  await page.route(`${API}${path}`, never);
  return () => page.unroute(`${API}${path}`, never);
}

async function signInAsStaff(page: Page) {
  await page.goto('/staff/sign-in');
  await page.getByRole('button', { name: 'Use Username and Password' }).click();
  await page.locator('#staff-username').fill(STAFF_USERNAME);
  await page.locator('#staff-password').fill(STAFF_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(posMenuButton(page)).toBeVisible();
}

async function signInAsAdmin(page: Page) {
  await page.goto('/sign-in');
  await page.getByLabel('Username').fill(ADMIN_USERNAME);
  await page.getByLabel('Password', { exact: true }).fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('link', { name: 'Categories' })).toBeVisible();
}

const dayContext = (page: Page) => page.getByLabel('Business day context');

function boxes(page: Page) {
  return page.locator('.staff-inventory-shell button:visible').evaluateAll((all) =>
    all.map((one) => {
      const { x, y, width, height } = one.getBoundingClientRect();
      return [one.textContent, x, y, width, height].join(' ');
    }),
  );
}

test('the POS says that there is no connection, moves nothing, and recovers', async ({ page }) => {
  resetBusinessDayWorld();
  openBusinessDayDirect({
    businessDate: shopToday(),
    dayType: 'NORMAL',
    openingFloatCents: 50_000,
    openedByStaffMemberId: staff.lead!.id,
  });
  await signInAsStaff(page);
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await page.goto('/pos/order');
    await expect(dayContext(page)).toContainText('Normal day');
    await expect(page.getByRole('button', { name: /₱/ }).first()).toBeVisible();
    await page.waitForLoadState('networkidle');
    const before = await boxes(page);

    const recover = await stall(page);
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(dayContext(page).getByText('No connection')).toBeVisible(AFTER_THE_LIMIT);
    await page.waitForTimeout(1_000);
    const isCut = await dayContext(page).locator('p').evaluate((text) => {
      const own = text.getBoundingClientRect();
      const row = text.closest('header')!.getBoundingClientRect();
      const others = Array.from(text.closest('header')!.querySelectorAll('button'));
      return (
        own.top < row.top || own.bottom > row.bottom ||
        others.some((button) => {
          const box = button.getBoundingClientRect();
          return (
            box.left < own.right && box.right > own.left &&
            box.top < own.bottom && box.bottom > own.top
          );
        })
      );
    });
    expect(isCut, `the notice at ${size.width}px`).toBe(false);
    expect(await boxes(page), `at ${size.width}px`).toEqual(before);

    await recover();
    await expect(dayContext(page).getByText('Normal day')).toBeVisible({ timeout: 20_000 });
  }
});

test('a tap on the order gets a message after one limit, and Try again adds it once', async ({ page }) => {
  await signInAsStaff(page);
  await page.goto('/pos/order');
  const size = page.locator('.take-order-page').getByRole('button', { name: /₱/ }).first();
  await size.click();
  const charge = page.getByRole('button', { name: /^Charge/ });
  await expect(charge).toBeEnabled();
  const before = await charge.textContent();

  const recover = await stall(page);
  await page.getByRole('button', { name: /^Increase/ }).click();
  await expect(page.getByText('No reply from the shop system.')).toBeVisible(AFTER_THE_LIMIT);
  await recover();
  await lookFirst(page);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('No reply from the shop system.')).toHaveCount(0);
  await expect(charge).toBeEnabled();
  await expect(charge).not.toHaveText(before!);
  await expect(page.getByRole('button', { name: /^Decrease/ })).toBeEnabled();
});

test('the start screen offers Try again and opens by itself', async ({ page }) => {
  await signInAsAdmin(page);
  const recover = await stall(page);
  await page.goto('/catalog/categories');
  await expect(page.getByText('Checking administrator access…')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'No connection' })).toBeVisible(AFTER_THE_LIMIT);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('button', { name: 'Trying again…' })).toBeVisible();
  await recover();
  await expect(page.getByRole('heading', { name: 'Categories', level: 1 })).toBeVisible(
    { timeout: 20_000 },
  );
});

/**
 * Passes a request to the API and stalls the reply. `route.fetch` cannot do
 * this: it gives the browser the session cookie by itself.
 */
async function startStallingProxy(stopsHalfWay: boolean) {
  let replies = 0;
  const server = createServer((request, response) => {
    const headers = { ...request.headers };
    delete headers.host;
    const passOn = httpRequest(`${API}${request.url}`, { method: request.method, headers }, (reply) => {
      const chunks: Buffer[] = [];
      reply.on('data', (chunk: Buffer) => chunks.push(chunk));
      reply.on('end', () => {
        const body = Buffer.concat(chunks);
        const send = () => {
          replies += 1;
          response.writeHead(reply.statusCode!, reply.headers);
          if (stopsHalfWay) response.write(body.subarray(0, 5));
          else response.end(body);
        };
        setTimeout(send, stopsHalfWay ? 0 : 12_000);
      });
    });
    request.pipe(passOn);
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://localhost:${port}`,
    replies: () => replies,
    stop: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

for (const stopsHalfWay of [false, true]) {
  const what = stopsHalfWay ? 'whose answer stops half way' : 'that is answered too late';
  test(`a sign-in ${what} says so and leaves nobody signed in`, async ({ page }) => {
    const proxy = await startStallingProxy(stopsHalfWay);
    try {
      await page.goto('/sign-in');
      await page.getByLabel('Username').fill(ADMIN_USERNAME);
      await page.getByLabel('Password', { exact: true }).fill(ADMIN_PASSWORD);
      await page.route(`${API}/auth/login`, (route) =>
        route.continue({ url: `${proxy.url}/auth/login` }),
      );
      await page.getByRole('button', { name: 'Sign in' }).click();
      await expect(page.getByText('Could not reach the shop system.')).toBeVisible(AFTER_THE_LIMIT);
      await expect.poll(proxy.replies, { timeout: 10_000 }).toBe(1);
      await page.unroute(`${API}/auth/login`);
      await page.goto('/catalog/categories');
      await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
    } finally {
      proxy.stop();
    }
  });
}

/** Buttons, the page title and the title of a window, with the page at its top. */
async function expectNothingCovered(page: Page) {
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await page.evaluate(() => window.scrollTo(0, 0));
    const covered = await page.locator('.connection-banner').evaluate((element) => {
      const area = element.getBoundingClientRect();
      return Array.from(
        document.querySelectorAll<HTMLElement>('button, a, input, select, h1, .ui-dialog h2'),
      )
        .filter((one) => {
          const box = one.getBoundingClientRect();
          const isOnTop = one.contains(
            document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2),
          );
          return (
            isOnTop && box.x < area.right && box.right > area.x &&
            box.y < area.bottom && box.bottom > area.y
          );
        })
        .map((one) => one.textContent);
    });
    expect(covered, `at ${size.width}px`).toEqual([]);
  }
}

test('a slow save without a save ID is sent once, and the notice lets taps through', async ({ page }) => {
  await signInAsAdmin(page);
  await page.goto('/catalog/categories');
  await expect(page.getByRole('heading', { name: 'Categories', level: 1 })).toBeVisible();
  const held: Route[] = [];
  await page.route(`${API}/catalog/categories`, (route) =>
    route.request().method() === 'POST' ? void held.push(route) : route.continue(),
  );
  await page.getByRole('button', { name: 'Create category' }).click();
  await page.locator('#category-name').fill(`QA Slow ${Date.now()}`);
  await page.getByRole('button', { name: 'Save category' }).click();

  const notice = page.locator('.connection-banner');
  await expect(notice).toContainText('Do not save again yet', AFTER_THE_LIMIT);
  expect(held).toHaveLength(1);
  await expectNothingCovered(page);
  await held[0]!.continue();
  await expect(notice).toBeEmpty({ timeout: 10_000 });
});

test('the notice covers no button and no title, also over a tall window', async ({ page }) => {
  await signInAsAdmin(page);
  await page.route(`${API}/**`, (route) =>
    route.request().method() === 'GET' ? route.continue() : undefined,
  );
  const notice = page.locator('.connection-banner');

  await page.goto('/staff');
  await page.getByRole('switch', { name: new RegExp(staff.lead!.displayName) }).click();
  await expect(notice).toContainText('Still saving', AFTER_THE_LIMIT);
  await expectNothingCovered(page);

  for (const state of ['closed', 'open'] as const) {
    await menuButton(page).click();
    await expectMenu(page, state);
    expect((await notice.boundingBox())!.x, `the menu is ${state}`).toBe(MENU_WIDTH[state] + 8);
    await expectNothingCovered(page);
  }

  await page.goto('/staff');
  await page.getByRole('button', { name: `More actions for ${staff.lead!.displayName}` }).click();
  await page.getByRole('menuitem', { name: 'Employment details' }).click();
  await page.getByLabel(/^Employment type/).selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Save employment details' }).click();
  await expect(notice).toContainText('Still saving', AFTER_THE_LIMIT);
  await expectNothingCovered(page);
});

test('a save shows "Saving…" in place, and the window does not move', async ({ page }) => {
  await signInAsAdmin(page);
  await page.goto('/staff');
  await page.getByRole('button', { name: 'Add staff' }).click();
  await page.getByRole('textbox', { name: 'Name' }).fill('QA Held Save');
  let release: () => void = () => undefined;
  await page.route(`${API}/staff`, async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    await new Promise<void>((resolve) => (release = resolve));
    await route.abort();
  });
  const window = page.getByRole('dialog');
  const save = window.getByRole('button', { name: 'Add staff', exact: true });
  const before = [await window.boundingBox(), await save.boundingBox()];

  await save.click();
  await expect(save.getByText('Saving…')).toBeVisible();
  expect([await window.boundingBox(), await save.boundingBox()]).toEqual(before);
  await expect(window.locator('[aria-live]').filter({ hasText: 'Saving…' })).toHaveCount(1);

  release();
  await expect(window.getByRole('alert')).toContainText('We could not confirm');
  await expect(save.getByText('Saving…')).toHaveCount(0);
});

test('a page that breaks keeps the menu', async ({ page }) => {
  await signInAsStaff(page);
  await page.route(`${API}/inventory/restock`, (route) =>
    route.fulfill({
      json: {
        hasCount: true,
        selectedCountRecordedAt: null,
        rows: [
          { itemName: { broken: true }, par: null, parLevel: null, refill: null, buy: null },
        ],
      },
      headers: {
        'access-control-allow-origin': new URL(page.url()).origin,
        'access-control-allow-credentials': 'true',
      },
    }),
  );
  await page.goto('/pos/restock');
  await expect(page.getByRole('heading', { name: 'This page could not be shown' })).toBeVisible();
  await expect(page.getByText(/undefined|TypeError/)).toHaveCount(0);
  await expect(posMenuButton(page)).toBeEnabled();
  await page.getByRole('link', { name: 'Go to Take Order' }).click();
  await expect(page).toHaveURL(/\/pos\/order$/);
  await expect(page.getByRole('heading', { name: 'This page could not be shown' })).toHaveCount(0);
});

test('a withdrawal whose reply is lost is stored once, and the page does not say "not saved"', async ({ page }) => {
  await signInAsAdmin(page);
  await page.goto('/journal');
  const note = `QA lost reply ${Date.now()}`;
  await page.getByRole('button', { name: 'Record withdrawal' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/^Amount/).fill('1');
  await dialog.getByLabel('Note (optional)').fill(note);
  let sent = 0;
  await page.route(`${API}/journal/ledgers/*/withdrawals`, async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    sent += 1;
    await route.fetch();
    return route.abort();
  });
  await dialog.getByRole('button', { name: 'Save withdrawal' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Withdrawal not confirmed');
  await expect(dialog.getByRole('alert')).not.toContainText(/not saved|try again/i);
  expect(sent).toBe(1);

  await page.reload();
  const row = page.getByRole('row').filter({ hasText: note });
  await expect(row).toHaveCount(1);
  await row.getByRole('button', { name: /^Delete/ }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete withdrawal' }).click();
  await expect(row).toHaveCount(0);
});
