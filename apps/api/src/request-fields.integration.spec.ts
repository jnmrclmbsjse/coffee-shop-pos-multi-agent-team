import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Role } from '@prisma/client';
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
  const categoryId = randomUUID();
  const productId = randomUUID();
  const sizeId = randomUUID();
  const fieldId = randomUUID();
  const entryId = randomUUID();
  const ledgerId = randomUUID();
  const rentLedgerId = randomUUID();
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
          create: { id: sizeId, name: 'Small', priceCents: 100, sortWeight: 1 },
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
    await prisma.cashierSelection.deleteMany({
      where: { selectedByUserId: userIds.till },
    });
    await prisma.staffMember.deleteMany({ where: { id: staffId } });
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
});
