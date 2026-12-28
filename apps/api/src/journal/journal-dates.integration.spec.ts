import { randomUUID } from 'node:crypto';
import { cents } from '@coffee-shop/shared';
import {
  OrderStatus,
  PaymentMethod,
  Role,
  ServiceType,
  TradingDayStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ReportingService } from '../reporting/reporting.service';
import { JournalService } from './journal.service';

// Many steps in a row, on a database that can be busy.
jest.setTimeout(60_000);

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

const START = '2096-04-02';
const CLOSED = ['2096-04-01', '2096-04-02', '2096-04-03', '2096-04-04'];
const STILL_OPEN = '2096-04-05';
const NO_DAY = '2096-04-06';

describeWithDatabase('Journal dates against Postgres', () => {
  const userId = randomUUID();
  const staffId = randomUUID();
  const ledgerId = randomUUID();
  const otherLedgerId = randomUUID();
  const ledgerIds = { in: [ledgerId, otherLedgerId] };
  let prisma: PrismaService;
  let journal: JournalService;

  beforeAll(async () => {
    prisma = new PrismaService({
      datasources: { db: { url: testDatabaseUrl } },
    });
    await prisma.$connect();
    journal = new JournalService(
      prisma,
      new ReportingService(
        prisma,
        undefined as never,
        undefined as never,
        undefined as never,
      ),
    );
    await prisma.user.create({
      data: {
        id: userId,
        username: `journal-dates-${userId}`,
        displayName: 'Journal Dates Admin',
        passwordHash: 'integration-test-only',
        role: Role.ADMIN,
      },
    });
    await prisma.staffMember.create({
      data: { id: staffId, displayName: 'Journal Dates Staff' },
    });
    await prisma.tradingDay.createMany({
      data: [...CLOSED, STILL_OPEN].map((date) => ({
        businessDate: new Date(`${date}T00:00:00.000Z`),
        status:
          date === STILL_OPEN ? TradingDayStatus.OPEN : TradingDayStatus.CLOSED,
        openedAt: new Date(`${date}T01:00:00.000Z`),
        closedAt:
          date === STILL_OPEN ? null : new Date(`${date}T12:00:00.000Z`),
        openingFloatCents: 0,
        openedByStaffMemberId: staffId,
      })),
    });
  });

  beforeEach(async () => {
    await prisma.journalLedger.createMany({
      data: [ledgerId, otherLedgerId].map((id) => ({
        id,
        name: `Journal dates ${id}`,
        startDate: new Date(`${START}T00:00:00.000Z`),
        startingBalanceCents: 1_000,
        suggestionKind: 'NONE' as const,
      })),
    });
  });

  afterEach(async () => {
    await prisma.journalDeposit.deleteMany({ where: { ledgerId: ledgerIds } });
    await prisma.journalWithdrawal.deleteMany({
      where: { ledgerId: ledgerIds },
    });
    await prisma.journalSuggestionRate.deleteMany({
      where: { ledgerId: ledgerIds },
    });
    await prisma.journalLedger.deleteMany({ where: { id: ledgerIds } });
  });

  afterAll(async () => {
    if (!prisma) return;
    const mine = { tradingDay: { openedByStaffMemberId: staffId } };
    await prisma.salePayment.deleteMany({ where: { sale: mine } });
    await prisma.sale.deleteMany({ where: mine });
    await prisma.tradingDay.deleteMany({
      where: { openedByStaffMemberId: staffId },
    });
    await prisma.staffMember.delete({ where: { id: staffId } });
    await prisma.user.delete({ where: { id: userId } });
    await prisma.$disconnect();
  });

  const row = (businessDate: string, amountCents = 500) => ({
    businessDate,
    amountCents: cents(amountCents),
  });
  const deposit = (date: string, amount = 500, ledger = ledgerId) =>
    journal.createDeposit(ledger, row(date, amount), userId);

  const BEFORE_START = `on or after the ledger start date (${START})`;
  const NOT_CLOSED = 'must identify a closed business day';

  it('takes a deposit only for a closed day from the start date on', async () => {
    await expect(deposit('2096-04-01')).rejects.toThrow(BEFORE_START);
    await expect(deposit(STILL_OPEN)).rejects.toThrow(NOT_CLOSED);
    await expect(deposit(NO_DAY)).rejects.toThrow(NOT_CLOSED);

    expect((await deposit(START)).businessDate).toBe(START);
    expect((await journal.getLedger(ledgerId)).deposits).toHaveLength(1);
  });

  it('holds an edited deposit to the same dates', async () => {
    const { id } = await deposit('2096-04-03');
    const move = (date: string) =>
      journal.updateDeposit(id, { ...row(date), note: null }, userId);

    await expect(move('2096-04-01')).rejects.toThrow(BEFORE_START);
    await expect(move(STILL_OPEN)).rejects.toThrow(NOT_CLOSED);
    await expect(move(NO_DAY)).rejects.toThrow(NOT_CLOSED);
    expect((await move('2096-04-04')).businessDate).toBe('2096-04-04');
  });

  it('saves no day of a catch-up when one of its dates is wrong', async () => {
    for (const wrong of ['2096-04-01', STILL_OPEN, NO_DAY]) {
      await expect(
        journal.createDepositsBulk(
          ledgerId,
          { deposits: [row('2096-04-03'), row(wrong)] },
          userId,
        ),
      ).rejects.toThrow('businessDate must');
    }
    expect((await journal.getLedger(ledgerId)).deposits).toEqual([]);
  });

  it('keeps the start date at or before the first deposit of that ledger', async () => {
    await deposit('2096-04-04');
    await deposit('2096-04-03');
    await deposit('2096-04-02', 500, otherLedgerId);
    const startOn = (startDate: string) =>
      journal.updateLedger(ledgerId, {
        startDate,
        startingBalanceCents: cents(0),
      });

    await expect(startOn('2096-04-04')).rejects.toThrow(
      'on or before the earliest recorded deposit (2096-04-03)',
    );
    expect((await startOn('2096-04-03')).startDate).toBe('2096-04-03');
  });

  it('keeps the day of a withdrawal, also after an edit', async () => {
    const input = { amountCents: cents(300), note: null };
    const { id } = await journal.createWithdrawal(
      ledgerId,
      { ...input, withdrawnOn: '2096-03-31' },
      userId,
    );
    const stored = async () => {
      const ledger = await journal.getLedger(ledgerId);
      return [ledger.withdrawals[0]!.withdrawnOn, ledger.balanceCents];
    };
    expect(await stored()).toEqual(['2096-03-31', 700]);

    await journal.updateWithdrawal(
      id,
      { withdrawnOn: '2096-04-02', amountCents: cents(1_200), note: null },
      userId,
    );
    expect(await stored()).toEqual(['2096-04-02', -200]);
  });

  it('suggests an amount at the rate of that ledger only', async () => {
    const day = '1999-03-02';
    await prisma.tradingDay.create({
      data: {
        businessDate: new Date(`${day}T00:00:00.000Z`),
        status: TradingDayStatus.CLOSED,
        openedAt: new Date(`${day}T01:00:00.000Z`),
        closedAt: new Date(`${day}T12:00:00.000Z`),
        openingFloatCents: 0,
        openedByStaffMemberId: staffId,
        sales: {
          create: {
            clientGeneratedId: randomUUID(),
            dayOrderNumber: 1,
            status: OrderStatus.COMPLETED,
            serviceType: ServiceType.DINE_IN,
            subtotalCents: 90_000,
            taxCents: 0,
            totalCents: 90_000,
            payments: {
              create: { method: PaymentMethod.CASH, amountCents: 90_000 },
            },
          },
        },
      },
    });
    await prisma.journalLedger.updateMany({
      where: { id: ledgerIds },
      data: {
        suggestionKind: 'CHAIR_FLAT_ABOVE_THRESHOLD',
        startDate: new Date('1999-03-01T00:00:00.000Z'),
      },
    });
    await prisma.journalSuggestionRate.createMany({
      data: [
        { ledgerId, chairAmountCents: 700, from: '1999-03-01' },
        { ledgerId: otherLedgerId, chairAmountCents: 900, from: day },
      ].map(({ from, ...rate }) => ({
        ...rate,
        chairThresholdCents: 50_000,
        effectiveFrom: new Date(`${from}T00:00:00.000Z`),
      })),
    });
    const suggested = async (ledger: string) =>
      (await journal.getMissingDays(ledger)).find(
        ({ businessDate }) => businessDate === day,
      );

    expect(await suggested(ledgerId)).toEqual({
      businessDate: day,
      grossSalesCents: 90_000,
      suggestedAmountCents: 700,
    });
    expect((await suggested(otherLedgerId))?.suggestedAmountCents).toBe(900);
    expect(await journal.getRate(ledgerId)).toEqual(
      expect.objectContaining({ chairAmountCents: 700 }),
    );
  });

  it('keeps one deposit when two people record the same day at once', async () => {
    const results = await Promise.allSettled([
      deposit('2096-04-03', 100),
      deposit('2096-04-03', 200),
      deposit('2096-04-03', 300),
    ]);
    const message = 'A deposit is already recorded for 2096-04-03';

    expect(
      results.flatMap((result) =>
        result.status === 'rejected'
          ? [(result.reason as Error).message]
          : [],
      ),
    ).toEqual([message, message]);
    expect((await journal.getLedger(ledgerId)).deposits).toHaveLength(1);
  });
});
