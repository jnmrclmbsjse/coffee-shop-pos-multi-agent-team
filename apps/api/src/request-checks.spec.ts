import type { AddressInfo } from 'node:net';
import type { ExecutionContext } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Role } from '@coffee-shop/shared';
import { AppModule } from './app.module';
import { JwtAuthGuard } from './auth/jwt-auth.guard';
import { RolesGuard } from './auth/roles.guard';
import { CatalogService } from './catalog/catalog.service';
import { CompensationService } from './compensation/compensation.service';
import { configureApp } from './configure-app';
import { IngredientGuideService } from './inventory/ingredient-guide.service';
import { JournalService } from './journal/journal.service';
import { OrdersService } from './orders/orders.service';
import { PrismaService } from './prisma/prisma.service';
import { StaffService } from './staff/staff.service';
import { TradingDayService } from './trading-day/trading-day.service';

// Starts the whole API, which can take a while on a busy machine.
jest.setTimeout(60_000);

const ID = '9e55c455-879c-4ea8-8365-433e0e2cf4a3';
const DATE = '2026-08-15';

type Body = Record<string, unknown>;

interface Save {
  name: string;
  path: string;
  method?: 'PATCH' | 'PUT';
  /** The service call a good request ends in. */
  service: keyof typeof services;
  call: string;
  body: Body;
  /** Fields that must be sent. */
  required: string[];
  /** Fields that hold a whole number, in centavos or pieces. */
  wholeNumbers: string[];
  /** Set for a balance, which can start below zero. */
  mayBeNegative?: true;
}

const services = {
  orders: {
    create: jest.fn(),
    addLine: jest.fn(),
    updateLine: jest.fn(),
    incrementLine: jest.fn(),
    decrementLine: jest.fn(),
    complete: jest.fn(),
    void: jest.fn(),
  },
  days: {
    open: jest.fn(),
    close: jest.fn().mockResolvedValue({ id: 'closing-1' }),
    recordCashMovement: jest.fn(),
    amendCashMovement: jest.fn(),
  },
  compensation: {
    create: jest.fn(),
    update: jest.fn(),
    createAdjustment: jest.fn(),
    updateAdjustment: jest.fn(),
    upsertCommissionRate: jest.fn(),
    getDailyGrossSuggestion: jest.fn(),
  },
  journal: {
    createLedger: jest.fn(),
    updateLedger: jest.fn(),
    updateRate: jest.fn(),
    createDeposit: jest.fn(),
    updateDeposit: jest.fn(),
    createWithdrawal: jest.fn(),
    updateWithdrawal: jest.fn(),
    createDepositsBulk: jest.fn(),
  },
  staff: {
    create: jest.fn(),
    update: jest.fn(),
  },
  catalog: {
    createProduct: jest.fn(),
    updateProduct: jest.fn(),
  },
} as const;

const movement = {
  clientGeneratedId: ID,
  kind: 'EXPENSE',
  amountCents: 500,
  description: 'Ice',
};

const size = { name: 'Large', priceCents: 15_000, sortWeight: 1, active: true };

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
    name: 'one more of an item',
    path: `/orders/${ID}/lines/${ID}/increment`,
    service: 'orders',
    call: 'incrementLine',
    body: { requestId: ID },
    required: [],
    wholeNumbers: [],
  },
  {
    name: 'one less of an item',
    path: `/orders/${ID}/lines/${ID}/decrement`,
    service: 'orders',
    call: 'decrementLine',
    body: { requestId: ID },
    required: [],
    wholeNumbers: [],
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
    name: 'an edited pay record',
    path: `/compensation/entries/${ID}`,
    method: 'PATCH',
    service: 'compensation',
    call: 'update',
    body: { salaryCents: 50_000, commissionCents: 0 },
    required: ['salaryCents', 'commissionCents'],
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
    name: 'an edited pay adjustment',
    path: `/compensation/adjustments/${ID}`,
    method: 'PATCH',
    service: 'compensation',
    call: 'updateAdjustment',
    body: {
      effectiveDate: DATE,
      amountCents: 100,
      description: 'Extra shift',
    },
    required: ['effectiveDate', 'amountCents', 'description'],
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
    name: 'a new ledger',
    path: '/journal/ledgers',
    service: 'journal',
    call: 'createLedger',
    body: { name: 'Rent', startDate: DATE },
    required: ['name', 'startDate'],
    wholeNumbers: ['startingBalanceCents'],
    mayBeNegative: true,
  },
  {
    name: 'an edited ledger',
    path: `/journal/ledgers/${ID}`,
    method: 'PATCH',
    service: 'journal',
    call: 'updateLedger',
    body: { startDate: DATE, startingBalanceCents: -500 },
    required: ['startDate', 'startingBalanceCents'],
    wholeNumbers: ['startingBalanceCents'],
    mayBeNegative: true,
  },
  {
    name: 'a ledger rate',
    path: `/journal/ledgers/${ID}/rate`,
    method: 'PUT',
    service: 'journal',
    call: 'updateRate',
    body: { chairAmountCents: 700, chairThresholdCents: 50_000 },
    required: [],
    wholeNumbers: [
      'rentPercentBasisPoints',
      'chairAmountCents',
      'chairThresholdCents',
    ],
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
    name: 'an edited journal deposit',
    path: `/journal/deposits/${ID}`,
    method: 'PATCH',
    service: 'journal',
    call: 'updateDeposit',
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
  {
    name: 'an edited journal withdrawal',
    path: `/journal/withdrawals/${ID}`,
    method: 'PATCH',
    service: 'journal',
    call: 'updateWithdrawal',
    body: { withdrawnOn: DATE, amountCents: 100 },
    required: ['withdrawnOn', 'amountCents'],
    wholeNumbers: ['amountCents'],
  },
  {
    name: 'a new staff member with a base salary',
    path: '/staff',
    service: 'staff',
    call: 'create',
    body: { displayName: 'Ana', baseSalaryCents: 50_000 },
    required: ['displayName'],
    wholeNumbers: ['baseSalaryCents'],
  },
  {
    name: 'an edited base salary',
    path: `/staff/${ID}`,
    method: 'PATCH',
    service: 'staff',
    call: 'update',
    body: { baseSalaryCents: 50_000 },
    required: [],
    wholeNumbers: ['baseSalaryCents'],
  },
  {
    name: 'a new product',
    path: '/catalog/products',
    service: 'catalog',
    call: 'createProduct',
    body: {
      categoryId: ID,
      name: 'Latte',
      active: true,
      available: true,
      sizes: [size],
    },
    required: ['categoryId', 'name', 'active', 'available', 'sizes'],
    wholeNumbers: [],
  },
  {
    name: 'an edited product',
    path: `/catalog/products/${ID}`,
    method: 'PATCH',
    service: 'catalog',
    call: 'updateProduct',
    body: { sizes: [size] },
    required: [],
    wholeNumbers: [],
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
      .overrideProvider(IngredientGuideService)
      .useValue({ saveForClosing: jest.fn() })
      .overrideProvider(CompensationService)
      .useValue(services.compensation)
      .overrideProvider(JournalService)
      .useValue(services.journal)
      .overrideProvider(StaffService)
      .useValue(services.staff)
      .overrideProvider(CatalogService)
      .useValue(services.catalog)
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
        const wrongs = ['100', 100.5, true, [100]];
        for (const wrong of save.mayBeNegative ? wrongs : [...wrongs, -1]) {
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

  it.each(['createProduct', 'updateProduct'])(
    'checks the price of each size in %s',
    async (call) => {
      const save = saves.find((candidate) => candidate.call === call)!;
      for (const wrong of [
        { ...size, priceCents: '15000' },
        { ...size, priceCents: 150.5 },
        { ...size, priceCents: -1 },
        { ...size, priceCents: undefined },
        { ...size, costCents: 1 },
        'Large',
      ]) {
        const body = { ...save.body, sizes: [size, wrong] };
        expect([wrong, await send(save, body)]).toEqual([wrong, 400]);
      }
      expect(callOf(save)).not.toHaveBeenCalled();
    },
  );

  it('checks the load allowance inside a pay record', async () => {
    const save = saves.find(({ name }) => name === 'a pay record')!;
    const withAllowance = (loadAllowance: unknown) =>
      send(save, { ...save.body, loadAllowance });

    expect(await withAllowance({ amountCents: 100 })).toBe(201);
    callOf(save).mockClear();
    for (const wrong of [
      { amountCents: '100' },
      { amountCents: 100.5 },
      { amountCents: -1 },
      {},
      { amountCents: 100, paid: true },
      100,
    ]) {
      expect([wrong, await withAllowance(wrong)]).toEqual([wrong, 400]);
    }
    expect(callOf(save)).not.toHaveBeenCalled();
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
    const payment = saves.find(({ call }) => call === 'complete')!;
    expect(
      await send({ ...payment, path: '/orders/12/complete' }, payment.body),
    ).toBe(400);
    expect(services.orders.complete).not.toHaveBeenCalled();
  });
});
