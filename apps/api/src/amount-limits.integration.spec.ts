import { createHash, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import {
  CashMovementKind,
  CountMethod,
  MovementType,
  PaymentMethod,
  Role,
  StockCountPhase,
  TradingDayStatus,
} from '@prisma/client';
import * as argon2 from 'argon2';
import { AppModule } from './app.module';
import { configureApp } from './configure-app';
import { PrismaService } from './prisma/prisma.service';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

jest.setTimeout(60_000);

const PASSWORD = 'correct horse battery staple';
/** ₱1,000,000.00, the most for one amount and for one order. */
const LIMIT = 100_000_000;
/** ₱10,000,000.00, the most into or out of the drawer on one day. */
const DAY_LIMIT = 1_000_000_000;
/** What one entry could be before there was a limit. */
const OLD_LIMIT = 2_147_483_647;

interface Reply {
  status: number;
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}

describeWithDatabase('Limits on amounts and quantities', () => {
  const originalEnvironment = { ...process.env };
  const tag = randomUUID().slice(0, 8);
  const userIds = { admin: randomUUID(), till: randomUUID() };
  const staffId = randomUUID();
  const categoryId = randomUUID();
  const productId = randomUUID();
  const dearestId = randomUUID();
  const cheapId = randomUUID();
  const expenseCategoryId = randomUUID();
  const stockCategoryId = randomUUID();
  const cookies: Record<string, string> = {};
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let url: string;
  let round = 0;
  let dayId: string;

  beforeAll(async () => {
    process.env.JWT_SECRET = 'test-jwt-secret-with-at-least-32-characters';
    prisma = new PrismaService({
      datasources: { db: { url: testDatabaseUrl } },
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({
      logger: false,
    });
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;

    const passwordHash = await argon2.hash(PASSWORD);
    await prisma.user.createMany({
      data: [
        { name: 'admin' as const, role: Role.ADMIN },
        { name: 'till' as const, role: Role.STAFF },
      ].map(({ name, role }) => ({
        id: userIds[name],
        username: `${name}_${tag}`,
        displayName: name,
        passwordHash,
        role,
      })),
    });
    await prisma.staffMember.create({
      data: { id: staffId, displayName: 'Anna', userId: userIds.till },
    });
    await prisma.category.create({
      data: { id: categoryId, name: `Amounts ${tag}`, sortWeight: 999 },
    });
    await prisma.product.create({
      data: {
        id: productId,
        sku: productId,
        name: 'Latte',
        categoryId,
        variants: {
          create: [
            { id: cheapId, name: 'Small', priceCents: 100, sortWeight: 1 },
            { id: dearestId, name: 'Dearest', priceCents: 2_000_000, sortWeight: 2 },
          ],
        },
      },
    });
    await prisma.expenseCategory.create({
      data: { id: expenseCategoryId, name: `Ice ${tag}`, sortWeight: 999 },
    });
    await prisma.stockCategory.create({
      data: { id: stockCategoryId, name: `Amounts ${tag}`, sortWeight: 999 },
    });
    for (const [name, path] of [
      ['admin', '/auth/login'],
      ['till', '/auth/staff/login'],
    ] as const) {
      const signedIn = await fetch(`${url}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: `${name}_${tag}`,
          password: PASSWORD,
          deviceId: tag,
        }),
      });
      expect(signedIn.status).toBe(201);
      cookies[name] = signedIn.headers
        .getSetCookie()
        .map((value) => value.split(';')[0]!)
        .join('; ');
    }
  });

  beforeEach(async () => {
    dayId = await openDay();
  });

  afterEach(async () => {
    const mine = { tradingDay: { openedByStaffMemberId: staffId } };
    await prisma.salePayment.deleteMany({ where: { sale: mine } });
    await prisma.saleLine.deleteMany({ where: { sale: mine } });
    await prisma.sale.deleteMany({
      where: { ...mine, correctsSaleId: { not: null } },
    });
    await prisma.sale.deleteMany({ where: mine });
    await prisma.dayClosingLine.deleteMany({ where: { dayClosing: mine } });
    await prisma.ingredientGuide.deleteMany({ where: { dayClosing: mine } });
    await prisma.dayClosing.deleteMany({ where: mine });
    await prisma.cashCount.deleteMany({ where: mine });
    await prisma.cashMovement.deleteMany({
      where: { ...mine, amendsCashMovementId: { not: null } },
    });
    await prisma.cashMovement.deleteMany({ where: mine });
    await prisma.tradingDay.deleteMany({
      where: { openedByStaffMemberId: staffId },
    });
  });

  afterAll(async () => {
    const items = { categoryId: stockCategoryId };
    await prisma.stockMovement.deleteMany({ where: { inventoryItem: items } });
    await prisma.stockCountLine.deleteMany({ where: { inventoryItem: items } });
    await prisma.stockCount.deleteMany({
      where: { submittedByStaffMemberId: staffId },
    });
    await prisma.inventoryItem.deleteMany({ where: items });
    await prisma.stockCategory.delete({ where: { id: stockCategoryId } });
    const buttons = { name: { endsWith: tag } };
    await prisma.expenseReadyAmount.deleteMany({
      where: { expenseCategory: buttons },
    });
    await prisma.expenseCategory.deleteMany({ where: buttons });
    await prisma.productVariant.deleteMany({ where: { productId } });
    await prisma.product.delete({ where: { id: productId } });
    await prisma.category.delete({ where: { id: categoryId } });
    await prisma.cashierSelection.deleteMany({
      where: { selectedByUserId: userIds.till },
    });
    await prisma.staffMember.delete({ where: { id: staffId } });
    await prisma.user.deleteMany({
      where: { id: { in: Object.values(userIds) } },
    });
    await app.close();
    process.env = originalEnvironment;
  });

  /** Each call takes the next date, so that several days fit in one test. */
  async function openDay(): Promise<string> {
    round += 1;
    const day = await prisma.tradingDay.create({
      data: {
        businessDate: new Date(Date.UTC(2094, 5, round)),
        status: TradingDayStatus.OPEN,
        openedAt: new Date(),
        openingFloatCents: 0,
        openedByStaffMemberId: staffId,
      },
      select: { id: true },
    });
    return day.id;
  }

  async function send(
    method: string,
    path: string,
    body?: unknown,
    as: 'admin' | 'till' = 'till',
  ): Promise<Reply> {
    const response = await fetch(`${url}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', cookie: cookies[as]! },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  }

  const entry = (
    amountCents: number,
    kind: CashMovementKind = CashMovementKind.EXPENSE,
  ) => ({
    clientGeneratedId: randomUUID(),
    kind,
    amountCents,
    description: 'Ice',
    ...(kind === CashMovementKind.EXPENSE ? { expenseCategoryId } : {}),
  });
  const record = (input: object) =>
    send('POST', '/trading-day/cash-movements', input);
  const correct = (id: string, input: object) =>
    send('POST', `/trading-day/cash-movements/${id}/amendments`, input);
  const close = (actualCashCents = 0, clientGeneratedId: string = randomUUID()) =>
    send('POST', '/trading-day/close', {
      clientGeneratedId,
      actualCashCents,
      closedByStaffMemberId: staffId,
    });
  /** A row from before the limits. */
  const oldEntry = (
    amountCents: number,
    kind: CashMovementKind = CashMovementKind.EXPENSE,
  ) =>
    prisma.cashMovement.create({
      data: {
        tradingDayId: dayId,
        kind,
        amountCents,
        description: 'Ice',
        ...(kind === CashMovementKind.EXPENSE
          ? { expenseCategoryId, expenseCategoryNameSnapshot: `Ice ${tag}` }
          : {}),
      },
    });
  const newOrder = async (
    productVariantId = cheapId,
    quantity = 1,
  ): Promise<{ reply: Reply; path: string; linePath: string }> => {
    const clientGeneratedId = randomUUID();
    const reply = await send('POST', '/orders', {
      clientGeneratedId,
      deviceId: tag,
      productVariantId,
      quantity,
    });
    const path = `/orders/${clientGeneratedId}`;
    return { reply, path, linePath: `${path}/lines/${reply.body.lines?.[0].id}` };
  };
  const pay = (
    path: string,
    amountCents: number,
    method: PaymentMethod = PaymentMethod.CASH,
  ) =>
    send('POST', `${path}/complete`, {
      completionId: randomUUID(),
      payments: [{ method, amountCents }],
    });

  const payCash = (path: string, amountCents: number, extra: object) =>
    send('POST', `${path}/complete`, {
      completionId: randomUUID(),
      payments: [{ method: PaymentMethod.CASH, amountCents }],
      ...extra,
    });
  const DAY_REFUSED = {
    status: 409,
    body: { reason: 'DAY_TOTAL_TOO_LARGE' },
  };

  describe('the cash of a day', () => {
    it('can always be closed after the entries that were accepted', async () => {
      await record(entry(OLD_LIMIT));
      await record(entry(OLD_LIMIT));
      expect((await close()).status).toBe(201);
    });

    it('takes an entry of ₱1,000,000.00 and refuses one centavo more', async () => {
      expect((await record(entry(LIMIT))).status).toBe(201);
      for (const amountCents of [LIMIT + 1, OLD_LIMIT + 1]) {
        const reply = await record(entry(amountCents));
        expect(reply.status).toBe(400);
        expect([reply.body.message].flat()).toEqual([
          'The amount can be at most ₱1,000,000.00.',
        ]);
      }
    });

    it.each([
      [CashMovementKind.EXPENSE, 'money out of the drawer'],
      [CashMovementKind.CASH_OUT, 'money out of the drawer'],
      [CashMovementKind.CASH_IN, 'money into the drawer'],
    ])('refuses the %s that makes a day too large', async (kind, what) => {
      await oldEntry(DAY_LIMIT - 1, kind);
      expect(await record(entry(2, kind))).toMatchObject({
        status: 409,
        body: {
          reason: 'DAY_TOTAL_TOO_LARGE',
          message: expect.stringContaining(
            `Not saved. The ${what} on one day can be at most ₱10,000,000.00. If this amount is right`,
          ),
        },
      });
      expect((await record(entry(1, kind))).status).toBe(201);
      expect((await close(LIMIT)).status).toBe(201);
    });

    it('keeps the limit when two tills save at the same moment', async () => {
      await oldEntry(DAY_LIMIT - 1);
      const replies = await Promise.all([record(entry(1)), record(entry(1))]);
      expect(replies.map(({ status }) => status).sort()).toEqual([201, 409]);
    });

    it('refuses a correction that raises an amount over the limit', async () => {
      const saved = await record(entry(100));
      expect(await correct(saved.body.id, entry(LIMIT + 1))).toMatchObject({
        status: 400,
        body: { message: 'The amount can be at most ₱1,000,000.00.' },
      });
      const old = await oldEntry(LIMIT + 100);
      expect(await correct(old.id, entry(LIMIT + 101))).toMatchObject({
        status: 400,
        body: {
          message: 'Enter ₱1,000,000.00 or less, or keep the old amount.',
        },
      });
      expect((await correct(old.id, entry(100))).status).toBe(201);
      await oldEntry(DAY_LIMIT - 200);
      expect((await correct(saved.body.id, entry(101))).status).toBe(409);
      expect((await correct(saved.body.id, entry(99))).status).toBe(201);
    });

    it('explains why a day with old entries cannot close, and closes it after a correction', async () => {
      const first = await oldEntry(OLD_LIMIT);
      const second = await oldEntry(OLD_LIMIT);
      expect(await close()).toMatchObject({
        status: 409,
        body: {
          code: 'DAY_TOTAL_TOO_LARGE',
          message:
            'Not closed. The expenses of this day add up to ₱42,949,672.94, which is too much to save. Open Cash & Expenses and tap Amend beside every wrong amount. Then close the day.',
        },
      });
      expect(
        (await send('GET', '/trading-day/current/closing-summary')).body,
      ).toMatchObject({ cashExpensesCents: 2 * OLD_LIMIT });

      // The words of an entry can change while its amount is still too large.
      const words = await correct(first.id, {
        ...entry(OLD_LIMIT),
        description: 'Ice for the party',
      });
      expect(words.status).toBe(201);
      expect((await correct(words.body.id, entry(5_000))).status).toBe(201);
      expect((await correct(second.id, entry(7_000))).status).toBe(201);
      expect(await close()).toMatchObject({
        status: 201,
        body: { cashExpensesCents: 12_000 },
      });
    });

    describe('an old float that is too large', () => {
      const oldFloat = () =>
        prisma.tradingDay.update({
          where: { id: dayId },
          data: { openingFloatCents: OLD_LIMIT },
        });
      const refusal = async () => {
        const reply = await close();
        expect(reply).toMatchObject({
          status: 409,
          body: { code: 'DAY_TOTAL_TOO_LARGE' },
        });
        return String(reply.body.message);
      };
      /** Does what the text says, and nothing else. */
      const follow = async (text: string) => {
        const amountCents = Math.round(
          Number(/ enter (\S+) with the reason/.exec(text)![1]) * 100,
        );
        const times = Number(/Do this (\d+) times/.exec(text)?.[1] ?? 1);
        for (let taken = 0; taken < times; taken += 1) {
          const reply = await record(
            entry(amountCents, CashMovementKind.CASH_OUT),
          );
          expect(reply.status).toBe(201);
        }
      };

      it('closes after the one entry that the text asks for', async () => {
        await oldFloat();
        await record(entry(12_900, CashMovementKind.CASH_IN));
        const text = await refusal();
        expect(text).toBe(
          'Not closed. The expected cash of this day is ₱21,474,965.47, which is too much to save. If the float was typed wrong, open Cash & Expenses, tap Take cash from drawer, and enter 1000000 with the reason "Wrong float". Then close the day. The rest shows as short.',
        );
        await follow(text);
        expect((await close()).status).toBe(201);
      });

      it('says how many entries a full day of money in needs', async () => {
        await oldFloat();
        await oldEntry(DAY_LIMIT, CashMovementKind.CASH_IN);
        const text = await refusal();
        expect(text).toContain(
          'enter 1000000 with the reason "Wrong float". Do this 10 times. Then close the day.',
        );
        await follow(text);
        expect((await close()).status).toBe(201);
      });

      it('never asks for more than the money out of the day can take', async () => {
        await oldFloat();
        await oldEntry(DAY_LIMIT, CashMovementKind.CASH_IN);
        await oldEntry(49_999_999);
        const first = await refusal();
        expect(first).toContain('Do this 9 times.');
        await follow(first);
        const second = await refusal();
        expect(second).toContain('enter 500000.01 with the reason');
        await follow(second);
        expect((await close()).status).toBe(201);
      });

      it('asks for a correction when the float is not the cause', async () => {
        const old = await oldEntry(OLD_LIMIT, CashMovementKind.CASH_IN);
        await prisma.tradingDay.update({
          where: { id: dayId },
          data: { openingFloatCents: 100 },
        });
        expect(await refusal()).toContain(
          'Open Cash & Expenses and tap Amend beside every wrong amount.',
        );
        await correct(old.id, entry(100, CashMovementKind.CASH_IN));
        expect((await close()).status).toBe(201);
      });
    });

    it('answers a repeated entry that is over the limit', async () => {
      const input = entry(OLD_LIMIT);
      await prisma.cashMovement.create({
        data: {
          id: input.clientGeneratedId,
          tradingDayId: dayId,
          kind: input.kind,
          amountCents: input.amountCents,
          description: input.description,
          expenseCategoryId,
          expenseCategoryNameSnapshot: `Ice ${tag}`,
        },
      });
      expect(await record(input)).toMatchObject({
        status: 201,
        body: { id: input.clientGeneratedId, amountCents: OLD_LIMIT },
      });
    });

    it('takes a counted drawer of ₱1,000,000.00 and refuses one centavo more', async () => {
      for (const tooMuch of [LIMIT + 1, OLD_LIMIT + 1]) {
        const reply = await close(tooMuch);
        expect(reply.status).toBe(400);
        expect([reply.body.message].flat()).toEqual([
          'The cash counted can be at most ₱1,000,000.00.',
        ]);
      }
      const id = randomUUID();
      expect((await close(LIMIT, id)).status).toBe(201);
      // A repeat gets the closing that was saved.
      expect(await close(OLD_LIMIT, id)).toMatchObject({
        status: 201,
        body: { id, actualCashCents: LIMIT },
      });
    });

    it('takes a float of ₱1,000,000.00 and refuses one centavo more', async () => {
      await prisma.tradingDay.delete({ where: { id: dayId } });
      const open = (openingFloatCents: number) =>
        send('POST', '/trading-day/open', {
          dayType: 'NORMAL',
          openingFloatCents,
          openedByStaffMemberId: staffId,
        });
      expect(await open(LIMIT + 1)).toMatchObject({
        status: 400,
        body: { message: ['The float can be at most ₱1,000,000.00.'] },
      });
      expect((await open(LIMIT)).status).toBe(201);
    });
  });

  describe('orders', () => {
    it('takes 500 of one item in one line and refuses one more', async () => {
      const { path, linePath, reply } = await newOrder(cheapId, 499);
      expect(reply.status).toBe(201);
      const requestId = randomUUID();
      const plusOne = () => send('POST', `${linePath}/increment`, { requestId });
      expect(await plusOne()).toMatchObject({
        status: 201,
        body: { lines: [{ quantity: 500 }] },
      });
      const refused = {
        status: 400,
        body: {
          message:
            'One line can have at most 500 of an item. Make another order for the rest.',
        },
      };
      expect(await send('POST', `${linePath}/increment`, {})).toMatchObject(
        refused,
      );
      // The same item merges into its line.
      expect(
        await send('POST', `${path}/lines`, {
          productVariantId: cheapId,
          quantity: 1,
        }),
      ).toMatchObject(refused);
      // The tap that was saved gets its answer again.
      expect(await plusOne()).toMatchObject({
        status: 201,
        body: { lines: [{ quantity: 500 }] },
      });
    });

    it('takes items for ₱1,000,000.00 and refuses more', async () => {
      const { path, linePath, reply } = await newOrder(dearestId, 50);
      expect(reply).toMatchObject({ status: 201, body: { totalCents: LIMIT } });
      const refused = {
        status: 400,
        body: {
          message:
            'The items of one order can be at most ₱1,000,000.00. Make another order for the rest.',
        },
      };
      expect((await newOrder(dearestId, 51)).reply).toMatchObject(refused);
      expect(
        await send('POST', `${path}/lines`, { productVariantId: cheapId }),
      ).toMatchObject(refused);
      expect(await send('POST', `${linePath}/increment`, {})).toMatchObject(
        refused,
      );
      expect(await send('PATCH', linePath, { quantity: 51 })).toMatchObject(
        refused,
      );
      expect((await send('GET', path)).body).toMatchObject({
        totalCents: LIMIT,
        lines: [{ quantity: 50 }],
      });
    });

    it('lets an older order that is too large get smaller', async () => {
      const { reply, linePath } = await newOrder(dearestId, 50);
      const amounts = { quantity: 600, lineGrossCents: 1_200_000_000 };
      await prisma.saleLine.update({
        where: { id: reply.body.lines[0].id },
        data: { ...amounts, lineTotalCents: amounts.lineGrossCents },
      });
      await prisma.sale.update({
        where: { id: reply.body.id },
        data: { subtotalCents: 1_200_000_000, totalCents: 1_200_000_000 },
      });
      expect((await send('POST', `${linePath}/increment`, {})).status).toBe(400);
      expect(await send('POST', `${linePath}/decrement`, {})).toMatchObject({
        status: 201,
        body: { lines: [{ quantity: 599 }] },
      });
      expect(await send('PATCH', linePath, { quantity: 50 })).toMatchObject({
        status: 200,
        body: { totalCents: LIMIT },
      });
    });

    it.each([
      [PaymentMethod.CASH, CashMovementKind.CASH_IN, 'The money into the drawer on one day'],
      [PaymentMethod.ONLINE, null, 'The online sales of one day'],
    ])('refuses a %s payment that makes a day too large', async (method, kind, what) => {
      const fits = await newOrder(cheapId, 1);
      const tooMuch = await newOrder(cheapId, 2);
      if (kind) await oldEntry(DAY_LIMIT - 100, kind);
      else {
        const earlier = await newOrder(cheapId, 1);
        await pay(earlier.path, 100, method);
        await prisma.salePayment.updateMany({
          where: { saleId: earlier.reply.body.id },
          data: { amountCents: DAY_LIMIT - 100 },
        });
      }
      expect(await pay(tooMuch.path, 200, method)).toMatchObject({
        status: 409,
        body: {
          reason: 'DAY_TOTAL_TOO_LARGE',
          message: expect.stringContaining(
            `${what} can be at most ₱10,000,000.00.`,
          ),
        },
      });
      expect((await pay(fits.path, 100, method)).status).toBe(201);
    });

    it('keeps the limit when two tills take a payment at the same moment', async () => {
      await oldEntry(DAY_LIMIT - 100, CashMovementKind.CASH_IN);
      const [one, two] = [await newOrder(), await newOrder()];
      const replies = await Promise.all([pay(one.path, 100), pay(two.path, 100)]);
      expect(replies.map(({ status }) => status).sort()).toEqual([201, 409]);
    });

    it('waits for another till that has the day', async () => {
      const { path } = await newOrder();
      let isPaid = false;
      const paying = await prisma.$transaction(async (otherTill) => {
        const [{ pid }] = await otherTill.$queryRaw<[{ pid: number }]>`
          SELECT pg_backend_pid() AS pid FROM trading_days
          WHERE id = ${dayId}::uuid FOR SHARE`;
        const reply = pay(path, 100).finally(() => {
          isPaid = true;
        });
        const waits = async () => {
          const [{ count }] = await prisma.$queryRaw<[{ count: bigint }]>`
            SELECT count(*) FROM pg_stat_activity
            WHERE ${pid} = ANY (pg_blocking_pids(pid))`;
          return count > 0n;
        };
        while (!isPaid && !(await waits())) {
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        expect(isPaid).toBe(false);
        return { reply };
      }, { timeout: 30_000 });
      expect((await paying.reply).status).toBe(201);
    });

    it.each([
      ['tip', { cashTipCents: 1 }],
      ['change still owed', { cashReceivedCents: 101, changeOwedCents: 1 }],
    ])('counts the %s of a payment', async (_what, extra) => {
      await oldEntry(DAY_LIMIT - 100, CashMovementKind.CASH_IN);
      const { path } = await newOrder();
      expect(await payCash(path, 100, extra)).toMatchObject(DAY_REFUSED);
      expect((await pay(path, 100)).status).toBe(201);
    });

    describe('a void', () => {
      const earlierOrder = async (extra: object = {}) => {
        const { path } = await newOrder();
        expect((await payCash(path, 100, extra)).status).toBe(201);
        expect((await close()).status).toBe(201);
        dayId = await openDay();
        return path;
      };
      const voidOrder = (path: string, clientGeneratedId = randomUUID()) =>
        send(
          'POST',
          `${path}/void`,
          {
            clientGeneratedId,
            deviceId: tag,
            voidReason: 'Wrong order',
          },
          'admin',
        );

      it('of the same day takes no change out of a drawer that is full', async () => {
        const { path } = await newOrder();
        const change = { cashReceivedCents: 150, changeOwedCents: 50 };
        expect((await payCash(path, 100, change)).status).toBe(201);
        await oldEntry(DAY_LIMIT);
        expect(await voidOrder(path)).toMatchObject({
          status: 201,
          body: { changeReturnedCents: 50, cashBack: { totalCents: 150 } },
        });
      });

      it.each([
        ['the payment', 100, {}],
        ['the payment and its tip', 150, { cashTipCents: 50 }],
        [
          'the payment and its owed change',
          150,
          { cashReceivedCents: 150, changeOwedCents: 50 },
        ],
      ])('counts %s of a void as money out', async (_what, cash, extra) => {
        const path = await earlierOrder(extra);
        const full = await oldEntry(DAY_LIMIT - cash + 1);
        expect(await voidOrder(path)).toMatchObject(DAY_REFUSED);
        // Exactly full, so nothing is counted twice.
        await correct(full.id, entry(DAY_LIMIT - cash));
        expect((await voidOrder(path)).status).toBe(201);
        expect(
          (await send('GET', '/trading-day/current/closing-summary')).body
            .expectedCashCents,
        ).toBe(-DAY_LIMIT);
      });

      it('hands back what the limit counted, also when the void is sent again', async () => {
        const path = await earlierOrder({
          cashTipCents: 20,
          cashReceivedCents: 170,
          changeOwedCents: 50,
        });
        const full = await oldEntry(DAY_LIMIT - 169);
        const voidId = randomUUID();
        expect(await voidOrder(path, voidId)).toMatchObject(DAY_REFUSED);
        expect((await send('GET', path)).body.changeSettledAt).toBeNull();

        await correct(full.id, entry(DAY_LIMIT - 170));
        // The second time the day is full, but the void is there already.
        for (let sends = 0; sends < 2; sends += 1) {
          expect(await voidOrder(path, voidId)).toMatchObject({
            status: 201,
            body: {
              changeReturnedCents: 50,
              cashBack: {
                cashPaymentCents: 100,
                cashTipCents: 20,
                owedChangeCents: 50,
                totalCents: 170,
              },
            },
          });
        }
      });

      it('does not count change that was handed over before the void', async () => {
        const path = await earlierOrder({
          cashReceivedCents: 150,
          changeOwedCents: 50,
        });
        expect((await send('POST', `${path}/change-settlement`)).status).toBe(201);
        // 50 went out with the change, and 100 is left for the refund.
        await oldEntry(DAY_LIMIT - 150);
        expect(await voidOrder(path)).toMatchObject({
          status: 201,
          body: { changeReturnedCents: 0, cashBack: { totalCents: 100 } },
        });
      });

      it('counts the change that is handed over', async () => {
        const path = await earlierOrder({
          cashReceivedCents: 150,
          changeOwedCents: 50,
        });
        const full = await oldEntry(DAY_LIMIT - 49);
        const settle = () => send('POST', `${path}/change-settlement`);
        expect(await settle()).toMatchObject(DAY_REFUSED);
        await correct(full.id, entry(DAY_LIMIT - 50));
        expect((await settle()).status).toBe(201);
      });
    });
  });

  describe('the ready amounts of an expense button', () => {
    const button = (amountCents: number) => ({
      clientGeneratedId: randomUUID(),
      name: `Gas ${randomUUID().slice(0, 4)} ${tag}`,
      readyAmounts: [{ label: null, amountCents }],
    });

    it('can be ₱1,000,000.00 and not more', async () => {
      const saved = await send('POST', '/expense-categories', button(LIMIT), 'admin');
      expect(saved.status).toBe(201);
      const refused = {
        status: 400,
        body: { message: 'A ready amount can be at most ₱1,000,000.00.' },
      };
      expect(
        await send('POST', '/expense-categories', button(LIMIT + 1), 'admin'),
      ).toMatchObject(refused);
      expect(
        await send(
          'PATCH',
          `/expense-categories/${saved.body.id}`,
          { readyAmounts: button(LIMIT + 1).readyAmounts },
          'admin',
        ),
      ).toMatchObject(refused);
    });

    it('answers a repeated save that is over the limit', async () => {
      const input = button(OLD_LIMIT);
      const { id } = await prisma.expenseCategory.create({
        data: {
          name: input.name,
          sortWeight: 1_000,
          readyAmounts: { create: [{ amountCents: OLD_LIMIT, sortWeight: 1 }] },
        },
      });
      await prisma.clientRequest.create({
        data: {
          id: input.clientGeneratedId,
          operation: 'expense-category.create',
          recordId: id,
          contentHash: createHash('sha256')
            .update(
              JSON.stringify({
                name: input.name,
                readyAmounts: input.readyAmounts,
              }),
            )
            .digest('hex'),
        },
      });
      expect(
        await send('POST', '/expense-categories', input, 'admin'),
      ).toMatchObject({ status: 201, body: { id } });
    });
  });

  it('closes a day whose cups add up to more than can be saved', async () => {
    const day = await prisma.tradingDay.findUniqueOrThrow({
      where: { id: dayId },
    });
    const cup = await prisma.inventoryItem.create({
      data: {
        sku: `CUP-${tag}`,
        name: 'Cup',
        categoryId: stockCategoryId,
        unit: 'pcs',
        countMethod: CountMethod.QUANTITY,
        reconciled: true,
      },
    });
    const at = (minutes: number) =>
      new Date(day.openedAt.getTime() + minutes * 60_000);
    const count = (phase: StockCountPhase, recordedAt: Date) =>
      prisma.stockCount.create({
        data: {
          businessDate: day.businessDate,
          phase,
          submittedByStaffMemberId: staffId,
          submittedByNameSnapshot: 'Anna',
          recordedAt,
          cutOffAt: recordedAt,
          lines: {
            create: {
              inventoryItemId: cup.id,
              quantity: 10,
              storageQuarters: 0,
              storageByPack: false,
              openOneMeasured: false,
            },
          },
        },
      });
    await count(StockCountPhase.OPEN, at(-10));
    await prisma.stockMovement.createMany({
      data: [1, 2, 3].map((minute) => ({
        businessDate: day.businessDate,
        inventoryItemId: cup.id,
        type: MovementType.DELIVERY,
        quantity: 1_000_000_000,
        recordedAt: at(-minute),
      })),
    });
    await count(StockCountPhase.CLOSE, at(0));

    const closed = await close();
    expect(closed.status).toBe(201);
    expect(
      await prisma.dayClosingLine.findMany({
        where: { dayClosingId: closed.body.id, inventoryItemId: cup.id },
        select: { expectedQty: true, actualQty: true, varianceQty: true },
      }),
    ).toEqual([{ expectedQty: null, actualQty: 10, varianceQty: null }]);
  });
});
