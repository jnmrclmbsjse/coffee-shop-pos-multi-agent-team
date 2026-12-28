import { randomBytes, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import {
  DayType,
  PaymentMethod,
  Role,
  TradingDayStatus,
} from '@prisma/client';
import * as argon2 from 'argon2';
import { AppModule } from './app.module';
import { configureApp } from './configure-app';
import { PrismaService } from './prisma/prisma.service';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

const PASSWORD = 'correct horse battery staple';

interface Reply {
  status: number;
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}
type Body = Record<string, unknown>;

/** The database cannot keep these values, so the request check must stop them. */
describeWithDatabase('Values that the database cannot keep', () => {
  const originalEnvironment = { ...process.env };
  const tag = randomUUID().slice(0, 8);
  const userIds = { admin: randomUUID(), till: randomUUID() };
  const staffId = randomUUID();
  const newStaffId = randomUUID();
  const dayId = randomUUID();
  const dearestSizeId = randomUUID();
  const categoryId = randomUUID();
  const productId = randomUUID();
  const sizeId = randomUUID();
  const fieldId = randomUUID();
  const entryId = randomUUID();
  const ledgerId = randomUUID();
  const rentLedgerId = randomUUID();
  const stockCategoryId = randomUUID();
  const stockItemId = randomUUID();
  const cookies: Record<string, string> = {};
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
    await prisma.staffMember.create({
      data: { id: newStaffId, displayName: 'Without a login' },
    });
    await prisma.tradingDay.create({
      data: {
        id: dayId,
        businessDate: new Date('2099-10-01'),
        status: TradingDayStatus.OPEN,
        dayType: DayType.NORMAL,
        openedAt: new Date('2099-10-01'),
        openingFloatCents: 0,
        openedByStaffMemberId: staffId,
      },
    });
    await prisma.category.create({
      data: { id: categoryId, name: `Limits ${tag}`, sortWeight: 999 },
    });
    await prisma.product.create({
      data: {
        id: productId,
        sku: productId,
        name: 'Latte',
        categoryId,
        variants: {
          create: [
            { id: sizeId, name: 'Small', priceCents: 100, sortWeight: 1 },
            {
              id: dearestSizeId,
              name: 'Dearest',
              priceCents: 2_000_000,
              sortWeight: 2,
            },
          ],
        },
      },
    });
    await prisma.stockCategory.create({
      data: {
        id: stockCategoryId,
        name: `Limits ${tag}`,
        sortWeight: 999,
        items: {
          create: {
            id: stockItemId,
            sku: stockItemId,
            name: 'Straws',
            unit: 'pcs',
            countMethod: 'QUANTITY',
          },
        },
      },
    });
    await prisma.staffCustomFieldDefinition.create({
      data: {
        id: fieldId,
        label: `Shirt ${tag}`,
        fieldType: 'TEXT',
        sortOrder: 1,
      },
    });
    await prisma.staffCompensationEntry.create({
      data: {
        id: entryId,
        staffMemberId: staffId,
        workDate: new Date('2026-01-01'),
        salaryCents: 100,
        commissionCents: 100,
        personalCommissionCents: 300,
        createdByUserId: userIds.admin,
        updatedByUserId: userIds.admin,
      },
    });
    await prisma.journalLedger.createMany({
      data: [
        { id: ledgerId, suggestionKind: 'NONE' as const },
        {
          id: rentLedgerId,
          suggestionKind: 'RENT_PERCENT_OF_ROUNDED_GROSS' as const,
        },
      ].map((ledger) => ({
        ...ledger,
        name: `Limits ${ledger.id}`,
        startDate: new Date('2026-01-01'),
      })),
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

  afterAll(async () => {
    const ledgers = { ledgerId: { in: [ledgerId, rentLedgerId] } };
    await prisma.journalWithdrawal.deleteMany({ where: ledgers });
    await prisma.journalSuggestionRate.deleteMany({ where: ledgers });
    await prisma.journalLedger.deleteMany({
      where: { id: ledgers.ledgerId },
    });
    const inDay = { tradingDayId: dayId };
    await prisma.salePayment.deleteMany({ where: { sale: inDay } });
    await prisma.saleLine.deleteMany({ where: { sale: inDay } });
    await prisma.sale.deleteMany({ where: inDay });
    await prisma.tradingDay.deleteMany({ where: { id: dayId } });
    const staff = { staffMemberId: staffId };
    await prisma.staffCompensationAdjustment.deleteMany({ where: staff });
    await prisma.staffCompensationEntry.deleteMany({ where: staff });
    await prisma.staffCustomFieldDefinition.deleteMany({
      where: { label: { endsWith: tag } },
    });
    await prisma.productVariant.deleteMany({
      where: { product: { categoryId } },
    });
    await prisma.product.deleteMany({ where: { categoryId } });
    await prisma.category.deleteMany({ where: { id: categoryId } });
    await prisma.parLevel.deleteMany({
      where: { inventoryItemId: stockItemId },
    });
    await prisma.inventoryItem.deleteMany({ where: { id: stockItemId } });
    await prisma.stockCategory.deleteMany({
      where: { name: { contains: tag } },
    });
    await prisma.cashierSelection.deleteMany({
      where: { selectedByUserId: userIds.till },
    });
    await prisma.staffMember.deleteMany({
      where: { id: { in: [staffId, newStaffId] } },
    });
    await prisma.user.deleteMany({
      where: { id: { in: Object.values(userIds) } },
    });
    await app.close();
    process.env = originalEnvironment;
  });

  async function send(
    method: string,
    path: string,
    body?: unknown,
    as: 'admin' | 'till' = 'admin',
  ): Promise<Reply> {
    const response = await fetch(`${url}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', cookie: cookies[as]! },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  }

  /** A 400 whose message starts with the name of the field. */
  const refuses = (field: string) => ({
    status: 400,
    body: expect.objectContaining({
      message: expect.arrayContaining([
        expect.stringMatching(new RegExp(`^${field.replace(/\./g, '\\.')} `)),
      ]),
    }),
  });

  describe('null for a value that is required', () => {
    const category = ['PATCH', `/catalog/categories/${categoryId}`] as const;
    const product = ['PATCH', `/catalog/products/${productId}`] as const;
    const person = ['PATCH', `/staff/${staffId}`] as const;
    const customField = ['PATCH', `/staff/custom-fields/${fieldId}`] as const;
    const entry = ['PATCH', `/compensation/entries/${entryId}`] as const;
    const rate = ['PUT', `/journal/ledgers/${rentLedgerId}/rate`] as const;
    const stockCategory = [
      'PATCH',
      `/inventory/categories/${stockCategoryId}`,
    ] as const;
    const stockItem = ['PATCH', `/inventory/items/${stockItemId}`] as const;
    it.each<[string, string, readonly [string, string], Body]>([
      ['a category', 'name', category, {}],
      ['a category', 'sortWeight', category, {}],
      ['a category', 'active', category, {}],
      ['a category', 'freeUpsizeEligible', category, {}],
      ['a product', 'categoryId', product, {}],
      ['a product', 'name', product, {}],
      ['a product', 'active', product, {}],
      ['a product', 'available', product, {}],
      ['a new person', 'isActive', ['POST', '/staff'], { displayName: 'Ben' }],
      ['a person', 'displayName', person, {}],
      ['a person', 'isActive', person, {}],
      ['a custom field', 'label', customField, {}],
      ['a custom field', 'fieldType', customField, {}],
      ['a custom field', 'sortOrder', customField, {}],
      ['a custom field', 'isArchived', customField, {}],
      [
        'a pay record',
        'personalCommissionCents',
        entry,
        { salaryCents: 200, commissionCents: 200 },
      ],
      ['a rent rate', 'rentPercentBasisPoints', rate, {}],
      ['a stock category', 'name', stockCategory, {}],
      ['a stock category', 'sortWeight', stockCategory, {}],
      ['a stock category', 'active', stockCategory, {}],
      ['a stock item', 'categoryId', stockItem, {}],
      ['a stock item', 'name', stockItem, {}],
      ['a stock item', 'unit', stockItem, {}],
      ['a stock item', 'countMethod', stockItem, {}],
      ['a stock item', 'critical', stockItem, {}],
      ['a stock item', 'reconciled', stockItem, {}],
      ['a stock item', 'active', stockItem, {}],
    ])('%s: %s', async (_name, field, [method, path], rest) => {
      expect(await send(method, path, { ...rest, [field]: null })).toEqual(
        refuses(field),
      );
    });

    it('a product: sizes', async () => {
      expect(await send(...product, { sizes: null })).toMatchObject({
        status: 400,
        body: { message: expect.arrayContaining(['sizes must be an array']) },
      });
    });

    it('changes nothing, and still saves when the value is left out', async () => {
      const amounts = { salaryCents: 200, commissionCents: 200 };
      await send(...entry, { ...amounts, personalCommissionCents: null });
      const saved = () =>
        prisma.staffCompensationEntry.findUnique({ where: { id: entryId } });
      expect(await saved()).toMatchObject({
        salaryCents: 100,
        personalCommissionCents: 300,
      });

      expect((await send(...entry, amounts)).status).toBe(200);
      expect(await saved()).toMatchObject({
        salaryCents: 200,
        personalCommissionCents: 300,
      });
    });
  });

  const TOO_LARGE = 2_147_483_648;
  const TOO_SMALL = -2_147_483_649;
  // Random, because the database first compresses a long text.
  const TOO_LONG = randomBytes(6_000).toString('hex');

  describe('numbers and names over the limit', () => {
    const category = {
      name: `Extra ${tag}`,
      sortWeight: 1,
      active: true,
      freeUpsizeEligible: false,
    };
    const size = { name: 'Small', priceCents: 1, sortWeight: 1, active: true };
    const product = {
      categoryId,
      name: 'Mocha',
      active: true,
      available: true,
      sizes: [size],
    };
    const categoryPath = `/catalog/categories/${categoryId}`;
    const productPath = `/catalog/products/${productId}`;

    it.each<[string, string, string, string, unknown]>([
      [
        'a new category: name',
        'name',
        'POST',
        '/catalog/categories',
        { ...category, name: TOO_LONG },
      ],
      ...[TOO_LARGE, TOO_SMALL].map(
        (sortWeight): [string, string, string, string, unknown] => [
          `a new category: sortWeight ${sortWeight}`,
          'sortWeight',
          'POST',
          '/catalog/categories',
          { ...category, sortWeight },
        ],
      ),
      ['a category: name', 'name', 'PATCH', categoryPath, { name: TOO_LONG }],
      [
        'a category: sortWeight',
        'sortWeight',
        'PATCH',
        categoryPath,
        { sortWeight: TOO_LARGE },
      ],
      [
        'the order of categories',
        'items.0.sortWeight',
        'PUT',
        '/catalog/categories/reorder',
        { items: [{ id: categoryId, sortWeight: TOO_LARGE }] },
      ],
      ...(
        [
          ['name', TOO_LONG],
          ['priceCents', TOO_LARGE],
          ['sortWeight', TOO_LARGE],
        ] as const
      ).flatMap(([field, value]): [string, string, string, string, unknown][] =>
        (
          [
            ['a new product', 'POST', '/catalog/products', product],
            ['a product', 'PATCH', productPath, {}],
          ] as const
        ).map(([name, method, path, rest]) => [
          `a size of ${name}: ${field}`,
          `sizes.0.${field}`,
          method,
          path,
          { ...rest, sizes: [{ ...size, [field]: value }] },
        ]),
      ),
      [
        'a new product: packagingServings',
        'packagingServings',
        'POST',
        '/catalog/products',
        { ...product, packagingServings: TOO_LARGE },
      ],
      [
        'a product: packagingServings',
        'packagingServings',
        'PATCH',
        productPath,
        { packagingServings: 1_001 },
      ],
      ...(
        [
          ['name', TOO_LONG],
          ['sortWeight', TOO_LARGE],
          ['sortWeight', TOO_SMALL],
        ] as const
      ).flatMap(([field, value]): [string, string, string, string, unknown][] =>
        (
          [
            ['a new stock category', 'POST', '/inventory/categories'],
            [
              'a stock category',
              'PATCH',
              `/inventory/categories/${stockCategoryId}`,
            ],
          ] as const
        ).map(([name, method, path]) => [
          `${name}: ${field} ${String(value).slice(0, 12)}`,
          field,
          method,
          path,
          {
            ...(method === 'POST'
              ? { name: `More ${tag}`, sortWeight: 1, active: true }
              : {}),
            [field]: value,
          },
        ]),
      ),
      [
        'the order of stock categories',
        'items.0.sortWeight',
        'PUT',
        '/inventory/categories/reorder',
        { items: [{ id: stockCategoryId, sortWeight: TOO_LARGE }] },
      ],
      [
        'the order of sizes',
        'items.0.sortWeight',
        'PUT',
        `${productPath}/sizes/reorder`,
        { items: [{ id: sizeId, sortWeight: TOO_LARGE }] },
      ],
      [
        'a login: username',
        'username',
        'POST',
        `/staff/${newStaffId}/account`,
        { username: TOO_LONG, password: PASSWORD },
      ],
      [
        'a custom field: sortOrder',
        'sortOrder',
        'PATCH',
        `/staff/custom-fields/${fieldId}`,
        { sortOrder: TOO_LARGE },
      ],
      [
        'a ledger: name',
        'name',
        'POST',
        '/journal/ledgers',
        { name: TOO_LONG, startDate: '2026-01-01' },
      ],
      [
        'a page of the order history',
        'page',
        'GET',
        '/reporting/order-history?page=1e300',
        undefined,
      ],
    ])('refuses %s', async (_name, field, method, path, body) => {
      expect(await send(method, path, body)).toEqual(refuses(field));
    });

    it.each(['POST', 'DELETE'])(
      'refuses a very long device ID when a cashier is picked or cleared (%s)',
      async (method) => {
        const body = { deviceId: TOO_LONG, staffMemberId: staffId };
        expect(
          await send(method, '/sales/active-cashier', body, 'till'),
        ).toMatchObject({
          status: 400,
          body: { message: 'deviceId must not exceed 255 characters' },
        });
      },
    );

    it('still adds a custom field after the largest allowed position', async () => {
      const path = '/staff/custom-fields';
      const largest = { sortOrder: 2_147_483_647 };
      expect(await send('PATCH', `${path}/${fieldId}`, largest)).toEqual(
        refuses('sortOrder'),
      );
      const saved = await send('PATCH', `${path}/${fieldId}`, {
        sortOrder: 1_000_000,
      });
      expect(saved.status).toBe(200);
      const added = await send('POST', path, {
        label: `Shoes ${tag}`,
        fieldType: 'TEXT',
      });
      expect(added.status).toBe(201);
    });

    it('still saves the largest price and the longest name', async () => {
      const name = `${tag} `.padEnd(255, 'é');
      const priceCents = 2_000_000;
      const reply = await send('POST', '/catalog/products', {
        ...product,
        sizes: [{ ...size, name, priceCents }],
      });
      expect(reply).toMatchObject({
        status: 201,
        body: { variants: [{ name, priceCents }] },
      });
    });

    it.each([
      ['parQty', 'The par quantity'],
      ['lowThreshold', 'The low threshold'],
      ['urgentThreshold', 'The urgent threshold'],
    ])('takes 1,000,000 for %s and refuses more', async (field, label) => {
      const path = `/inventory/items/${stockItemId}/par-levels/NORMAL`;
      const most = {
        parQty: 1_000_000,
        lowThreshold: 1_000_000,
        urgentThreshold: 1_000_000,
      };
      expect((await send('PUT', path, most)).status).toBe(200);
      for (const value of [1_000_001, TOO_LARGE]) {
        expect(await send('PUT', path, { ...most, [field]: value })).toMatchObject({
          status: 400,
          body: { message: [`${label} can be at most 1,000,000.`] },
        });
      }
    });

    it('makes a payslip that ends on the last date there is', async () => {
      const query = `staffMemberId=${staffId}&from=2026-01-01&to=9999-12-31`;
      expect(await send('GET', `/compensation/payslip?${query}`)).toMatchObject({
        status: 200,
        body: { entries: [{ workDate: '2026-01-01' }] },
      });
    });
  });

  describe('the values of an order', () => {
    const newOrder = async (productVariantId = sizeId, quantity = 1) => {
      const order = await send(
        'POST',
        '/orders',
        {
          clientGeneratedId: randomUUID(),
          deviceId: tag,
          productVariantId,
          quantity,
        },
        'till',
      );
      expect(order.status).toBe(201);
      const path = `/orders/${order.body.clientGeneratedId}`;
      return { path, linePath: `${path}/lines/${order.body.lines[0].id}` };
    };
    const cash = (amountCents: number) => [
      { method: PaymentMethod.CASH, amountCents },
    ];

    it.each([501, TOO_LARGE])('refuses a quantity of %s', async (quantity) => {
      const { path, linePath } = await newOrder();
      const line = { productVariantId: sizeId, quantity };
      const start = { clientGeneratedId: randomUUID(), deviceId: tag };
      for (const [method, target, body] of [
        ['POST', '/orders', { ...start, ...line }],
        ['POST', `${path}/lines`, line],
        ['PATCH', linePath, { quantity }],
      ] as const)
        expect(await send(method, target, body, 'till')).toEqual(
          refuses('quantity'),
        );
    });

    it.each([
      ['discountKind', 'discountKind must be one of'],
      ['preferences', 'preferences must be an array'],
    ])('refuses null for %s of a line', async (field, message) => {
      const { linePath } = await newOrder();
      expect(
        await send('PATCH', linePath, { [field]: null }, 'till'),
      ).toMatchObject({
        status: 400,
        body: {
          message: expect.arrayContaining([expect.stringContaining(message)]),
        },
      });
    });

    it('refuses null for the service type', async () => {
      const { path } = await newOrder();
      expect(await send('PATCH', path, { serviceType: null }, 'till')).toEqual(
        refuses('serviceType'),
      );
    });

    it.each(['cashReceivedCents', 'cashTipCents', 'changeOwedCents'])(
      'refuses a very large amount for %s',
      async (field) => {
        const { path } = await newOrder();
        const body = {
          payments: cash(100),
          ...(field === 'changeOwedCents'
            ? { cashReceivedCents: 3_000_000_100 }
            : {}),
          [field]: 3_000_000_000,
        };
        expect(await send('POST', `${path}/complete`, body, 'till')).toEqual(
          refuses(field),
        );
      },
    );

    it('refuses a payment that would not fit in the sales of a day', async () => {
      const { path } = await newOrder(dearestSizeId, 50);
      const body = { payments: cash(1_000_000_000) };
      expect(await send('POST', `${path}/complete`, body, 'till')).toEqual(
        refuses('payments.0.amountCents'),
      );
    });

    it('still fits a line of 500, added in two times', async () => {
      const { path } = await newOrder(sizeId, 250);
      const line = { productVariantId: sizeId, quantity: 250 };
      expect(await send('POST', `${path}/lines`, line, 'till')).toMatchObject({
        status: 201,
        body: { totalCents: 50_000, lines: [{ quantity: 500 }] },
      });
    });

    it('still takes the largest payment, tip and change', async () => {
      const { path } = await newOrder(dearestSizeId, 50);
      const body = {
        payments: cash(100_000_000),
        cashReceivedCents: 100_000_000,
        cashTipCents: 100_000_000,
      };
      expect(
        await send('POST', `${path}/complete`, body, 'till'),
      ).toMatchObject({ status: 201, body: { cashTipCents: 100_000_000 } });
    });
  });

  describe('text with a character that cannot be stored', () => {
    const message = (field: string) => ({
      status: 400,
      body: expect.objectContaining({
        message: [`${field} contains a character that cannot be saved`],
      }),
    });
    it.each([
      ['a null character', 'Lat\u0000te'],
      ['half of an emoji', 'Latte \ud83d'],
    ])('refuses %s and names the field', async (_name, text) => {
      const product = `/catalog/products/${productId}`;
      expect(await send('PATCH', product, { name: text })).toEqual(
        message('name'),
      );
      const values = [{ definitionId: fieldId, value: text }];
      expect(
        await send('PUT', `/staff/${staffId}/custom-fields`, { values }),
      ).toEqual(message('values.0.value'));
      expect(
        await send('POST', `/journal/ledgers/${ledgerId}/withdrawals`, {
          withdrawnOn: '2026-01-01',
          amountCents: 1,
          note: text,
        }),
      ).toEqual(message('note'));
      expect(
        await send('POST', '/auth/login', { username: text, password: 'x' }),
      ).toEqual(message('username'));
      expect(
        await send('DELETE', '/sales/active-cashier', { deviceId: text }, 'till'),
      ).toEqual(message('deviceId'));
    });

    it('refuses it in a search and in one value of the address', async () => {
      expect(await send('GET', '/catalog/products?search=%00')).toEqual(
        message('search'),
      );
      expect(
        await send(
          'GET',
          '/sales/active-cashier?deviceId=%00',
          undefined,
          'till',
        ),
      ).toEqual(message('deviceId'));
    });

    it('refuses a request that is nested very deeply', async () => {
      const nested = `{"name":${'['.repeat(5_000)}${']'.repeat(5_000)}}`;
      const response = await fetch(`${url}/catalog/products/${productId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', cookie: cookies.admin! },
        body: nested,
      });
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        message: ['The request has too many levels'],
      });
    });

    it('still saves a whole emoji', async () => {
      const reply = await send('PATCH', `/catalog/products/${productId}`, {
        name: 'Latte 🎉',
      });
      expect(reply).toMatchObject({ status: 200, body: { name: 'Latte 🎉' } });
    });
  });
});
