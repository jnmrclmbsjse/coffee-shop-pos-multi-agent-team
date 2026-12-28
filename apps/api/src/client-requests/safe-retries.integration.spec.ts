import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { DayType, Role, TradingDayStatus } from '@prisma/client';
import * as argon2 from 'argon2';
import { AppModule } from '../app.module';
import { configureApp } from '../configure-app';
import { PrismaService } from '../prisma/prisma.service';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

const PASSWORD = 'correct horse battery staple';
const PRICE = 15_000;
const CLOSED_DATES = ['2097-03-01', '2097-03-02', '2097-03-03'];

interface Reply {
  status: number;
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}

/**
 * Sends each save the way a till does when it retries: the same request twice,
 * one after the other and at the same moment, through the running API.
 */
describeWithDatabase('Repeating a save through the running API', () => {
  const originalEnvironment = { ...process.env };
  const tag = randomUUID().slice(0, 8);
  const userId = randomUUID();
  const staffId = randomUUID();
  const otherStaffId = randomUUID();
  const openDayId = randomUUID();
  const closedDayIds = CLOSED_DATES.map(() => randomUUID());
  const categoryId = randomUUID();
  const productId = randomUUID();
  const latteId = randomUUID();
  const mochaId = randomUUID();
  const ledgerId = randomUUID();
  const otherLedgerId = randomUUID();
  const expenseCategoryIds = [randomUUID(), randomUUID()];
  const usedRequestIds: string[] = [];
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let url: string;
  let cookie: string;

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

    await prisma.user.create({
      data: {
        id: userId,
        username: `retry_${tag}`,
        displayName: `Retry ${tag}`,
        passwordHash: await argon2.hash(PASSWORD),
        role: Role.ADMIN,
      },
    });
    await prisma.staffMember.createMany({
      data: [
        { id: staffId, displayName: `Retry staff ${tag}` },
        { id: otherStaffId, displayName: `Retry other staff ${tag}` },
      ],
    });
    await prisma.tradingDay.createMany({
      data: [
        {
          id: openDayId,
          businessDate: new Date('2097-03-04T00:00:00.000Z'),
          status: TradingDayStatus.OPEN,
          dayType: DayType.NORMAL,
          openedAt: new Date('2097-03-04T00:00:00.000Z'),
          openingFloatCents: 0,
          openedByStaffMemberId: staffId,
        },
        ...CLOSED_DATES.map((date, index) => ({
          id: closedDayIds[index]!,
          businessDate: new Date(`${date}T00:00:00.000Z`),
          status: TradingDayStatus.CLOSED,
          dayType: DayType.NORMAL,
          openedAt: new Date(`${date}T00:00:00.000Z`),
          closedAt: new Date(`${date}T12:00:00.000Z`),
          openingFloatCents: 0,
          openedByStaffMemberId: staffId,
          closedByStaffMemberId: staffId,
        })),
      ],
    });
    await prisma.cashCount.createMany({
      data: closedDayIds.map((tradingDayId) => ({
        tradingDayId,
        countedCents: 0,
        countedByStaffMemberId: staffId,
      })),
    });
    await prisma.expenseCategory.createMany({
      data: expenseCategoryIds.map((id, index) => ({
        id,
        name: `Retry ${index} ${tag}`,
        sortWeight: 1_000,
        needsStaffName: true,
      })),
    });
    await prisma.category.create({
      data: { id: categoryId, name: `Retry ${tag}`, sortWeight: 999 },
    });
    await prisma.product.create({
      data: {
        id: productId,
        sku: `RETRY-${tag}`,
        name: `Retry ${tag}`,
        categoryId,
        variants: {
          create: [
            { id: latteId, name: 'Latte', priceCents: PRICE, sortWeight: 1 },
            { id: mochaId, name: 'Mocha', priceCents: PRICE, sortWeight: 2 },
          ],
        },
      },
    });
    await prisma.journalLedger.createMany({
      data: [ledgerId, otherLedgerId].map((id) => ({
        id,
        name: `Retry ${id}`,
        startDate: new Date('2097-03-01T00:00:00.000Z'),
        suggestionKind: 'NONE' as const,
      })),
    });

    const signedIn = await fetch(`${url}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: `retry_${tag}`, password: PASSWORD }),
    });
    expect(signedIn.status).toBe(201);
    cookie = signedIn.headers
      .getSetCookie()
      .map((value) => value.split(';')[0]!)
      .join('; ');
  });

  afterEach(async () => {
    await prisma.saleLine.deleteMany({
      where: { sale: { tradingDayId: openDayId } },
    });
    await prisma.sale.deleteMany({
      where: { tradingDayId: openDayId, correctsSaleId: { not: null } },
    });
    await prisma.sale.deleteMany({ where: { tradingDayId: openDayId } });
    await prisma.cashMovement.deleteMany({
      where: { tradingDayId: openDayId, amendsCashMovementId: { not: null } },
    });
    await prisma.cashMovement.deleteMany({ where: { tradingDayId: openDayId } });
    await prisma.journalDeposit.deleteMany({ where: { ledgerId } });
    await prisma.journalWithdrawal.deleteMany({ where: { ledgerId } });
    const staff = { staffMemberId: staffId };
    await prisma.staffCompensationAdjustment.deleteMany({ where: staff });
    await prisma.staffCompensationEntry.deleteMany({ where: staff });
    await prisma.staffMember.update({
      where: { id: staffId },
      data: { isActive: true },
    });
    await prisma.tradingDay.update({
      where: { id: openDayId },
      data: { status: TradingDayStatus.OPEN },
    });
    await prisma.journalLedger.update({
      where: { id: ledgerId },
      data: { startDate: new Date('2097-03-01T00:00:00.000Z') },
    });
  });

  afterAll(async () => {
    await prisma.clientRequest.deleteMany({
      where: { id: { in: usedRequestIds } },
    });
    await prisma.journalLedger.deleteMany({
      where: { id: { in: [ledgerId, otherLedgerId] } },
    });
    await prisma.productVariant.deleteMany({ where: { productId } });
    await prisma.product.deleteMany({ where: { id: productId } });
    await prisma.category.deleteMany({ where: { id: categoryId } });
    await prisma.expenseCategory.deleteMany({
      where: { id: { in: expenseCategoryIds } },
    });
    const dayIds = [openDayId, ...closedDayIds];
    await prisma.cashCount.deleteMany({
      where: { tradingDayId: { in: dayIds } },
    });
    await prisma.tradingDay.deleteMany({ where: { id: { in: dayIds } } });
    await prisma.staffMember.deleteMany({
      where: { id: { in: [staffId, otherStaffId] } },
    });
    await prisma.user.deleteMany({ where: { id: userId } });
    await app.close();
    process.env = originalEnvironment;
  });

  function newId(): string {
    const id = randomUUID();
    usedRequestIds.push(id);
    return id;
  }

  async function send(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<Reply> {
    const response = await fetch(`${url}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', cookie },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  }

  const post = (path: string, body?: unknown) => send('POST', path, body);

  const refused = (reason: string) =>
    expect.objectContaining({
      status: 409,
      body: expect.objectContaining({ reason, message: expect.any(String) }),
    });
  const reused = refused('ALREADY_SAVED_DIFFERENTLY');
  const removed = refused('SAVED_ENTRY_REMOVED');

  async function startOrder(quantity = 1): Promise<Reply['body']> {
    const reply = await post('/orders', {
      clientGeneratedId: randomUUID(),
      deviceId: `retry-${tag}`,
      productVariantId: latteId,
      quantity,
    });
    expect(reply.status).toBe(201);
    return reply.body;
  }

  const quantities = async (orderId: string) =>
    Object.fromEntries(
      (
        await prisma.saleLine.findMany({
          where: { sale: { clientGeneratedId: orderId } },
        })
      ).map((line) => [line.variantNameSnapshot, line.quantity]),
    );

  /**
   * Runs `work` while the commit of any new row of this test in `table` fails.
   * Statements succeed, so only the commit decides what is kept.
   */
  async function whileCommitFails(
    table: string,
    work: () => Promise<void>,
  ): Promise<void> {
    const [column, value] = {
      cash_movements: ['trading_day_id', openDayId],
      journal_deposits: ['ledger_id', ledgerId],
      journal_withdrawals: ['ledger_id', ledgerId],
      sales: ['trading_day_id', openDayId],
      staff_compensation_adjustments: ['staff_member_id', staffId],
      staff_compensation_entries: ['staff_member_id', staffId],
    }[table]!;
    const name = `retry_fail_commit_${tag}`;
    try {
      await prisma.$executeRawUnsafe(
        `CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS
         $$ BEGIN RAISE EXCEPTION 'commit refused by the test'; END $$`,
      );
      await prisma.$executeRawUnsafe(
        `CREATE CONSTRAINT TRIGGER ${name} AFTER INSERT ON ${table}
         DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
         WHEN (NEW.${column} = '${value}') EXECUTE FUNCTION ${name}()`,
      );
      await work();
    } finally {
      await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS ${name}() CASCADE`);
    }
  }

  async function expectNothingKeptByAFailedCommit(
    table: string,
    path: string,
    request: Record<string, unknown>,
    requestId: string,
    count: () => Promise<number>,
    expectedCount = 1,
  ): Promise<void> {
    await whileCommitFails(table, async () => {
      expect((await post(path, request)).status).toBe(500);
    });
    expect(
      await prisma.clientRequest.findUnique({ where: { id: requestId } }),
    ).toBeNull();
    expect(await count()).toBe(0);

    expect((await post(path, request)).status).toBe(201);
    expect(await count()).toBe(expectedCount);
  }

  /** Every save that takes an ID and adds one new record. */
  const saves: Array<{
    name: string;
    table: string;
    path: string;
    body: Record<string, unknown>;
    /** Each one alone makes the request a different save. */
    changes: Record<string, unknown>[];
    otherPath?: string;
    count: () => Promise<number>;
  }> = [
    {
      name: 'a cash movement',
      table: 'cash_movements',
      path: '/trading-day/cash-movements',
      body: { kind: 'CASH_OUT', amountCents: 500, description: 'Bank run' },
      changes: [
        { amountCents: 600 },
        { kind: 'CASH_IN' },
        { description: 'Bank' },
        { recordedByStaffMemberId: staffId },
      ],
      count: () =>
        prisma.cashMovement.count({ where: { tradingDayId: openDayId } }),
    },
    {
      name: 'an expense',
      table: 'cash_movements',
      path: '/trading-day/cash-movements',
      body: {
        kind: 'EXPENSE',
        amountCents: 500,
        description: 'Ice',
        expenseCategoryId: expenseCategoryIds[0],
        salaryStaffMemberId: staffId,
        recordedByStaffMemberId: staffId,
      },
      changes: [
        { expenseCategoryId: expenseCategoryIds[1] },
        { expenseCategoryId: null },
        { salaryStaffMemberId: otherStaffId },
        { salaryStaffMemberId: null },
        { description: null },
        { recordedByStaffMemberId: otherStaffId },
      ],
      count: () =>
        prisma.cashMovement.count({ where: { tradingDayId: openDayId } }),
    },
    {
      name: 'a journal withdrawal',
      table: 'journal_withdrawals',
      path: `/journal/ledgers/${ledgerId}/withdrawals`,
      body: { withdrawnOn: '2097-03-02', amountCents: 700, note: 'Rent' },
      changes: [
        { amountCents: 800 },
        { withdrawnOn: '2097-03-03' },
        { note: null },
      ],
      otherPath: `/journal/ledgers/${otherLedgerId}/withdrawals`,
      count: () => prisma.journalWithdrawal.count({ where: { ledgerId } }),
    },
    {
      name: 'a journal deposit',
      table: 'journal_deposits',
      path: `/journal/ledgers/${ledgerId}/deposits`,
      body: { businessDate: '2097-03-01', amountCents: 700 },
      changes: [
        { note: 'Counted twice' },
        { amountCents: 800 },
        { businessDate: '2097-03-02' },
      ],
      otherPath: `/journal/ledgers/${otherLedgerId}/deposits`,
      count: () => prisma.journalDeposit.count({ where: { ledgerId } }),
    },
    {
      name: 'a pay adjustment',
      table: 'staff_compensation_adjustments',
      path: '/compensation/adjustments',
      body: {
        staffMemberId: staffId,
        kind: 'BONUS',
        effectiveDate: '2097-03-01',
        amountCents: 900,
        description: 'Spot bonus',
      },
      changes: [
        { kind: 'ADVANCE' },
        { amountCents: 901 },
        { effectiveDate: '2097-03-02' },
        { description: 'Performance bonus' },
        { staffMemberId: otherStaffId },
      ],
      count: () =>
        prisma.staffCompensationAdjustment.count({
          where: { staffMemberId: staffId },
        }),
    },
    {
      name: 'a pay entry with a load allowance',
      table: 'staff_compensation_entries',
      path: '/compensation/entries',
      body: {
        staffMemberId: staffId,
        workDate: '2097-03-01',
        salaryCents: 50_000,
        commissionCents: 0,
        loadAllowance: { amountCents: 5_000 },
      },
      changes: [
        { loadAllowance: { amountCents: 6_000 } },
        { loadAllowance: undefined },
        { salaryCents: 50_001 },
        { commissionCents: 1 },
        { personalCommissionCents: 1 },
        { workDate: '2097-03-02' },
        { staffMemberId: otherStaffId },
      ],
      count: () =>
        prisma.staffCompensationAdjustment.count({
          where: { staffMemberId: staffId },
        }),
    },
  ];

  describe.each(saves)('$name', ({ table, path, otherPath, body, changes, count }) => {
    it('is saved once when the same request is sent again', async () => {
      const request = { ...body, clientGeneratedId: newId() };
      const first = await post(path, request);
      const second = await post(path, request);

      expect(await count()).toBe(1);
      expect([first.status, second.status]).toEqual([201, 201]);
      expect(second.body).toEqual(first.body);
    });

    it('is saved once when the same request arrives five times at the same moment', async () => {
      const request = { ...body, clientGeneratedId: newId() };
      const replies = await Promise.all(
        Array.from({ length: 5 }, () => post(path, request)),
      );

      expect(await count()).toBe(1);
      expect(replies.map((reply) => reply.status)).toEqual(Array(5).fill(201));
      expect(new Set(replies.map((reply) => reply.body.id)).size).toBe(1);
    });

    it('refuses the same ID with different content and saves nothing more', async () => {
      const request = { ...body, clientGeneratedId: newId() };
      expect((await post(path, request)).status).toBe(201);

      for (const change of changes) {
        expect(await post(path, { ...request, ...change })).toEqual(reused);
      }
      if (otherPath) expect(await post(otherPath, request)).toEqual(reused);
      expect(await count()).toBe(1);
    });

    it('keeps neither the ID nor the record when the commit fails', async () => {
      const id = newId();
      const request = { ...body, clientGeneratedId: id };
      await expectNothingKeptByAFailedCommit(table, path, request, id, count);
    });
  });

  it('still adds two records for two saves without a request ID', async () => {
    const withdrawal = { withdrawnOn: '2097-03-02', amountCents: 700 };
    const path = `/journal/ledgers/${ledgerId}/withdrawals`;
    await post(path, withdrawal);
    await post(path, withdrawal);
    expect(await prisma.journalWithdrawal.count({ where: { ledgerId } })).toBe(2);
  });

  it('refuses a request ID that is not a UUID', async () => {
    const order = await startOrder();
    const reply = await post(`/orders/${order.clientGeneratedId}/lines`, {
      productVariantId: mochaId,
      requestId: 'tap-1',
    });
    expect(reply.status).toBe(400);
    expect(reply.body.message).toContain('requestId must be a UUID');
  });

  it('refuses a request ID that another kind of save already used', async () => {
    const requestId = newId();
    const order = await startOrder();
    await post(`/orders/${order.clientGeneratedId}/lines`, {
      productVariantId: mochaId,
      requestId,
    });
    const path = `/journal/ledgers/${ledgerId}/withdrawals`;
    const withdrawal = { withdrawnOn: '2097-03-02', amountCents: 700 };
    const reply = await post(path, {
      ...withdrawal,
      clientGeneratedId: requestId,
    });
    expect(reply).toEqual(reused);
    // The saved record is an order here, so its ID would mislead this page.
    expect(reply.body).not.toHaveProperty('savedId');
    expect(await prisma.journalWithdrawal.count({ where: { ledgerId } })).toBe(0);
  });

  it('changes the balance once when a withdrawal is sent again', async () => {
    const balance = async () =>
      (await send('GET', `/journal/ledgers/${ledgerId}`)).body.balanceCents;
    const before = await balance();
    const request = {
      withdrawnOn: '2097-03-02',
      amountCents: 700,
      clientGeneratedId: newId(),
    };
    await post(`/journal/ledgers/${ledgerId}/withdrawals`, request);
    await post(`/journal/ledgers/${ledgerId}/withdrawals`, request);
    expect(await balance()).toBe(before - 700);
    expect(await prisma.journalWithdrawal.count({ where: { ledgerId } })).toBe(1);
  });

  it('names the saved record when the same kind of save had other content', async () => {
    const path = `/journal/ledgers/${ledgerId}/withdrawals`;
    const request = {
      withdrawnOn: '2097-03-02',
      amountCents: 700,
      clientGeneratedId: newId(),
    };
    const saved = await post(path, request);
    const reply = await post(path, { ...request, amountCents: 701 });
    expect(reply).toEqual(reused);
    expect(reply.body.savedId).toBe(saved.body.id);
  });

  it('frees the request ID when the save itself was refused', async () => {
    const clientGeneratedId = newId();
    const path = `/journal/ledgers/${ledgerId}/deposits`;
    const deposit = { businessDate: '2097-03-01', amountCents: 700 };
    const existing = await post(path, deposit);
    const retry = { ...deposit, clientGeneratedId };
    expect((await post(path, retry)).body.reason).toBe('DUPLICATE_JOURNAL_DEPOSIT');

    await send('DELETE', `/journal/deposits/${existing.body.id}`);
    expect((await post(path, retry)).status).toBe(201);
  });

  it('answers a repeat with the edited record, and never brings a deleted one back', async () => {
    const path = `/journal/ledgers/${ledgerId}/withdrawals`;
    const request = {
      withdrawnOn: '2097-03-02',
      amountCents: 700,
      clientGeneratedId: newId(),
    };
    const saved = await post(path, request);
    await send('PATCH', `/journal/withdrawals/${saved.body.id}`, {
      withdrawnOn: '2097-03-02',
      amountCents: 750,
    });
    expect((await post(path, request)).body).toEqual(
      expect.objectContaining({ id: saved.body.id, amountCents: 750 }),
    );

    await send('DELETE', `/journal/withdrawals/${saved.body.id}`);
    expect(await post(path, request)).toEqual(removed);
    expect(await prisma.journalWithdrawal.count({ where: { ledgerId } })).toBe(0);
  });

  it('answers a repeated deposit after the ledger start date has moved past it', async () => {
    const path = `/journal/ledgers/${ledgerId}/deposits`;
    const request = {
      businessDate: '2097-03-01',
      amountCents: 700,
      clientGeneratedId: newId(),
    };
    const saved = await post(path, request);
    await prisma.journalLedger.update({
      where: { id: ledgerId },
      data: { startDate: new Date('2097-03-02T00:00:00.000Z') },
    });
    expect(await post(path, request)).toEqual(saved);
  });

  describe('a bulk journal catch-up', () => {
    const path = `/journal/ledgers/${ledgerId}/deposits/bulk`;
    const deposits = CLOSED_DATES.map((businessDate, index) => ({
      businessDate,
      amountCents: index * 100,
    }));

    it('is saved once when repeated in turn or at the same moment', async () => {
      const request = { deposits, clientGeneratedId: newId() };
      const first = await post(path, request);
      expect(first.status).toBe(201);
      expect(first.body).toHaveLength(3);
      expect(await post(path, request)).toEqual(first);

      await prisma.journalDeposit.deleteMany({ where: { ledgerId } });
      const together = { deposits, clientGeneratedId: newId() };
      const replies = await Promise.all([
        post(path, together),
        post(path, together),
        post(path, together),
      ]);
      expect(replies.map((reply) => reply.status)).toEqual([201, 201, 201]);
      expect(replies[1]!.body).toEqual(replies[0]!.body);
      expect(await prisma.journalDeposit.count({ where: { ledgerId } })).toBe(3);
    });

    it('refuses changed content, and a repeat once a day was removed', async () => {
      const request = { deposits, clientGeneratedId: newId() };
      const first = await post(path, request);
      expect(
        await post(path, { ...request, deposits: deposits.slice(1) }),
      ).toEqual(reused);

      await send('DELETE', `/journal/deposits/${first.body[0].id}`);
      expect(await post(path, request)).toEqual(removed);
    });

    it('keeps neither the ID nor any day when the commit fails', async () => {
      const id = newId();
      await expectNothingKeptByAFailedCommit(
        'journal_deposits',
        path,
        { deposits, clientGeneratedId: id },
        id,
        () => prisma.journalDeposit.count({ where: { ledgerId } }),
        3,
      );
    });

    it('never answers with a deposit that another save made', async () => {
      const request = { deposits, clientGeneratedId: newId() };
      const first = await post(path, request);
      await send('DELETE', `/journal/deposits/${first.body[0].id}`);
      const again = await post(`/journal/ledgers/${ledgerId}/deposits`, {
        businessDate: CLOSED_DATES[0],
        amountCents: 999,
        clientGeneratedId: newId(),
      });
      expect(again.status).toBe(201);

      expect(await post(path, request)).toEqual(removed);
      expect(await prisma.journalDeposit.count({ where: { ledgerId } })).toBe(3);
    });

    it('answers a repeat with its own deposits after one moved to another day', async () => {
      const request = {
        deposits: deposits.slice(0, 2),
        clientGeneratedId: newId(),
      };
      const first = await post(path, request);
      const moved = await send(
        'PATCH',
        `/journal/deposits/${first.body[1].id}`,
        { businessDate: CLOSED_DATES[2], amountCents: 555 },
      );
      expect(moved.status).toBe(200);

      expect(await post(path, request)).toEqual({
        status: 201,
        body: [first.body[0], moved.body],
      });
    });

    it('refuses a request ID inside a row', async () => {
      const reply = await post(path, {
        deposits: [{ ...deposits[0], clientGeneratedId: newId() }],
      });
      expect(reply.status).toBe(400);
    });
  });

  describe('a correction to a cash movement', () => {
    const correction = {
      kind: 'CASH_IN',
      amountCents: 300,
      description: 'Typed wrong',
    };

    async function original(): Promise<string> {
      const reply = await post('/trading-day/cash-movements', {
        kind: 'CASH_IN',
        amountCents: 500,
        description: 'Change',
        clientGeneratedId: randomUUID(),
      });
      return reply.body.id;
    }

    it('is saved once, and its ID is refused with other content or another target', async () => {
      const [firstId, otherId] = [await original(), await original()];
      const request = { ...correction, clientGeneratedId: randomUUID() };
      const path = `/trading-day/cash-movements/${firstId}/amendments`;

      const replies = await Promise.all([post(path, request), post(path, request)]);
      expect(replies.map((reply) => reply.status)).toEqual([201, 201]);
      expect(await post(path, request)).toEqual(replies[0]);

      expect(await post(path, { ...request, amountCents: 301 })).toEqual(reused);
      expect(
        await post(`/trading-day/cash-movements/${otherId}/amendments`, request),
      ).toEqual(reused);
      expect(await post('/trading-day/cash-movements', request)).toEqual(reused);
      expect(
        await prisma.cashMovement.count({ where: { tradingDayId: openDayId } }),
      ).toBe(3);
    });
  });

  it('reads the IDs of a repeated cash movement in upper or lower case', async () => {
    const path = '/trading-day/cash-movements';
    const movement = {
      kind: 'CASH_IN',
      amountCents: 500,
      description: 'Change',
      recordedByStaffMemberId: staffId.toUpperCase(),
      clientGeneratedId: randomUUID(),
    };
    const saved = await post(path, movement);
    expect(saved.status).toBe(201);
    expect(await post(path, movement)).toEqual(saved);

    const correction = {
      ...movement,
      amountCents: 300,
      clientGeneratedId: randomUUID(),
    };
    const target = `${path}/${saved.body.id.toUpperCase()}/amendments`;
    const corrected = await post(target, correction);
    expect(corrected.status).toBe(201);
    expect(await post(target, correction)).toEqual(corrected);
  });

  it('answers a repeated cash movement after its recorder left the shop', async () => {
    const request = {
      kind: 'CASH_IN',
      amountCents: 500,
      description: '  Change  ',
      recordedByStaffMemberId: staffId,
      clientGeneratedId: randomUUID(),
    };
    const saved = await post('/trading-day/cash-movements', request);
    await prisma.staffMember.update({
      where: { id: staffId },
      data: { isActive: false },
    });
    expect(await post('/trading-day/cash-movements', request)).toEqual(saved);
  });

  describe('order lines', () => {
    it.each([
      ['a new line', () => mochaId, { Latte: 1, Mocha: 1 }],
      ['a line that joins an equal one', () => latteId, { Latte: 2 }],
    ])('adds %s once, in turn and at the same moment', async (_name, variant, expected) => {
      const order = await startOrder();
      const path = `/orders/${order.clientGeneratedId}/lines`;
      const request = { productVariantId: variant(), requestId: newId() };

      const replies = await Promise.all(
        Array.from({ length: 5 }, () => post(path, request)),
      );
      const later = await post(path, request);

      expect(await quantities(order.clientGeneratedId)).toEqual(expected);
      for (const reply of [...replies, later]) {
        expect(reply).toEqual({ status: 201, body: replies[0]!.body });
      }
      expect(later.body.totalCents).toBe(2 * PRICE);
    });

    it('adds the item twice for two taps with their own IDs, or with none', async () => {
      const order = await startOrder();
      const path = `/orders/${order.clientGeneratedId}/lines`;
      await post(path, { productVariantId: latteId, requestId: newId() });
      await post(path, { productVariantId: latteId, requestId: newId() });
      await post(path, { productVariantId: latteId });
      await post(path, { productVariantId: latteId });
      expect(await quantities(order.clientGeneratedId)).toEqual({ Latte: 5 });
    });

    it('refuses the same ID for another item, quantity or order', async () => {
      const [order, other] = [await startOrder(), await startOrder()];
      const path = `/orders/${order.clientGeneratedId}/lines`;
      const request = { productVariantId: latteId, requestId: newId() };
      await post(path, request);

      expect(await post(path, { ...request, productVariantId: mochaId })).toEqual(reused);
      expect(await post(path, { ...request, quantity: 2 })).toEqual(reused);
      expect(await post(path, { ...request, discountKind: 'PWD' })).toEqual(reused);
      expect(await post(path, { ...request, preferences: ['LESS_ICE'] })).toEqual(reused);
      expect(await post(path, { ...request, preferenceNote: 'Hot' })).toEqual(reused);
      expect(await post(path, { ...request, freeUpsizeCount: 1 })).toEqual(reused);
      expect(
        await post(`/orders/${other.clientGeneratedId}/lines`, request),
      ).toEqual(reused);
      expect(await quantities(order.clientGeneratedId)).toEqual({ Latte: 2 });
      expect(await quantities(other.clientGeneratedId)).toEqual({ Latte: 1 });
    });

    it('frees the request ID when the item was refused', async () => {
      const order = await startOrder();
      const path = `/orders/${order.clientGeneratedId}/lines`;
      const request = { productVariantId: mochaId, requestId: newId() };
      const setActive = (active: boolean) =>
        prisma.productVariant.update({ where: { id: mochaId }, data: { active } });

      await setActive(false);
      const refusal = await post(path, request);
      await setActive(true);
      expect(refusal.status).toBe(400);

      expect((await post(path, request)).status).toBe(201);
      expect(await quantities(order.clientGeneratedId)).toEqual({
        Latte: 1,
        Mocha: 1,
      });
    });

    it('answers a repeat after the order was paid, and still refuses a new line', async () => {
      const order = await startOrder();
      const path = `/orders/${order.clientGeneratedId}`;
      const request = { productVariantId: mochaId, requestId: newId() };
      await post(`${path}/lines`, request);
      await prisma.sale.update({
        where: { id: order.id },
        data: { status: 'COMPLETED' },
      });

      expect(await post(`${path}/lines`, request)).toEqual(
        expect.objectContaining({
          status: 201,
          body: expect.objectContaining({ status: 'COMPLETED' }),
        }),
      );
      expect(
        (await post(`${path}/lines`, { ...request, requestId: newId() })).status,
      ).toBe(409);
    });

    it.each([
      ['increment', 4],
      ['decrement', 2],
    ])('applies one %s once, in turn and at the same moment', async (step, expected) => {
      const order = await startOrder(3);
      const path = `/orders/${order.clientGeneratedId}/lines/${order.lines[0].id}/${step}`;
      const request = { requestId: newId() };
      const replies = await Promise.all([
        post(path, request),
        post(path, request),
        post(path, request),
      ]);
      expect(await post(path, request)).toEqual(replies[0]);
      expect(replies.map((reply) => reply.status)).toEqual([201, 201, 201]);
      expect(await quantities(order.clientGeneratedId)).toEqual({
        Latte: expected,
      });
    });

    it('refuses the ID of a plus for a minus or for another line', async () => {
      const order = await startOrder(3);
      const lines = `/orders/${order.clientGeneratedId}/lines`;
      const more = await post(lines, { productVariantId: mochaId });
      const mocha = more.body.lines.find(
        (line: { productVariantId: string }) => line.productVariantId === mochaId,
      );
      const request = { requestId: newId() };
      await post(`${lines}/${order.lines[0].id}/increment`, request);

      expect(
        await post(`${lines}/${order.lines[0].id}/decrement`, request),
      ).toEqual(reused);
      expect(await post(`${lines}/${mocha.id}/increment`, request)).toEqual(reused);
      expect(await quantities(order.clientGeneratedId)).toEqual({
        Latte: 4,
        Mocha: 1,
      });
    });

    it.each(['increment', 'decrement'])(
      'frees the request ID when the %s was refused',
      async (step) => {
        const order = await startOrder(3);
        const requestId = newId();

        const reply = await post(
          `/orders/${order.clientGeneratedId}/lines/${randomUUID()}/${step}`,
          { requestId },
        );

        expect(reply.status).toBe(404);
        expect(
          await prisma.clientRequest.count({ where: { id: requestId } }),
        ).toBe(0);
      },
    );

    it('keeps accepting steps without a body or an ID', async () => {
      const order = await startOrder(3);
      const line = `/orders/${order.clientGeneratedId}/lines/${order.lines[0].id}`;
      expect((await post(`${line}/increment`)).body.lines[0].quantity).toBe(4);
      expect((await post(`${line}/increment`)).body.lines[0].quantity).toBe(5);
      expect((await post(`${line}/decrement`)).body.lines[0].quantity).toBe(4);
    });

    it('repeats the empty reply when the decrement discarded the order', async () => {
      for (const together of [false, true]) {
        const order = await startOrder();
        const path = `/orders/${order.clientGeneratedId}/lines/${order.lines[0].id}/decrement`;
        const request = { requestId: newId() };
        const replies = together
          ? await Promise.all([post(path, request), post(path, request)])
          : [await post(path, request), await post(path, request)];
        expect(replies).toEqual([
          { status: 201, body: null },
          { status: 201, body: null },
        ]);
        expect((await post(path, { requestId: newId() })).status).toBe(404);
      }
    });
  });

  describe('the first item of an order', () => {
    const first = () => ({
      clientGeneratedId: randomUUID(),
      deviceId: `retry-${tag}`,
      productVariantId: latteId,
      requestId: newId(),
    });

    it('starts one order when repeated in turn or at the same moment', async () => {
      const request = first();
      const replies = await Promise.all(
        Array.from({ length: 5 }, () => post('/orders', request)),
      );
      for (const reply of [...replies, await post('/orders', request)]) {
        expect(reply).toEqual({ status: 201, body: replies[0]!.body });
      }
      expect(await quantities(request.clientGeneratedId)).toEqual({ Latte: 1 });
      expect(await prisma.sale.count({ where: { tradingDayId: openDayId } })).toBe(1);
    });

    it('keeps neither the ID nor the order when the commit fails', async () => {
      const request = first();
      await expectNothingKeptByAFailedCommit(
        'sales',
        '/orders',
        request,
        request.requestId,
        () => prisma.sale.count({ where: { tradingDayId: openDayId } }),
      );
    });

    it('refuses another item for an order that already started', async () => {
      const request = first();
      await post('/orders', request);
      const other = { ...request, productVariantId: mochaId };
      expect(await post('/orders', other)).toEqual(reused);
      expect(await post('/orders', { ...request, customerName: 'Ana' })).toEqual(reused);
      expect(await post('/orders', { ...request, serviceType: 'TAKE_OUT' })).toEqual(reused);
      expect(await post('/orders', { ...other, requestId: newId() })).toEqual(reused);
      expect(await post('/orders', { ...request, clientGeneratedId: randomUUID() })).toEqual(reused);
      expect(await quantities(request.clientGeneratedId)).toEqual({ Latte: 1 });
    });

    it('can start again under the same order ID after a discard, but not by a late repeat', async () => {
      const request = first();
      const started = await post('/orders', request);
      await send(
        'DELETE',
        `/orders/${request.clientGeneratedId}/lines/${started.body.lines[0].id}`,
      );
      expect(await post('/orders', request)).toEqual(removed);

      const again = await post('/orders', {
        ...request,
        productVariantId: mochaId,
        requestId: newId(),
      });
      expect(again.status).toBe(201);
      expect(await post('/orders', request)).toEqual(removed);
      expect(await quantities(request.clientGeneratedId)).toEqual({ Mocha: 1 });
    });

    it('refuses a late repeat after the order was removed', async () => {
      const request = first();
      await post('/orders', request);
      const order = `/orders/${request.clientGeneratedId}`;
      const line = { productVariantId: mochaId, requestId: newId() };
      await post(`${order}/lines`, line);
      const removal = await post(`${order}/remove`, {
        clientGeneratedId: randomUUID(),
        deviceId: request.deviceId,
        voidReason: 'Customer left',
      });
      expect(removal.status).toBe(201);

      const refused = {
        status: 409,
        body: expect.objectContaining({
          message: 'This order was removed. Start a new order.',
          reason: 'SAVED_ENTRY_REMOVED',
        }),
      };
      expect(await post('/orders', request)).toEqual(refused);
      expect(await post(`${order}/lines`, line)).toEqual(refused);
      expect(
        await post('/orders', { ...request, requestId: newId() }),
      ).toEqual(refused);
      expect(
        await post(`${order}/lines`, { ...line, requestId: newId() }),
      ).toEqual(refused);
    });

    it('answers a late repeat after the day was closed', async () => {
      const request = first();
      const started = await post('/orders', request);
      const setStatus = (status: TradingDayStatus) =>
        prisma.tradingDay.update({ where: { id: openDayId }, data: { status } });
      await setStatus(TradingDayStatus.CLOSED);
      try {
        expect(await post('/orders', request)).toEqual(started);
        expect((await post('/orders', first())).status).toBe(409);
      } finally {
        await setStatus(TradingDayStatus.OPEN);
      }
    });

    it('answers an older till, which sends no request ID, as before', async () => {
      const request = { ...first(), requestId: undefined };
      const started = await post('/orders', request);
      expect(
        await post('/orders', { ...request, productVariantId: mochaId }),
      ).toEqual(started);
    });
  });
});
