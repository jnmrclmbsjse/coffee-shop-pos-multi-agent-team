import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { JwtService } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { InventoryItem } from '@coffee-shop/shared';
import { Role } from '@prisma/client';
import { AppModule } from '../app.module';
import { AUTH_COOKIE_NAME } from '../auth/auth.constants';
import { configureApp } from '../configure-app';
import { PrismaService } from '../prisma/prisma.service';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

describeWithDatabase('Item sizes through the running API', () => {
  const originalEnvironment = { ...process.env };
  const categoryId = randomUUID();
  const users = {
    [Role.ADMIN]: randomUUID(),
    [Role.STAFF]: randomUUID(),
  };
  const cookies = {} as Record<Role, string>;
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let url: string;

  const noSizes = {
    baseUnit: null,
    fullSize: null,
    packName: null,
    packSize: null,
    storageByPack: false,
    openOneMeasured: false,
    buyWhenStorageBelow: null,
  };
  const bottle = {
    baseUnit: 'ML',
    fullSize: 360,
    packName: 'can',
    packSize: 355,
    storageByPack: false,
    openOneMeasured: false,
    buyWhenStorageBelow: 2,
  };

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
    const { port } = app.getHttpServer().address() as AddressInfo;
    url = `http://127.0.0.1:${port}/inventory/items`;

    await prisma.stockCategory.create({
      data: { id: categoryId, name: `Item sizes ${categoryId}`, sortWeight: 1 },
    });
    for (const role of [Role.ADMIN, Role.STAFF]) {
      const username = `sizes_${role.toLowerCase()}_${users[role]}`;
      await prisma.user.create({
        data: {
          id: users[role],
          username,
          displayName: 'Maya',
          passwordHash: 'not used',
          role,
          ...(role === Role.STAFF
            ? { staffMember: { create: { displayName: 'Maya' } } }
            : {}),
        },
      });
      const token = await app
        .get(JwtService, { strict: false })
        .signAsync({ sub: users[role], username, role });
      cookies[role] = `${AUTH_COOKIE_NAME}=${token}`;
    }
  });

  afterAll(async () => {
    const userIds = Object.values(users);
    await prisma.inventoryItem.deleteMany({ where: { categoryId } });
    await prisma.stockCategory.deleteMany({ where: { id: categoryId } });
    await prisma.staffMember.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
    process.env = originalEnvironment;
  });

  async function send(
    method: string,
    path: string,
    body?: unknown,
    role: Role = Role.ADMIN,
  ) {
    const response = await fetch(`${url}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Cookie: cookies[role] },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as unknown };
  }

  async function addItem(changes: Record<string, unknown> = {}) {
    const added = await send('POST', '', {
      categoryId,
      name: 'Condensed milk',
      unit: 'bottle',
      countMethod: 'LEVEL',
      ...changes,
    });
    expect(added.status).toBe(201);
    return added.body as InventoryItem;
  }

  it('keeps an item as it was when no size is sent', async () => {
    expect(await addItem()).toMatchObject(noSizes);
  });

  it('saves sizes with a new item and gives them back', async () => {
    const item = await addItem(bottle);

    expect(item).toMatchObject(bottle);
    expect((await send('GET', `/${item.id}`)).body).toMatchObject(bottle);
    expect((await send('GET', `?categoryId=${categoryId}`)).body).toContainEqual(
      expect.objectContaining({ id: item.id, ...bottle }),
    );
  });

  it('keeps saved sizes when a caller does not send them', async () => {
    const { id } = await addItem(bottle);

    const renamed = await send('PATCH', `/${id}`, {
      name: 'Condensed milk, large',
      countMethod: 'QUANTITY',
    });

    expect(renamed).toMatchObject({
      status: 200,
      body: { name: 'Condensed milk, large', ...bottle },
    });
  });

  it('changes one size, and removes every size with null', async () => {
    const { id } = await addItem(bottle);

    expect(
      (await send('PATCH', `/${id}`, { fullSize: 400 })).body,
    ).toMatchObject({ ...bottle, fullSize: 400 });
    expect((await send('PATCH', `/${id}`, noSizes)).body).toMatchObject(
      noSizes,
    );
  });

  it('checks a change against the sizes that are already saved', async () => {
    const { id } = await addItem(bottle);

    expect(await send('PATCH', `/${id}`, { baseUnit: null })).toMatchObject({
      status: 400,
      body: {
        field: 'baseUnit',
        message: 'Choose what this item is measured in.',
      },
    });
    expect((await send('GET', `/${id}`)).body).toMatchObject(bottle);
  });

  it.each([
    [{ fullSize: 0 }, 'fullSize'],
    [{ packSize: 1_000_001 }, 'packSize'],
    [{ buyWhenStorageBelow: 0 }, 'buyWhenStorageBelow'],
    [{ packName: '  ' }, 'packName'],
  ])('refuses %j with a plain message', async (changes, field) => {
    const refused = await send('POST', '', {
      categoryId,
      name: 'Refused',
      ...bottle,
      ...changes,
    });

    expect(refused).toMatchObject({ status: 400, body: { field } });
    expect(
      await prisma.inventoryItem.count({
        where: { categoryId, name: 'Refused' },
      }),
    ).toBe(0);
  });

  it.each([
    { fullSize: 1.5 },
    { fullSize: '360' },
    { packSize: 2.5 },
    { baseUnit: 'LITRE' },
    { storageByPack: null },
    { openOneMeasured: 'yes' },
  ])('refuses the wrong kind of value: %j', async (changes) => {
    const { id } = await addItem(bottle);

    expect((await send('PATCH', `/${id}`, changes)).status).toBe(400);
  });

  it('lets only the owner read and change sizes', async () => {
    const { id } = await addItem(bottle);

    for (const [method, path, body] of [
      ['GET', `/${id}`, undefined],
      ['PATCH', `/${id}`, { fullSize: 400 }],
      ['POST', '', { categoryId, name: 'By staff', ...bottle }],
    ] as const) {
      expect((await send(method, path, body, Role.STAFF)).status).toBe(403);
    }
    expect((await send('GET', `/${id}`)).body).toMatchObject(bottle);
  });

  describe('Constraint_InvalidRow_IsRefusedByDatabase', () => {
    const insert = (columns: Record<string, unknown>) => {
      const all: Record<string, unknown> = {
        base_unit: 'ML',
        full_size: 360,
        pack_name: 'can',
        pack_size: 355,
        storage_by_pack: false,
        open_one_measured: false,
        buy_when_storage_below: null,
        ...columns,
      };
      const id = randomUUID();
      return prisma.$executeRawUnsafe(
        `INSERT INTO inventory_items (
           id, sku, name, category_id, unit, count_method, updated_at,
           base_unit, full_size, pack_name, pack_size, storage_by_pack,
           open_one_measured, buy_when_storage_below
         ) VALUES (
           $1::uuid, $2, 'Direct', $3::uuid, 'pcs', 'QUANTITY', now(),
           $4::"StockBaseUnit", $5::int, $6, $7::int, $8::boolean,
           $9::boolean, $10::int
         )`,
        id,
        `TEST-${id}`,
        categoryId,
        ...Object.values(all),
      );
    };

    it('takes a possible row', async () => {
      await expect(insert({})).resolves.toBe(1);
      await expect(
        insert({ storage_by_pack: true, open_one_measured: true }),
      ).resolves.toBe(1);
    });

    it.each([
      ['inventory_items_size_range_check', { full_size: 0 }],
      ['inventory_items_size_range_check', { full_size: 1_000_001 }],
      ['inventory_items_size_range_check', { pack_size: 0 }],
      ['inventory_items_size_range_check', { buy_when_storage_below: 0 }],
      ['inventory_items_size_unit_check', { base_unit: null }],
      ['inventory_items_pack_check', { pack_name: null }],
      ['inventory_items_pack_check', { pack_name: '  ' }],
      ['inventory_items_pack_check', { pack_name: 'x'.repeat(31) }],
      ['inventory_items_pack_check', { pack_size: null }],
      [
        'inventory_items_pack_check',
        { pack_name: null, pack_size: null, storage_by_pack: true },
      ],
      [
        'inventory_items_open_one_check',
        { full_size: null, open_one_measured: true },
      ],
    ])('%s refuses %j', async (constraint, columns) => {
      await expect(insert(columns)).rejects.toThrow(constraint);
    });
  });
});
