import type { AddressInfo } from 'node:net';
import type { ExecutionContext } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Role } from '@coffee-shop/shared';
import { AppModule } from './app.module';
import { JwtAuthGuard } from './auth/jwt-auth.guard';
import { RolesGuard } from './auth/roles.guard';
import { CompensationService } from './compensation/compensation.service';
import { configureApp } from './configure-app';
import { JournalService } from './journal/journal.service';
import { OrdersService } from './orders/orders.service';
import { PrismaService } from './prisma/prisma.service';
import { TradingDayService } from './trading-day/trading-day.service';

const ID = '9e55c455-879c-4ea8-8365-433e0e2cf4a3';
const DATE = '2026-08-15';

type Body = Record<string, unknown>;

interface Save {
  name: string;
  path: string;
  method?: 'PATCH';
  /** The service call a good request ends in. */
  service: keyof typeof services;
  call: string;
  body: Body;
  /** Fields that must be sent. */
  required: string[];
  /** Fields that hold a whole number, in centavos or pieces. */
  wholeNumbers: string[];
}

const services = {
  orders: {
    create: jest.fn(),
    addLine: jest.fn(),
    updateLine: jest.fn(),
    complete: jest.fn(),
    void: jest.fn(),
  },
  days: {
    open: jest.fn(),
    close: jest.fn(),
    recordCashMovement: jest.fn(),
    amendCashMovement: jest.fn(),
  },
  compensation: {
    create: jest.fn(),
    createAdjustment: jest.fn(),
    upsertCommissionRate: jest.fn(),
    getDailyGrossSuggestion: jest.fn(),
  },
  journal: {
    createDeposit: jest.fn(),
    createWithdrawal: jest.fn(),
    createDepositsBulk: jest.fn(),
  },
} as const;

const movement = {
  clientGeneratedId: ID,
  kind: 'EXPENSE',
  amountCents: 500,
  description: 'Ice',
};

const saves: Save[] = [
  {
    name: 'a new order',
    path: '/orders',
    service: 'orders',
    call: 'create',
    body: { clientGeneratedId: ID, deviceId: 'till', productVariantId: ID },
    required: ['clientGeneratedId', 'deviceId', 'productVariantId'],
    wholeNumbers: ['quantity', 'freeUpsizeCount'],
  },
  {
    name: 'an added item',
    path: `/orders/${ID}/lines`,
    service: 'orders',
    call: 'addLine',
    body: { productVariantId: ID },
    required: ['productVariantId'],
    wholeNumbers: ['quantity', 'freeUpsizeCount'],
  },
  {
    name: 'an edited item',
    path: `/orders/${ID}/lines/${ID}`,
    method: 'PATCH',
    service: 'orders',
    call: 'updateLine',
    body: { quantity: 2 },
    required: [],
    wholeNumbers: ['quantity', 'freeUpsizeCount'],
  },
  {
    name: 'a payment',
    path: `/orders/${ID}/complete`,
    service: 'orders',
    call: 'complete',
    body: { payments: [{ method: 'CASH', amountCents: 15_000 }] },
    required: ['payments'],
    wholeNumbers: ['cashReceivedCents', 'cashTipCents', 'changeOwedCents'],
  },
  {
    name: 'a void',
    path: `/orders/${ID}/void`,
    service: 'orders',
    call: 'void',
    body: { clientGeneratedId: ID, deviceId: 'till', voidReason: 'Mistake' },
    required: ['clientGeneratedId', 'deviceId', 'voidReason'],
    wholeNumbers: [],
  },
  {
    name: 'the opening of a day',
    path: '/trading-day/open',
    service: 'days',
    call: 'open',
    body: {
      businessDate: DATE,
      dayType: 'NORMAL',
      openingFloatCents: 0,
      openedByStaffMemberId: ID,
    },
    required: ['dayType', 'openingFloatCents', 'openedByStaffMemberId'],
    wholeNumbers: ['openingFloatCents'],
  },
  {
    name: 'the closing of a day',
    path: '/trading-day/close',
    service: 'days',
    call: 'close',
    body: {
      clientGeneratedId: ID,
      actualCashCents: 0,
      closedByStaffMemberId: ID,
    },
    required: ['clientGeneratedId', 'actualCashCents', 'closedByStaffMemberId'],
    wholeNumbers: ['actualCashCents'],
  },
  {
    name: 'a cash entry',
    path: '/trading-day/cash-movements',
    service: 'days',
    call: 'recordCashMovement',
    body: movement,
    required: Object.keys(movement),
    wholeNumbers: ['amountCents'],
  },
  {
    name: 'a corrected cash entry',
    path: `/trading-day/cash-movements/${ID}/amendments`,
    service: 'days',
    call: 'amendCashMovement',
    body: movement,
    required: Object.keys(movement),
    wholeNumbers: ['amountCents'],
  },
  {
    name: 'a pay record',
    path: '/compensation/entries',
    service: 'compensation',
    call: 'create',
    body: {
      staffMemberId: ID,
      workDate: DATE,
      salaryCents: 50_000,
      commissionCents: 0,
    },
    required: ['staffMemberId', 'workDate', 'salaryCents', 'commissionCents'],
    wholeNumbers: ['salaryCents', 'commissionCents', 'personalCommissionCents'],
  },
  {
    name: 'a pay adjustment',
    path: '/compensation/adjustments',
    service: 'compensation',
    call: 'createAdjustment',
    body: {
      staffMemberId: ID,
      kind: 'BONUS',
      effectiveDate: DATE,
      amountCents: 100,
      description: 'Extra shift',
    },
    required: [
      'staffMemberId',
      'kind',
      'effectiveDate',
      'amountCents',
      'description',
    ],
    wholeNumbers: ['amountCents'],
  },
  {
    name: 'a commission rate',
    path: `/compensation/staff/${ID}/commission-rates`,
    service: 'compensation',
    call: 'upsertCommissionRate',
    body: { effectiveFrom: DATE, ratePerBandCents: 2_000 },
    required: ['effectiveFrom', 'ratePerBandCents'],
    wholeNumbers: ['ratePerBandCents'],
  },
  {
    name: 'a journal deposit',
    path: `/journal/ledgers/${ID}/deposits`,
    service: 'journal',
    call: 'createDeposit',
    body: { businessDate: DATE, amountCents: 0 },
    required: ['businessDate', 'amountCents'],
    wholeNumbers: ['amountCents'],
  },
  {
    name: 'a journal withdrawal',
    path: `/journal/ledgers/${ID}/withdrawals`,
    service: 'journal',
    call: 'createWithdrawal',
    body: { withdrawnOn: DATE, amountCents: 100 },
    required: ['withdrawnOn', 'amountCents'],
    wholeNumbers: ['amountCents'],
  },
];

/**
 * Sends real requests through the settings of the running API. The services are
 * replaced, so a call that reaches one is a request that was let through.
 */
describe('Request checks on every save of money', () => {
  const originalEnvironment = { ...process.env };
  let app: NestExpressApplication;
  let url: string;

  beforeAll(async () => {
    process.env.JWT_SECRET = 'test-jwt-secret-with-at-least-32-characters';
    const signedIn = {
      canActivate: (context: ExecutionContext) => {
        context.switchToHttp().getRequest().user = { id: ID, role: Role.ADMIN };
        return true;
      },
    };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue({})
      .overrideProvider(OrdersService)
      .useValue(services.orders)
      .overrideProvider(TradingDayService)
      .useValue(services.days)
      .overrideProvider(CompensationService)
      .useValue(services.compensation)
      .overrideProvider(JournalService)
      .useValue(services.journal)
      .overrideGuard(JwtAuthGuard)
      .useValue(signedIn)
      .overrideGuard(RolesGuard)
      .useValue(signedIn)
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({
      logger: false,
    });
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  });

  beforeEach(() => jest.clearAllMocks());

  afterAll(async () => {
    await app.close();
    process.env = originalEnvironment;
  });

  const callOf = ({ service, call }: Pick<Save, 'service' | 'call'>) =>
    (services[service] as Record<string, jest.Mock>)[call]!;

  async function send(save: Save, body: Body): Promise<number> {
    const response = await fetch(`${url}${save.path}`, {
      method: save.method ?? 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return response.status;
  }

  describe.each(saves)('$name', (save) => {
    const refused = async (body: Body) => {
      expect({ body, status: await send(save, body) }).toEqual({
        body,
        status: 400,
      });
      expect(callOf(save)).not.toHaveBeenCalled();
    };

    it('is let through when it is complete', async () => {
      expect(await send(save, save.body)).toBeLessThan(300);
      expect(callOf(save)).toHaveBeenCalledTimes(1);
    });

    it('is refused with a field the API does not know', async () => {
      await refused({ ...save.body, totalCents: 1 });
    });

    it('is refused when a number is not whole', async () => {
      for (const field of save.wholeNumbers) {
        for (const wrong of ['100', 100.5, -1, true, [100]]) {
          await refused({ ...save.body, [field]: wrong });
        }
      }
    });

    it('is refused when a needed field is missing or empty', async () => {
      for (const field of save.required) {
        await refused({ ...save.body, [field]: undefined });
        await refused({ ...save.body, [field]: null });
      }
    });
  });

  it('checks each payment inside a payment request', async () => {
    const save = saves.find(({ call }) => call === 'complete')!;
    for (const payment of [
      { method: 'CASH', amountCents: '15000' },
      { method: 'CASH', amountCents: -1 },
      { method: 'CASH' },
      { method: 'CHEQUE', amountCents: 15_000 },
      { method: 'CASH', amountCents: 15_000, paid: true },
      'CASH',
    ]) {
      expect([payment, await send(save, { payments: [payment] })]).toEqual([
        payment,
        400,
      ]);
    }
    expect(services.orders.complete).not.toHaveBeenCalled();
  });

  it('checks each day inside a journal catch-up', async () => {
    const save: Save = {
      name: 'a catch-up',
      path: `/journal/ledgers/${ID}/deposits/bulk`,
      service: 'journal',
      call: 'createDepositsBulk',
      body: { deposits: [{ businessDate: DATE, amountCents: 0 }] },
      required: [],
      wholeNumbers: [],
    };
    expect(await send(save, save.body)).toBe(201);
    callOf(save).mockClear();
    for (const deposit of [
      { businessDate: DATE },
      { businessDate: '2026-02-30', amountCents: 0 },
      { businessDate: DATE, amountCents: '5' },
      { businessDate: DATE, amountCents: 5, ledgerId: ID },
    ]) {
      expect([deposit, await send(save, { deposits: [deposit] })]).toEqual([
        deposit,
        400,
      ]);
    }
    expect(callOf(save)).not.toHaveBeenCalled();
  });

  it('fills in what a till may leave out of a new order', async () => {
    await send(saves[0]!, saves[0]!.body);
    expect(services.orders.create).toHaveBeenCalledWith({
      ...saves[0]!.body,
      quantity: 1,
      discountKind: 'NONE',
      preferences: [],
      freeUpsizeCount: 0,
      serviceType: 'DINE_IN',
    });
  });

  it('checks the search part of an address too', async () => {
    const ask = async (search: string) =>
      (await fetch(`${url}/compensation/daily-gross?${search}`)).status;

    expect(await ask(`workDate=${DATE}`)).toBe(200);
    expect(await ask(`workDate=${DATE}&rate=5`)).toBe(400);
    expect(await ask('workDate=yesterday')).toBe(400);
    expect(await ask('')).toBe(400);
    expect(services.compensation.getDailyGrossSuggestion).toHaveBeenCalledTimes(
      1,
    );
  });

  it('refuses an address with an order ID that is not one', async () => {
    expect(
      await send({ ...saves[3]!, path: '/orders/12/complete' }, saves[3]!.body),
    ).toBe(400);
    expect(services.orders.complete).not.toHaveBeenCalled();
  });
});
