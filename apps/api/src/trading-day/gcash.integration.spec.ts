import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import {
  DayType,
  OrderStatus,
  PaymentMethod,
  Role,
  SaleKind,
  ServiceType,
  TradingDayStatus,
} from '@prisma/client';
import * as argon2 from 'argon2';
import { AppModule } from '../app.module';
import { configureApp } from '../configure-app';
import { PrismaService } from '../prisma/prisma.service';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

const PASSWORD = 'correct horse battery staple';
const MOVEMENTS = '/trading-day/cash-movements';
/** Before the shop traded, so no real day can be in the way. */
const DAY = '2018-02-05';
const EARLIER_DAY = '2018-02-02';

interface Reply {
  status: number;
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}

describeWithDatabase('GCash through the running API', () => {
  const originalEnvironment = { ...process.env };
  const tag = randomUUID().slice(0, 8);
  const userIds = { owner: randomUUID(), staff: randomUUID() };
  const mayaId = randomUUID();
  const cookies: Record<string, string> = {};
  const usedIds: string[] = [];
  let dayId: string;
  let ledgerId: string;
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let url: string;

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
      data: (['owner', 'staff'] as const).map((role) => ({
        id: userIds[role],
        username: `gcash_${role}_${tag}`,
        displayName: `GCash ${role} ${tag}`,
        passwordHash,
        role: role === 'owner' ? Role.ADMIN : Role.STAFF,
      })),
    });
    await prisma.staffMember.create({
      data: { id: mayaId, displayName: 'Maya', userId: userIds.staff },
    });
    for (const [role, login] of [
      ['owner', '/auth/login'],
      ['staff', '/auth/staff/login'],
    ] as const) {
      const signedIn = await fetch(`${url}${login}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: `gcash_${role}_${tag}`,
          password: PASSWORD,
          ...(role === 'staff' ? { deviceId: `gcash-${tag}` } : {}),
        }),
      });
      expect(signedIn.status).toBe(201);
      cookies[role] = signedIn.headers.getSetCookie()[0]!.split(';')[0]!;
    }
  });

  beforeEach(async () => {
    dayId = await openDay(DAY);
    ledgerId = randomUUID();
    await prisma.journalLedger.create({
      data: {
        id: ledgerId,
        name: `Gcash ${ledgerId}`,
        startDate: new Date('2018-02-01T00:00:00.000Z'),
        startingBalanceCents: 0,
        suggestionKind: 'NONE',
        isBuiltIn: false,
      },
    });
  });

  afterEach(async () => {
    const ours = { openedByStaffMemberId: mayaId };
    await prisma.journalDeposit.deleteMany({ where: { ledgerId } });
    await prisma.journalWithdrawal.deleteMany({ where: { ledgerId } });
    await prisma.journalSuggestionRate.deleteMany({ where: { ledgerId } });
    await prisma.journalLedger.deleteMany({ where: { id: ledgerId } });
    // Corrections first, because they point at the entry they correct.
    for (;;) {
      const { count } = await prisma.cashMovement.deleteMany({
        where: { tradingDay: ours, amendedBy: { is: null } },
      });
      if (count === 0) break;
    }
    await prisma.salePayment.deleteMany({
      where: { sale: { tradingDay: ours } },
    });
    await prisma.sale.deleteMany({
      where: { tradingDay: ours, kind: SaleKind.VOID },
    });
    await prisma.sale.deleteMany({ where: { tradingDay: ours } });
    await prisma.tradingDay.deleteMany({ where: ours });
  });

  afterAll(async () => {
    await prisma.clientRequest.deleteMany({ where: { id: { in: usedIds } } });
    await prisma.cashierSelection.deleteMany({
      where: { staffMemberId: mayaId },
    });
    await prisma.staffMember.deleteMany({ where: { id: mayaId } });
    await prisma.user.deleteMany({
      where: { id: { in: Object.values(userIds) } },
    });
    await app.close();
    process.env = originalEnvironment;
  });

  async function openDay(
    businessDate: string,
    status: TradingDayStatus = TradingDayStatus.OPEN,
  ): Promise<string> {
    const day = await prisma.tradingDay.create({
      data: {
        businessDate: new Date(`${businessDate}T00:00:00.000Z`),
        status,
        dayType: DayType.NORMAL,
        // The newest open day is the current one.
        openedAt: new Date('2096-01-01T00:00:00.000Z'),
        openingFloatCents: 100_000,
        openedByStaffMemberId: mayaId,
      },
    });
    return day.id;
  }

  const closeDay = () =>
    prisma.tradingDay.update({
      where: { id: dayId },
      data: {
        status: TradingDayStatus.CLOSED,
        closedAt: new Date(`${DAY}T12:00:00.000Z`),
        closedByStaffMemberId: mayaId,
      },
    });

  async function sellOnline(
    amountCents: number,
    cancels?: string,
  ): Promise<string> {
    const sale = await prisma.sale.create({
      data: {
        clientGeneratedId: randomUUID(),
        tradingDayId: dayId,
        kind: cancels ? SaleKind.VOID : SaleKind.PURCHASE,
        correctsSaleId: cancels ?? null,
        dayOrderNumber: cancels ? 2 : 1,
        status: OrderStatus.COMPLETED,
        serviceType: ServiceType.TAKE_OUT,
        subtotalCents: amountCents,
        discountCents: 0,
        taxCents: 0,
        totalCents: amountCents,
        cashTipCents: 0,
        payments: { create: { method: PaymentMethod.ONLINE, amountCents } },
      },
    });
    return sale.id;
  }

  async function send(
    method: string,
    route: string,
    body?: unknown,
    role: 'owner' | 'staff' = 'owner',
  ): Promise<Reply> {
    const response = await fetch(`${url}${route}`, {
      method,
      headers: { 'Content-Type': 'application/json', cookie: cookies[role]! },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  }

  const sent = (values: Record<string, unknown> = {}) => ({
    clientGeneratedId: randomUUID(),
    kind: 'CASH_IN',
    purpose: 'GCASH_SENT',
    amountCents: 100_000,
    recordedByStaffMemberId: mayaId,
    ...values,
  });
  const received = (values: Record<string, unknown> = {}) =>
    sent({ kind: 'CASH_OUT', purpose: 'GCASH_RECEIVED', ...values });
  const record = (body: unknown) => send('POST', MOVEMENTS, body, 'staff');
  const correct = (id: string, body: unknown) =>
    send('POST', `${MOVEMENTS}/${id}/amendments`, body, 'staff');
  const savedCount = () =>
    prisma.cashMovement.count({ where: { tradingDayId: dayId } });

  async function money() {
    const [summary, report] = await Promise.all([
      send('GET', '/trading-day/current/closing-summary', undefined, 'staff'),
      send('GET', `/reporting/report?from=${DAY}&to=${DAY}`),
    ]);
    expect([summary.status, report.status]).toEqual([200, 200]);
    return {
      drawer: summary.body.expectedCashCents as number,
      expenses: summary.body.cashExpensesCents as number,
      sales: report.body.totals.grossSalesCents as number,
    };
  }

  const turnOn = (suggestionKind = 'ONLINE_SALES') =>
    send('PUT', `/journal/ledgers/${ledgerId}/suggestion`, { suggestionKind });
  async function suggestion(businessDate = DAY) {
    const reply = await send('GET', `/journal/ledgers/${ledgerId}/missing-days`);
    expect(reply.status).toBe(200);
    return reply.body.find(
      (day: { businessDate: string }) => day.businessDate === businessDate,
    );
  }
  const deposit = (amountCents: number, businessDate = DAY) => {
    const clientGeneratedId = randomUUID();
    usedIds.push(clientGeneratedId);
    return {
      clientGeneratedId,
      deposits: [{ businessDate, amountCents }],
    };
  };
  const saveDeposit = (body: unknown) =>
    send('POST', `/journal/ledgers/${ledgerId}/deposits/bulk`, body);
  const deposits = async () =>
    (await send('GET', `/journal/ledgers/${ledgerId}`)).body.deposits.map(
      (row: { amountCents: number }) => row.amountCents,
    );

  describe('Swap_CustomerGaveCash_RaisesDrawerOnly', () => {
    it.each([
      ['GCash sent', sent, 100_000],
      ['GCash received', received, -100_000],
    ])('%s moves the drawer by exactly the amount', async (_name, swap, change) => {
      await sellOnline(63_600);
      const before = await money();
      const saved = await record(swap());
      expect(saved).toMatchObject({
        status: 201,
        body: {
          kind: swap().kind,
          purpose: swap().purpose,
          description: '',
          category: null,
          recordedByNameSnapshot: 'Maya',
        },
      });
      expect(await money()).toEqual({
        ...before,
        drawer: before.drawer + change,
      });
      const list = await send('GET', '/trading-day/current/cash-movements', undefined, 'staff');
      expect(list.body.movements[0]).toMatchObject({ purpose: swap().purpose });
    });

    it('a corrected swap counts once and keeps its purpose', async () => {
      const before = await money();
      const saved = await record(sent({ description: ' For Bruno ' }));
      expect(saved.body.description).toBe('For Bruno');
      const corrected = await correct(
        saved.body.id,
        sent({ amountCents: 40_000 }),
      );
      expect(corrected).toMatchObject({
        status: 201,
        body: { purpose: 'GCASH_SENT', kind: 'CASH_IN', amountCents: 40_000 },
      });
      expect((await money()).drawer).toBe(before.drawer + 40_000);
    });

    it('a page from before the swaps cannot lose the purpose', async () => {
      const saved = await record(sent());
      const oldPage = (values: Record<string, unknown>) => ({
        ...sent({ description: 'Corrected', ...values }),
        purpose: undefined,
      });
      const flipped = await correct(saved.body.id, oldPage({ kind: 'CASH_OUT' }));
      expect(flipped).toMatchObject({
        status: 400,
        body: {
          reason: 'GCASH_PURPOSE_REQUIRED',
          message: expect.stringMatching(/^Not saved\. .*Reload the page/),
        },
      });
      const body = oldPage({ amountCents: 40_000 });
      const first = await correct(saved.body.id, body);
      expect(first.body).toMatchObject({
        purpose: 'GCASH_SENT',
        amountCents: 40_000,
      });
      expect(await correct(saved.body.id, body)).toEqual(first);
    });

    it('a wrong direction, and an entry that was no swap, can be corrected', async () => {
      const before = await money();
      const saved = await record(sent());
      const turned = await correct(saved.body.id, received());
      expect(turned.body.purpose).toBe('GCASH_RECEIVED');
      expect((await money()).drawer).toBe(before.drawer - 100_000);
      const ordinary = await correct(turned.body.id, {
        ...received(),
        purpose: 'ORDINARY',
        description: 'Change for the till',
      });
      expect(ordinary.body.purpose).toBe('ORDINARY');
      const swap = await correct(ordinary.body.id, sent());
      expect(swap.body.purpose).toBe('GCASH_SENT');
      expect((await money()).drawer).toBe(before.drawer + 100_000);
    });
  });

  describe('the purpose of a cash movement', () => {
    it('is ordinary when an older page sends none', async () => {
      const saved = await record({
        ...sent({ description: 'More coins' }),
        purpose: undefined,
      });
      expect(saved.body.purpose).toBe('ORDINARY');
    });

    it.each([
      ['an expense', { kind: 'EXPENSE', purpose: 'GCASH_SENT' }],
      ['an expense the other way', { kind: 'EXPENSE', purpose: 'GCASH_RECEIVED' }],
      ['cash out for GCash sent', { kind: 'CASH_OUT', purpose: 'GCASH_SENT' }],
      ['cash in for GCash received', { kind: 'CASH_IN', purpose: 'GCASH_RECEIVED' }],
      ['an unknown purpose', { purpose: 'LOAN' }],
    ])('is refused on %s', async (_name, values) => {
      const reply = await record(sent({ description: 'Words', ...values }));
      expect(reply.status).toBe(400);
      const target = await record(sent());
      expect(
        (await correct(target.body.id, sent({ description: 'Words', ...values })))
          .status,
      ).toBe(400);
      expect(await savedCount()).toBe(1);
    });

    it('needs no words for a swap, and still needs them for ordinary cash', async () => {
      expect((await record(sent({ description: null }))).status).toBe(201);
      expect(
        (await record(sent({ purpose: 'ORDINARY', description: null }))).status,
      ).toBe(400);
    });

    it('goes away when a swap turns out to be an expense', async () => {
      const category = await prisma.expenseCategory.findFirstOrThrow({
        where: { isHidden: false, needsStaffName: false, needsDescription: false },
      });
      const saved = await record(sent());
      const expense = await correct(
        saved.body.id,
        sent({
          kind: 'EXPENSE',
          purpose: undefined,
          expenseCategoryId: category.id,
        }),
      );
      expect(expense).toMatchObject({
        status: 201,
        body: { kind: 'EXPENSE', purpose: 'ORDINARY' },
      });
    });
  });

  describe('Swap_ConcurrentRetry_SavesOnce', () => {
    it('two at once with one ID save one swap', async () => {
      const body = sent();
      const replies = await Promise.all(
        Array.from({ length: 6 }, () => record(body)),
      );
      expect(replies.map(({ status }) => status)).toEqual(Array(6).fill(201));
      expect(new Set(replies.map((reply) => reply.body.id)).size).toBe(1);
      expect(await savedCount()).toBe(1);
    });

    it('two corrections at once with one ID save one correction', async () => {
      const target = await record(sent());
      const body = sent({ amountCents: 5_000 });
      const replies = await Promise.all(
        Array.from({ length: 4 }, () => correct(target.body.id, body)),
      );
      expect(replies.map(({ status }) => status)).toEqual(Array(4).fill(201));
      expect(await savedCount()).toBe(2);
    });

    it.each([
      ['another amount', { amountCents: 100_001 }],
      ['the other direction', { kind: 'CASH_OUT', purpose: 'GCASH_RECEIVED' }],
      ['no purpose', { purpose: undefined, description: 'x' }],
    ])('refuses a used ID with %s', async (_name, values) => {
      const body = sent({ description: 'x' });
      await record(body);
      expect(await record({ ...body, ...values })).toMatchObject({
        status: 409,
        body: { reason: 'ALREADY_SAVED_DIFFERENTLY' },
      });
      expect(await savedCount()).toBe(1);
    });
  });

  describe('Constraint_InvalidRow_IsRefusedByDatabase', () => {
    it.each([
      ['a purpose on an expense', 'EXPENSE', 'GCASH_SENT'],
      ['a purpose on an expense', 'EXPENSE', 'GCASH_RECEIVED'],
      ['GCash sent that lowers the drawer', 'CASH_OUT', 'GCASH_SENT'],
      ['GCash received that raises the drawer', 'CASH_IN', 'GCASH_RECEIVED'],
    ])('%s (%s, %s)', async (_name, kind, purpose) => {
      await expect(
        prisma.$executeRawUnsafe(
          `INSERT INTO cash_movements (id, trading_day_id, kind, purpose, amount_cents, description)
           VALUES ($1::uuid, $2::uuid, $3::"CashMovementKind", $4::"CashMovementPurpose", 100, '')`,
          randomUUID(),
          dayId,
          kind,
          purpose,
        ),
      ).rejects.toThrow(/cash_movements_purpose_check/);
    });

    it('gives an entry of the version before this one the ordinary purpose', async () => {
      const id = randomUUID();
      await prisma.$executeRawUnsafe(
        `INSERT INTO cash_movements (id, trading_day_id, kind, amount_cents, description)
         VALUES ($1::uuid, $2::uuid, 'CASH_IN', 100, 'Old version')`,
        id,
        dayId,
      );
      const list = await send('GET', '/trading-day/current/cash-movements', undefined, 'staff');
      expect(list.body.movements).toEqual([
        expect.objectContaining({ id, purpose: 'ORDINARY' }),
      ]);
    });
  });

  describe('the suggestion from online sales', () => {
    it('GcashSuggestion_ReceivedAndSent_AddsAndSubtracts', async () => {
      await sellOnline(63_600);
      const saved = await record(sent({ amountCents: 9_900 }));
      await correct(saved.body.id, sent({ amountCents: 5_400 }));
      await closeDay();
      expect(await suggestion()).toEqual({
        businessDate: DAY,
        grossSalesCents: 63_600,
        suggestedAmountCents: null,
      });

      expect((await turnOn()).status).toBe(200);
      expect(await suggestion()).toEqual({
        businessDate: DAY,
        grossSalesCents: 63_600,
        suggestedAmountCents: 58_200,
        gcash: {
          onlineSalesCents: 63_600,
          receivedCents: 0,
          sentCents: 5_400,
          shortfallCents: 0,
        },
      });
    });

    it('adds GCash received, and leaves ordinary cash out of it', async () => {
      await sellOnline(63_600);
      await record(received({ amountCents: 1_000 }));
      await record(
        sent({ purpose: 'ORDINARY', amountCents: 7_700, description: 'Coins' }),
      );
      await closeDay();
      await turnOn();
      expect(await suggestion()).toMatchObject({
        suggestedAmountCents: 64_600,
        gcash: { receivedCents: 1_000, sentCents: 0 },
      });
    });

    it('GcashSuggestion_MoreSentThanReceived_SuggestsZeroAndReportsRest', async () => {
      await record(sent({ amountCents: 20_000 }));
      await closeDay();
      await turnOn();
      expect(await suggestion()).toMatchObject({
        suggestedAmountCents: 0,
        gcash: { onlineSalesCents: 0, sentCents: 20_000, shortfallCents: 20_000 },
      });
      expect((await saveDeposit(deposit(0))).status).toBe(201);
      expect(
        await prisma.journalWithdrawal.count({ where: { ledgerId } }),
      ).toBe(0);
    });

    it('GcashSuggestion_OlderOnlineSaleCancelled_ReducesTodaysAmount', async () => {
      const today = dayId;
      dayId = await openDay(EARLIER_DAY, TradingDayStatus.CLOSED);
      const older = await sellOnline(70_000);
      dayId = today;
      await sellOnline(50_000);
      await sellOnline(-70_000, older);
      await closeDay();
      await turnOn();
      expect(await suggestion()).toMatchObject({
        suggestedAmountCents: 0,
        gcash: { onlineSalesCents: -20_000, shortfallCents: 20_000 },
      });
      expect(await suggestion(EARLIER_DAY)).toMatchObject({
        suggestedAmountCents: 70_000,
      });
    });

    it('leaves out a day that is still open', async () => {
      await sellOnline(63_600);
      await turnOn();
      expect(await suggestion()).toBeUndefined();
    });

    it('GcashDeposit_SavedTwice_KeepsOneDeposit', async () => {
      await sellOnline(58_200);
      await closeDay();
      await turnOn();
      const body = deposit(58_200);
      const replies = await Promise.all([
        saveDeposit(body),
        saveDeposit(body),
        saveDeposit(body),
      ]);
      expect(replies.map(({ status }) => status)).toEqual([201, 201, 201]);
      expect(await deposits()).toEqual([58_200]);
      expect(await saveDeposit(deposit(58_200))).toMatchObject({
        status: 409,
        body: { reason: 'DUPLICATE_JOURNAL_DEPOSIT' },
      });
      expect(await deposits()).toEqual([58_200]);
    });

    it('GcashDeposit_LaterSwapCorrection_DoesNotChangeSavedAmount', async () => {
      await sellOnline(63_600);
      const swap = await record(sent({ amountCents: 5_400 }));
      await closeDay();
      await turnOn();
      await saveDeposit(deposit((await suggestion()).suggestedAmountCents));
      // The app refuses this on a closed day, so only the database can do it.
      await prisma.cashMovement.create({
        data: {
          tradingDayId: dayId,
          amendsCashMovementId: swap.body.id,
          kind: 'CASH_IN',
          purpose: 'GCASH_SENT',
          amountCents: 10_000,
          description: '',
        },
      });
      expect(await deposits()).toEqual([58_200]);
      expect(await suggestion()).toBeUndefined();
      await turnOn('NONE');
      expect(await deposits()).toEqual([58_200]);
    });
  });

  describe('the owner switches the suggestion', () => {
    it('on, again, and off', async () => {
      await sellOnline(63_600);
      await closeDay();
      for (const kind of ['ONLINE_SALES', 'ONLINE_SALES', 'NONE']) {
        const reply = await turnOn(kind);
        expect(reply).toMatchObject({
          status: 200,
          body: { id: ledgerId, suggestionKind: kind, balanceCents: 0 },
        });
        const stored = await send('GET', `/journal/ledgers/${ledgerId}`);
        expect(stored.body.suggestionKind).toBe(kind);
      }
      expect(await suggestion()).toEqual({
        businessDate: DAY,
        grossSalesCents: 63_600,
        suggestedAmountCents: null,
      });
    });

    it('but never for Rent or Chair, and to nothing else', async () => {
      for (const kind of [
        'RENT_PERCENT_OF_ROUNDED_GROSS',
        'CHAIR_FLAT_ABOVE_THRESHOLD',
      ] as const) {
        expect((await turnOn(kind)).status).toBe(400);
        await prisma.journalLedger.update({
          where: { id: ledgerId },
          data: { suggestionKind: kind },
        });
        for (const next of ['ONLINE_SALES', 'NONE']) {
          expect(await turnOn(next)).toMatchObject({
            status: 400,
            body: { reason: 'LEDGER_HAS_ITS_OWN_RULE' },
          });
        }
        await prisma.journalLedger.update({
          where: { id: ledgerId },
          data: { suggestionKind: 'NONE' },
        });
      }
      expect((await turnOn('')).status).toBe(400);
      const unknown = await send(
        'PUT',
        `/journal/ledgers/${randomUUID()}/suggestion`,
        { suggestionKind: 'NONE' },
      );
      expect(unknown.status).toBe(404);
    });

    it('has no rate, so an older page that shows the Chair form is refused', async () => {
      await turnOn();
      const rate = `/journal/ledgers/${ledgerId}/rate`;
      expect((await send('GET', rate)).body).toBeNull();
      expect(
        await send('PUT', rate, {
          chairAmountCents: 100,
          chairThresholdCents: 100,
        }),
      ).toMatchObject({
        status: 400,
        body: { reason: 'LEDGER_HAS_NO_SUGGESTION_RATE' },
      });
      expect(
        await prisma.journalSuggestionRate.count({ where: { ledgerId } }),
      ).toBe(0);
    });
  });

  it('Access_StaffRole_IsRefusedOnEveryOwnerRoute', async () => {
    for (const [method, route, body] of [
      ['PUT', `/journal/ledgers/${ledgerId}/suggestion`, { suggestionKind: 'ONLINE_SALES' }],
      ['GET', '/journal/ledgers', undefined],
      ['GET', `/journal/ledgers/${ledgerId}`, undefined],
      ['GET', `/journal/ledgers/${ledgerId}/missing-days`, undefined],
      ['GET', `/journal/ledgers/${ledgerId}/rate`, undefined],
      ['POST', `/journal/ledgers/${ledgerId}/deposits/bulk`, deposit(1)],
    ] as const) {
      expect((await send(method, route, body, 'staff')).status).toBe(403);
      const visitor = await fetch(`${url}${route}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      expect(visitor.status).toBe(401);
    }
    const ledger = await prisma.journalLedger.findUniqueOrThrow({
      where: { id: ledgerId },
      include: { deposits: true },
    });
    expect(ledger).toMatchObject({ suggestionKind: 'NONE', deposits: [] });
  });
});
