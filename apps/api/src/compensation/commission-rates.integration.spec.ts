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
import { CompensationService } from './compensation.service';

// Many steps in a row, on a database that can be busy.
jest.setTimeout(60_000);

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

/** Gross sales per business date. A band is each full 1,000 pesos. */
const GROSS: Record<string, number> = {
  '2096-03-04': 275_099,
  '2096-03-05': 299_999,
  '2096-03-09': 300_000,
  '2096-03-10': 300_000,
  '2096-03-20': 99_999,
};

describeWithDatabase('Commission rates by person and date', () => {
  const anaId = randomUUID();
  const benId = randomUUID();
  const adminId = randomUUID();
  const staffIds = { in: [anaId, benId] };
  let prisma: PrismaService;
  let pay: CompensationService;

  beforeAll(async () => {
    prisma = new PrismaService({
      datasources: { db: { url: testDatabaseUrl } },
    });
    await prisma.$connect();
    pay = new CompensationService(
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
        id: adminId,
        username: `rates-${adminId}`,
        displayName: 'Rates Admin',
        passwordHash: 'integration-test-only',
        role: Role.ADMIN,
      },
    });
    await prisma.staffMember.createMany({
      data: [
        { id: anaId, displayName: 'Rates Ana' },
        { id: benId, displayName: 'Rates Ben' },
      ],
    });
    for (const [businessDate, gross] of Object.entries(GROSS)) {
      await prisma.tradingDay.create({
        data: {
          businessDate: new Date(`${businessDate}T00:00:00.000Z`),
          status: TradingDayStatus.CLOSED,
          openedAt: new Date(`${businessDate}T01:00:00.000Z`),
          closedAt: new Date(`${businessDate}T12:00:00.000Z`),
          openingFloatCents: 0,
          openedByStaffMemberId: anaId,
          closedByStaffMemberId: anaId,
          sales: {
            create: {
              clientGeneratedId: randomUUID(),
              dayOrderNumber: 1,
              status: OrderStatus.COMPLETED,
              serviceType: ServiceType.DINE_IN,
              subtotalCents: gross,
              taxCents: 0,
              totalCents: gross,
              payments: {
                create: { method: PaymentMethod.CASH, amountCents: gross },
              },
            },
          },
        },
      });
    }
  });

  afterEach(async () => {
    const where = { staffMemberId: staffIds };
    await prisma.staffCommissionRate.deleteMany({ where });
    await prisma.staffCompensationEntry.deleteMany({ where });
  });

  afterAll(async () => {
    if (!prisma) return;
    const mine = { tradingDay: { openedByStaffMemberId: anaId } };
    await prisma.salePayment.deleteMany({ where: { sale: mine } });
    await prisma.sale.deleteMany({ where: mine });
    await prisma.tradingDay.deleteMany({
      where: { openedByStaffMemberId: anaId },
    });
    await prisma.staffMember.deleteMany({ where: { id: staffIds } });
    await prisma.user.delete({ where: { id: adminId } });
    await prisma.$disconnect();
  });

  const setRate = (staffId: string, effectiveFrom: string, amount: number) =>
    pay.upsertCommissionRate(
      staffId,
      { effectiveFrom, ratePerBandCents: cents(amount) },
      adminId,
    );

  /** The rate in force and the commission suggested for one person's day. */
  const suggestion = async (staffId: string, workDate: string) => {
    const day = await pay.getDailyGrossSuggestion(workDate, staffId);
    return [
      day.personalCommissionRateCents,
      day.suggestedPersonalCommissionCents,
    ];
  };

  const entry = (workDate: string, personalCommissionCents: number) => ({
    staffMemberId: anaId,
    workDate,
    salaryCents: cents(50_000),
    commissionCents: cents(10_000),
    personalCommissionCents: cents(personalCommissionCents),
  });

  it('uses the newest rate of that person on or before the day', async () => {
    await setRate(anaId, '2096-03-10', 3_333);
    await setRate(anaId, '2096-03-05', 2_051);
    await setRate(benId, '2096-03-01', 9_999);
    await setRate(anaId, '2096-04-01', 7_777);

    expect(await suggestion(anaId, '2096-03-04')).toEqual([null, 0]);
    expect(await suggestion(anaId, '2096-03-05')).toEqual([2_051, 4_102]);
    expect(await suggestion(anaId, '2096-03-09')).toEqual([2_051, 6_153]);
    expect(await suggestion(anaId, '2096-03-10')).toEqual([3_333, 9_999]);
    expect(await suggestion(benId, '2096-03-10')).toEqual([9_999, 29_997]);
  });

  it('counts only full bands of the sales of that day', async () => {
    await setRate(anaId, '2096-03-01', 2_051);

    expect(await suggestion(anaId, '2096-03-20')).toEqual([2_051, 0]);
    expect(await suggestion(anaId, '2096-03-21')).toEqual([2_051, 0]);
    const day = await pay.getDailyGrossSuggestion('2096-03-04', anaId);
    expect(day).toEqual(
      expect.objectContaining({
        hasBusinessDay: true,
        grossSalesCents: 275_099,
        suggestedCommissionCents: 10_000,
        suggestedPersonalCommissionCents: 4_102,
      }),
    );
  });

  it('replaces a rate on its own date and falls back when it is removed', async () => {
    await setRate(anaId, '2096-03-01', 2_051);
    await setRate(anaId, '2096-03-10', 3_333);
    const { id } = await setRate(anaId, '2096-03-10', 4_000);
    await setRate(benId, '2096-03-10', 9_999);

    expect(
      (await pay.listCommissionRates(anaId)).map((rate) => [
        rate.effectiveFrom,
        rate.ratePerBandCents,
      ]),
    ).toEqual([
      ['2096-03-01', 2_051],
      ['2096-03-10', 4_000],
    ]);

    await pay.removeCommissionRate(id);
    expect(await suggestion(anaId, '2096-03-10')).toEqual([2_051, 6_153]);
    expect(await suggestion(benId, '2096-03-10')).toEqual([9_999, 29_997]);
  });

  it('keeps saved pay when a rate changes, and lists the rates of the period', async () => {
    await setRate(anaId, '2096-02-01', 1_000);
    await setRate(anaId, '2096-03-05', 2_051);
    await setRate(benId, '2096-03-07', 9_999);
    await pay.create(entry('2096-03-05', 4_102), adminId);
    await pay.create(entry('2096-03-09', 6_153), adminId);
    await setRate(anaId, '2096-03-05', 8_000);
    await setRate(anaId, '2096-03-10', 3_333);
    await setRate(anaId, '2096-03-11', 5_000);

    const payslip = await pay.getPayslip({
      staffMemberId: anaId,
      from: '2096-03-05',
      to: '2096-03-10',
    });

    expect(payslip.personalCommissionRates).toEqual([
      { effectiveFrom: '2096-03-05', ratePerBandCents: 8_000 },
      { effectiveFrom: '2096-03-10', ratePerBandCents: 3_333 },
    ]);
    expect(payslip.entries.map((row) => row.dailyTotalCents)).toEqual([
      64_102, 66_153,
    ]);
    expect(payslip).toEqual(
      expect.objectContaining({
        salaryTotalCents: 100_000,
        commissionTotalCents: 20_000,
        personalCommissionTotalCents: 10_255,
        netPayableCents: 130_255,
      }),
    );
  });

  it('keeps one rate when two people save the same date at once', async () => {
    const saved = await Promise.all(
      [2_000, 2_100, 2_200].map((amount) =>
        setRate(anaId, '2096-03-05', amount),
      ),
    );
    const rates = await pay.listCommissionRates(anaId);
    expect(rates).toHaveLength(1);
    expect(saved.map((rate) => rate.id)).toEqual(Array(3).fill(rates[0]!.id));
  });

  it('pays a day once when two people record it at once', async () => {
    const results = await Promise.allSettled([
      pay.create(entry('2096-03-09', 1), adminId),
      pay.create(entry('2096-03-09', 2), adminId),
    ]);

    expect(
      results.flatMap((result) =>
        result.status === 'rejected'
          ? [(result.reason as Error).message]
          : [],
      ),
    ).toEqual([
      'A compensation entry already exists for Rates Ana on 2096-03-09',
    ]);
    expect(await pay.list({ staffMemberId: anaId })).toHaveLength(1);
  });
});
