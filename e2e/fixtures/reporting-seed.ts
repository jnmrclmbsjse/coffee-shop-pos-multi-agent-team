import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Seeding support for the owner-reporting e2e suite (story #80, QA task #87).
 *
 * The capture workflows that would normally create trading days, tender rows,
 * tips, cash counts and cash expenses are explicitly out of scope for #80
 * (ADR 0004 §6), so these tests seed the database directly through the API
 * package's generated Prisma client — the same mechanism `trading-day.ts`
 * already uses.
 *
 * Reporting reads the whole trading-day table with no tenant or run filter, so
 * "only my rows exist" is the only way to make the assertions deterministic.
 * `resetTradingDays()` therefore clears every trading day, sale, payment, line,
 * cash count and cash expense before each seeded scenario. That is safe in v1:
 * nothing outside this suite writes those tables yet (there is no capture UI),
 * and the catalog/inventory/staff rows other specs rely on are left untouched.
 */

const REPO_ROOT = resolve(__dirname, '../..');
const API_DIR = resolve(REPO_ROOT, 'apps/api');

function databaseUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;

  const env = readFileSync(resolve(REPO_ROOT, '.env'), 'utf8');
  const match = /^DATABASE_URL\s*=\s*"?([^"\n]+)"?/m.exec(env);
  if (!match) throw new Error('DATABASE_URL not found in environment or .env');

  return match[1];
}

/**
 * Run a script against the API package's Prisma client. `apps/api` is the cwd
 * because `@prisma/client` is not hoisted to the repo root. Whatever the script
 * writes to stdout is returned verbatim.
 */
export function runPrisma(body: string): string {
  const script = `
    const { PrismaClient } = require('@prisma/client');
    const prisma = new PrismaClient();
    (async () => {
      ${body}
      await prisma.$disconnect();
    })().catch(async (error) => {
      console.error(error);
      try { await prisma.$disconnect(); } catch {}
      process.exit(1);
    });
  `;

  return execFileSync('node', ['-e', script], {
    cwd: API_DIR,
    env: { ...process.env, DATABASE_URL: databaseUrl() },
    stdio: 'pipe',
  })
    .toString()
    .trim();
}

// ---- shop-date helpers ------------------------------------------------------

/** The current shop date (Asia/Manila, per #80) as `YYYY-MM-DD`. */
export function shopToday(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? '';
  return `${value('year')}-${value('month')}-${value('day')}`;
}

/** Shift an ISO date by whole calendar days. */
export function isoShift(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.split('-').map(Number);
  const shifted = new Date(Date.UTC(year!, month! - 1, day! + days));
  return shifted.toISOString().slice(0, 10);
}

/** Render an ISO date the way the reporting UI's short format does. */
export function shortDate(isoDate: string): string {
  const [year, month, day] = isoDate.split('-').map(Number);
  return new Intl.DateTimeFormat('en-PH', {
    month: 'short',
    day: 'numeric',
    timeZone: 'Asia/Manila',
  }).format(new Date(Date.UTC(year!, month! - 1, day!)));
}

/** Render an ISO date the way every admin page does: `27 Dec 2026`. */
export function adminDate(isoDate: string): string {
  const [year, month, day] = isoDate.split('-').map(Number);
  const name = new Date(Date.UTC(year!, month! - 1, day!)).toLocaleString(
    'en-US',
    { month: 'short', timeZone: 'UTC' },
  );
  return `${day} ${name} ${year}`;
}

/** Render an ISO date the way the dashboard's long business-date label does. */
export function longDate(isoDate: string): string {
  const [year, month, day] = isoDate.split('-').map(Number);
  return new Intl.DateTimeFormat('en-PH', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'Asia/Manila',
  }).format(new Date(Date.UTC(year!, month! - 1, day!)));
}

// ---- reset ------------------------------------------------------------------

/**
 * Remove every trading day and every record that hangs off one. Sales are
 * deleted newest-correction-first because `Sale.correctsSaleId` is
 * `onDelete: Restrict`.
 *
 * Every trading-day child is `onDelete: Restrict`, so the order here is load
 * bearing: `day_closing_lines` before `day_closings`, and `day_closings` before
 * `cash_counts` (a closing restricts its count). `cash_expenses` was dropped by
 * the `20260731000000_add_business_day_close_foundation` migration and replaced
 * by `cash_movements`; the old name lingered here and made this reset throw
 * `42P01`, which failed the reporting, order-history and catalog specs before
 * they ran an assertion.
 */
export function resetTradingDays(): void {
  runPrisma(`
    await prisma.$executeRawUnsafe('DELETE FROM sale_payments');
    await prisma.$executeRawUnsafe('DELETE FROM sale_lines');
    await prisma.$executeRawUnsafe('DELETE FROM sales WHERE corrects_sale_id IS NOT NULL');
    await prisma.$executeRawUnsafe('DELETE FROM sales');
    await prisma.$executeRawUnsafe('DELETE FROM day_closing_lines');
    await prisma.$executeRawUnsafe('DELETE FROM day_closings');
    await prisma.$executeRawUnsafe('DELETE FROM cash_counts');
    await prisma.$executeRawUnsafe('DELETE FROM cash_movements');
    await prisma.$executeRawUnsafe('DELETE FROM trading_days');
  `);
}

// ---- reference rows ---------------------------------------------------------

/**
 * A staff member id to attribute opens, closes and counts to. Reuses one if the
 * database already has staff (the dev database persists between runs);
 * otherwise creates one, so the suite also works against a freshly seeded DB.
 */
export function ensureStaffMemberId(): string {
  return runPrisma(`
    const existing = await prisma.staffMember.findFirst({ select: { id: true } });
    const id = existing
      ? existing.id
      : (await prisma.staffMember.create({
          data: { displayName: 'QA Reporting Staff ${Date.now()}' },
        })).id;
    process.stdout.write(id);
  `);
}

export interface SeededVariant {
  productName: string;
  variantId: string;
  variantName: string;
}

/**
 * Create the base products the reporting assertions rank and combine. `Alpha`
 * deliberately gets two variants so "all variants of a base product are
 * combined into one row" is actually exercised.
 */
export function seedReportingCatalog(tag: string): Record<string, SeededVariant> {
  const names = {
    alpha: `QA Alpha ${tag}`,
    beta: `QA Beta ${tag}`,
    gamma: `QA Gamma ${tag}`,
    delta: `QA Delta ${tag}`,
    epsilon: `QA Epsilon ${tag}`,
    zeta: `QA Zeta ${tag}`,
  };

  const raw = runPrisma(`
    const names = ${JSON.stringify(names)};
    const category = await prisma.category.create({
      data: { name: 'QA Reporting ${tag}', sortWeight: 990000, active: true },
    });
    const out = {};
    let sku = 0;
    for (const [key, name] of Object.entries(names)) {
      sku += 1;
      const product = await prisma.product.create({
        data: { sku: 'E2E-RPT-${tag}-' + sku, name, categoryId: category.id },
      });
      const variantNames = key === 'alpha' ? ['Small', 'Large'] : ['Regular'];
      let weight = 0;
      for (const variantName of variantNames) {
        weight += 10;
        const variant = await prisma.productVariant.create({
          data: {
            productId: product.id,
            name: variantName,
            priceCents: 10000,
            sortWeight: weight,
          },
        });
        out[key + (variantNames.length > 1 ? variantName : '')] = {
          productName: name,
          variantId: variant.id,
          variantName,
        };
      }
    }
    process.stdout.write(JSON.stringify(out));
  `);

  return JSON.parse(raw) as Record<string, SeededVariant>;
}

/**
 * Create products that intentionally share one visible name. Their returned
 * order is product-id ascending, so the browser can prove the final stable
 * tie-break by assigning distinguishable quantities or revenue to each row.
 */
export function seedSameNameReportingProducts(
  tag: string,
  name: string,
  count: number,
): SeededVariant[] {
  const products = Array.from({ length: count }, () => ({
    productId: randomUUID(),
    variantId: randomUUID(),
  })).sort((left, right) => left.productId.localeCompare(right.productId));
  const raw = runPrisma(`
    const fixture = ${JSON.stringify({ tag, name, products })};
    const category = await prisma.category.create({
      data: { name: 'QA Same-name ' + fixture.tag, sortWeight: 990001, active: true },
    });
    const out = [];
    let sku = 0;
    for (const item of fixture.products) {
      sku += 1;
      const product = await prisma.product.create({
        data: {
          id: item.productId,
          sku: 'E2E-RPT-TIE-' + fixture.tag + '-' + sku,
          name: fixture.name,
          categoryId: category.id,
        },
      });
      const variant = await prisma.productVariant.create({
        data: {
          id: item.variantId,
          productId: product.id,
          name: 'Regular',
          priceCents: 10000,
          sortWeight: 10,
        },
      });
      out.push({
        productName: product.name,
        variantId: variant.id,
        variantName: variant.name,
      });
    }
    process.stdout.write(JSON.stringify(out));
  `);

  return JSON.parse(raw) as SeededVariant[];
}

// ---- trading days -----------------------------------------------------------

export interface SeedLine {
  variant: SeededVariant;
  quantity: number;
  unitPriceCents: number;
  lineGrossCents?: number;
  discountKind?: 'NONE' | 'PWD' | 'SENIOR';
  preferences?: Array<'SWEETER' | 'STRONGER' | 'LESS_SWEET' | 'LESS_ICE'>;
  preferenceNote?: string | null;
  discountCents?: number;
  lineTotalCents: number;
}

export interface SeedSale {
  id?: string;
  cashier?: {
    staffMemberId: string;
    nameSnapshot: string;
  } | null;
  kind?: 'PURCHASE' | 'VOID';
  correctsSaleId?: string | null;
  status?: 'PARKED' | 'COMPLETED';
  customerName?: string | null;
  serviceType?: 'DINE_IN' | 'TAKE_OUT';
  discountCents?: number;
  cashCents?: number;
  onlineCents?: number;
  cashTipCents?: number;
  cashReceivedCents?: number | null;
  changeOwedCents?: number;
  changeSettledAt?: string | null;
  completedAt?: string | null;
  voidReason?: string | null;
  lines?: SeedLine[];
}

export interface SeedTradingDay {
  id?: string;
  businessDate: string;
  /** ISO timestamp override for deterministic same-date ordering tests. */
  openedAt?: string;
  status: 'OPEN' | 'CLOSED';
  openingFloatCents: number;
  sales?: SeedSale[];
  /** Ordered oldest first; the reporting read model uses the latest. */
  cashCounts?: number[];
  cashExpenses?: number[];
}

/**
 * Insert one trading day with its sales, tender rows, lines, cash counts and
 * cash expenses. Returns the ids of the created sales, keyed by their index, so
 * a later day can record a correction against an earlier day's sale.
 */
export function seedTradingDay(
  day: SeedTradingDay,
  staffMemberId: string,
): { id: string; saleIds: string[] } {
  const id = day.id ?? randomUUID();
  const sales = (day.sales ?? []).map((sale) => ({
    id: sale.id ?? randomUUID(),
    clientGeneratedId: randomUUID(),
    cashier: sale.cashier ?? null,
    kind: sale.kind ?? 'PURCHASE',
    correctsSaleId: sale.correctsSaleId ?? null,
    status: sale.status ?? 'COMPLETED',
    customerName: sale.customerName ?? null,
    serviceType: sale.serviceType ?? 'TAKE_OUT',
    discountCents: sale.discountCents ?? 0,
    cashCents: sale.cashCents ?? 0,
    onlineCents: sale.onlineCents ?? 0,
    cashTipCents: sale.cashTipCents ?? 0,
    cashReceivedCents: sale.cashReceivedCents ?? null,
    changeOwedCents: sale.changeOwedCents ?? 0,
    changeSettledAt: sale.changeSettledAt ?? null,
    completedAt: sale.completedAt ?? null,
    voidReason: sale.voidReason ?? null,
    lines: sale.lines ?? [],
  }));

  const payload = {
    tradingDay: {
      id,
      businessDate: day.businessDate,
      openedAt: day.openedAt ?? null,
      status: day.status,
      openingFloatCents: day.openingFloatCents,
      staffMemberId,
      closed: day.status === 'CLOSED',
    },
    sales,
    cashCounts: day.cashCounts ?? [],
    cashExpenses: day.cashExpenses ?? [],
  };

  runPrisma(`
    const fixture = ${JSON.stringify(payload)};
    const businessDate = new Date(fixture.tradingDay.businessDate + 'T00:00:00.000Z');
    await prisma.tradingDay.create({
      data: {
        id: fixture.tradingDay.id,
        locationId: null,
        businessDate,
        status: fixture.tradingDay.status,
        openedAt: fixture.tradingDay.openedAt
          ? new Date(fixture.tradingDay.openedAt)
          : new Date(businessDate.getTime() + 1 * 3600000),
        closedAt: fixture.tradingDay.closed
          ? new Date(businessDate.getTime() + 12 * 3600000)
          : null,
        openingFloatCents: fixture.tradingDay.openingFloatCents,
        openedByStaffMemberId: fixture.tradingDay.staffMemberId,
        closedByStaffMemberId: fixture.tradingDay.closed
          ? fixture.tradingDay.staffMemberId
          : null,
      },
    });

    let offset = 0;
    for (const sale of fixture.sales) {
      offset += 1;
      const total = sale.cashCents + sale.onlineCents;
      const payments = [];
      if (sale.cashCents !== 0) {
        payments.push({ method: 'CASH', amountCents: sale.cashCents });
      }
      if (sale.onlineCents !== 0) {
        payments.push({ method: 'ONLINE', amountCents: sale.onlineCents });
      }
      await prisma.sale.create({
        data: {
          id: sale.id,
          clientGeneratedId: sale.clientGeneratedId,
          locationId: null,
          tradingDayId: fixture.tradingDay.id,
          cashierStaffMemberId: sale.cashier?.staffMemberId ?? null,
          cashierNameSnapshot: sale.cashier?.nameSnapshot ?? null,
          kind: sale.kind,
          correctsSaleId: sale.correctsSaleId,
          dayOrderNumber: offset,
          status: sale.status,
          customerName: sale.customerName,
          serviceType: sale.serviceType,
          subtotalCents: total + sale.discountCents,
          discountCents: sale.discountCents,
          taxCents: 0,
          totalCents: total,
          cashTipCents: sale.cashTipCents,
          cashReceivedCents: sale.cashReceivedCents,
          changeOwedCents: sale.changeOwedCents,
          changeSettledAt: sale.changeSettledAt
            ? new Date(sale.changeSettledAt)
            : null,
          completedAt: sale.completedAt
            ? new Date(sale.completedAt)
            : (sale.status === 'COMPLETED' && sale.kind === 'PURCHASE'
              ? new Date(businessDate.getTime() + (2 + offset) * 3600000)
              : null),
          voidReason: sale.voidReason,
          recordedAt: new Date(businessDate.getTime() + (2 + offset) * 3600000),
          payments: { create: payments },
          lines: {
            create: sale.lines.map((line) => ({
              productVariantId: line.variant.variantId,
              quantity: line.quantity,
              unitPriceCents: line.unitPriceCents,
              lineGrossCents: line.lineGrossCents ?? line.lineTotalCents,
              discountKind: line.discountKind ?? 'NONE',
              preferences: line.preferences ?? [],
              preferenceNote: line.preferenceNote ?? null,
              discountCents: line.discountCents ?? 0,
              // Required with no default since story #197's order-capture
              // schema. These fixtures predate the free-upsize promotion, so
              // every seeded line is an ineligible, un-upsized one.
              freeUpsizeEligible: false,
              lineTotalCents: line.lineTotalCents,
              productNameSnapshot: line.variant.productName,
              variantNameSnapshot: line.variant.variantName,
            })),
          },
        },
      });
    }

    let countOffset = 0;
    for (const countedCents of fixture.cashCounts) {
      countOffset += 1;
      await prisma.cashCount.create({
        data: {
          tradingDayId: fixture.tradingDay.id,
          countedCents,
          countedAt: new Date(businessDate.getTime() + (12 + countOffset) * 3600000),
          countedByStaffMemberId: fixture.tradingDay.staffMemberId,
        },
      });
    }

    // CashExpense was replaced by CashMovement (kind EXPENSE) in #154.
    for (const amountCents of fixture.cashExpenses) {
      await prisma.cashMovement.create({
        data: {
          tradingDayId: fixture.tradingDay.id,
          kind: 'EXPENSE',
          amountCents,
          description: 'QA seeded expense',
          recordedAt: new Date(businessDate.getTime() + 5 * 3600000),
        },
      });
    }
  `);

  return { id, saleIds: sales.map((sale) => sale.id) };
}

export interface ExpenseReportFixture {
  from: string;
  to: string;
  locationId: string;
  staffMemberId: string;
  tradingDayIds: string[];
  movementIds: string[];
  expectedTotalCents: number;
}

export function seedExpenseReportFixture(runTag: string): ExpenseReportFixture {
  const locationId = randomUUID();
  const staffMemberId = randomUUID();
  const firstDayId = randomUUID();
  const secondDayId = randomUUID();
  const movementIds = Array.from({ length: 6 }, () => randomUUID());
  const from = '2099-12-30';
  const to = '2099-12-31';
  const payload = {
    runTag,
    locationId,
    staffMemberId,
    firstDayId,
    secondDayId,
    movementIds,
    from,
    to,
  };

  runPrisma(`
    const fixture = ${JSON.stringify(payload)};
    await prisma.$transaction(async (tx) => {
      await tx.location.create({
        data: { id: fixture.locationId, name: 'Expense report ' + fixture.runTag },
      });
      await tx.staffMember.create({
        data: {
          id: fixture.staffMemberId,
          locationId: fixture.locationId,
          displayName: 'Expense Reporter ' + fixture.runTag,
        },
      });
      const firstDate = new Date(fixture.from + 'T00:00:00.000Z');
      const secondDate = new Date(fixture.to + 'T00:00:00.000Z');
      await tx.tradingDay.createMany({
        data: [
          {
            id: fixture.firstDayId,
            locationId: fixture.locationId,
            businessDate: firstDate,
            status: 'CLOSED',
            openedAt: new Date(firstDate.getTime() + 3600000),
            closedAt: new Date(firstDate.getTime() + 12 * 3600000),
            openingFloatCents: 0,
            openedByStaffMemberId: fixture.staffMemberId,
            closedByStaffMemberId: fixture.staffMemberId,
          },
          {
            id: fixture.secondDayId,
            locationId: fixture.locationId,
            businessDate: secondDate,
            status: 'CLOSED',
            openedAt: new Date(secondDate.getTime() + 3600000),
            closedAt: new Date(secondDate.getTime() + 12 * 3600000),
            openingFloatCents: 0,
            openedByStaffMemberId: fixture.staffMemberId,
            closedByStaffMemberId: fixture.staffMemberId,
          },
        ],
      });
      const name = 'Expense Reporter ' + fixture.runTag;
      await tx.cashMovement.create({
        data: {
          id: fixture.movementIds[0], tradingDayId: fixture.firstDayId,
          kind: 'EXPENSE', amountCents: 5000, description: 'Original cup cost',
          category: 'Supplies', recordedByStaffMemberId: fixture.staffMemberId,
          recordedByNameSnapshot: name,
          recordedAt: new Date(firstDate.getTime() + 5 * 3600000),
        },
      });
      await tx.cashMovement.create({
        data: {
          id: fixture.movementIds[1], tradingDayId: fixture.firstDayId,
          amendsCashMovementId: fixture.movementIds[0], kind: 'EXPENSE',
          amountCents: 8000, description: 'Corrected cup cost', category: 'Supplies',
          recordedByStaffMemberId: fixture.staffMemberId,
          recordedByNameSnapshot: name,
          recordedAt: new Date(firstDate.getTime() + 6 * 3600000),
        },
      });
      await tx.cashMovement.create({
        data: {
          id: fixture.movementIds[2], tradingDayId: fixture.firstDayId,
          kind: 'EXPENSE', amountCents: 2000, description: 'Courier fee',
          category: null, recordedByStaffMemberId: fixture.staffMemberId,
          recordedByNameSnapshot: name,
          recordedAt: new Date(firstDate.getTime() + 7 * 3600000),
        },
      });
      await tx.cashMovement.create({
        data: {
          id: fixture.movementIds[3], tradingDayId: fixture.secondDayId,
          kind: 'EXPENSE', amountCents: 3000, description: 'Water delivery',
          category: 'Utilities', recordedByStaffMemberId: fixture.staffMemberId,
          recordedByNameSnapshot: name,
          recordedAt: new Date(secondDate.getTime() + 4 * 3600000),
        },
      });
      await tx.cashMovement.create({
        data: {
          id: fixture.movementIds[4], tradingDayId: fixture.secondDayId,
          kind: 'EXPENSE', amountCents: 4000, description: 'Wrongly filed payout',
          category: 'Other', recordedByStaffMemberId: fixture.staffMemberId,
          recordedByNameSnapshot: name,
          recordedAt: new Date(secondDate.getTime() + 5 * 3600000),
        },
      });
      await tx.cashMovement.create({
        data: {
          id: fixture.movementIds[5], tradingDayId: fixture.secondDayId,
          amendsCashMovementId: fixture.movementIds[4], kind: 'CASH_OUT',
          amountCents: 4500, description: 'Corrected payout kind',
          recordedByStaffMemberId: fixture.staffMemberId,
          recordedByNameSnapshot: name,
          recordedAt: new Date(secondDate.getTime() + 6 * 3600000),
        },
      });
    });
  `);

  return {
    from,
    to,
    locationId,
    staffMemberId,
    tradingDayIds: [firstDayId, secondDayId],
    movementIds,
    expectedTotalCents: 13_000,
  };
}

export function cleanupExpenseReportFixture(
  fixture: ExpenseReportFixture | undefined,
): void {
  if (!fixture) return;

  runPrisma(`
    const fixture = ${JSON.stringify(fixture)};
    await prisma.$transaction(async (tx) => {
      await tx.cashMovement.deleteMany({
        where: {
          id: { in: fixture.movementIds },
          amendsCashMovementId: { not: null },
        },
      });
      await tx.cashMovement.deleteMany({
        where: { id: { in: fixture.movementIds } },
      });
      await tx.tradingDay.deleteMany({
        where: { id: { in: fixture.tradingDayIds } },
      });
      await tx.staffMember.deleteMany({
        where: { id: fixture.staffMemberId },
      });
      await tx.location.deleteMany({
        where: { id: fixture.locationId },
      });
    });
  `);
}
