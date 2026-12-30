import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { JwtService } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import {
  ingredientsUsed,
  type ProductRecipe,
  recipeAmount,
  recipeOn,
  type RecipeIngredient,
  type RecipeTask,
  RecipeUse,
  type SavedRecipe,
  type SaveRecipeInput,
  type SaveRecipeLine,
  StockBaseUnit,
} from '@coffee-shop/shared';
import {
  OrderStatus,
  Prisma,
  Role,
  SaleKind,
  ServiceType,
  TradingDayStatus,
} from '@prisma/client';
import { AppModule } from '../app.module';
import { AUTH_COOKIE_NAME } from '../auth/auth.constants';
import { configureApp } from '../configure-app';
import { PrismaService } from '../prisma/prisma.service';
import { RecipesService } from './recipes.service';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

describeWithDatabase('Drink recipes through the running API', () => {
  const originalEnvironment = { ...process.env };
  const categoryId = randomUUID();
  const stockCategoryId = randomUUID();
  const locationId = randomUUID();
  const mayaId = randomUUID();
  const users = { [Role.ADMIN]: randomUUID(), [Role.STAFF]: randomUUID() };
  const cookies = {} as Record<Role, string>;
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let recipes: RecipesService;
  let url: string;
  let milkId: string;
  let condensedId: string;
  let strawId: string;
  let productId: string;
  let regularId: string;
  let largeId: string;

  const addItem = async (
    name: string,
    data: Partial<Prisma.InventoryItemUncheckedCreateInput> = {},
  ) => {
    const { id } = await prisma.inventoryItem.create({
      data: {
        sku: `recipes-${randomUUID()}`,
        name,
        categoryId: stockCategoryId,
        unit: 'bottle',
        countMethod: 'LEVEL',
        baseUnit: 'ML',
        fullSize: 360,
        packName: 'can',
        packSize: 360,
        ...data,
      },
    });
    return id;
  };
  const piece = {
    unit: 'pc',
    countMethod: 'QUANTITY',
    baseUnit: null,
    fullSize: null,
    packName: null,
    packSize: null,
  } as const;

  const addDrink = async (sizes = ['Regular', 'Large'], name = 'Spanish Latte') => {
    const { id, variants } = await prisma.product.create({
      data: {
        sku: `recipes-${randomUUID()}`,
        name,
        categoryId,
        variants: {
          create: sizes.map((size, index) => ({
            name: size,
            priceCents: 10000,
            sortWeight: index,
          })),
        },
      },
      include: { variants: { orderBy: { sortWeight: 'asc' } } },
    });
    return { id, sizeIds: variants.map((variant) => variant.id) };
  };

  const ml = (inventoryItemId: string, amount: number): SaveRecipeLine => ({
    inventoryItemId,
    use: RecipeUse.AMOUNT,
    amount,
    unit: StockBaseUnit.ML,
  });
  const recipe = (
    regular: SaveRecipeLine[],
    large = regular,
    changes: Partial<SaveRecipeInput> = {},
  ): SaveRecipeInput => ({
    clientGeneratedId: randomUUID(),
    basedOnNumber: 0,
    usesNoIngredients: false,
    sizes: [
      { sizeId: regularId, lines: regular },
      { sizeId: largeId, lines: large },
    ],
    ...changes,
  });

  async function send<Body = unknown>(
    method: string,
    path: string,
    body?: unknown,
    role: Role | null = Role.ADMIN,
  ) {
    const response = await fetch(`${url}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(role ? { Cookie: cookies[role] } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as Body };
  }
  const save = (input: SaveRecipeInput, id = productId) =>
    send<SavedRecipe & { reason?: string }>(
      'POST',
      `/recipes/products/${id}`,
      input,
    );
  const read = async (id = productId) =>
    (await send<ProductRecipe>('GET', `/recipes/products/${id}`)).body;
  const savesOf = (id = productId) =>
    prisma.recipeSave.count({ where: { productId: id } });
  const taskOf = async (id = productId) =>
    (await send<RecipeTask[]>('GET', '/recipes/products')).body.find(
      (task) => task.productId === id,
    );

  const addDay = (businessDate: string, status: TradingDayStatus) =>
    prisma.tradingDay.create({
      data: {
        locationId,
        businessDate: new Date(businessDate),
        status,
        openedAt: new Date(`${businessDate}T00:00:00Z`),
        openingFloatCents: 0,
        openedByStaffMemberId: mayaId,
      },
    });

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
    url = `http://127.0.0.1:${port}`;
    recipes = app.get(RecipesService, { strict: false });

    await prisma.category.create({
      data: { id: categoryId, name: `Recipes ${categoryId}`, sortWeight: 1 },
    });
    await prisma.stockCategory.create({
      data: { id: stockCategoryId, name: 'Recipes', sortWeight: 1 },
    });
    await prisma.location.create({
      data: { id: locationId, name: `Recipes ${locationId}` },
    });
    await prisma.staffMember.create({
      data: { id: mayaId, locationId, displayName: 'Maya' },
    });
    for (const role of [Role.ADMIN, Role.STAFF]) {
      const username = `recipes_${role.toLowerCase()}_${users[role]}`;
      await prisma.user.create({
        data: {
          id: users[role],
          username,
          displayName: 'Bruno',
          passwordHash: 'not used',
          role,
          ...(role === Role.STAFF
            ? { staffMember: { create: { displayName: 'Bruno' } } }
            : {}),
        },
      });
      const token = await app
        .get(JwtService, { strict: false })
        .signAsync({ sub: users[role], username, role });
      cookies[role] = `${AUTH_COOKIE_NAME}=${token}`;
    }
  });

  beforeEach(async () => {
    milkId = await addItem('Full cream milk', { fullSize: 1000 });
    condensedId = await addItem('Condensed milk');
    strawId = await addItem('Boba straw', piece);
    const drink = await addDrink();
    productId = drink.id;
    [regularId, largeId] = drink.sizeIds as [string, string];
  });

  afterEach(async () => {
    const ofProduct = { product: { categoryId } };
    const ofDays = { tradingDay: { locationId } };
    await prisma.saleLine.deleteMany({ where: { sale: ofDays } });
    await prisma.sale.deleteMany({ where: ofDays });
    await prisma.tradingDay.deleteMany({ where: { locationId } });
    await prisma.recipeVersion.deleteMany({
      where: { recipeSave: ofProduct },
    });
    await prisma.recipeSave.deleteMany({ where: ofProduct });
    await prisma.productVariant.deleteMany({ where: ofProduct });
    await prisma.product.deleteMany({ where: { categoryId } });
    await prisma.inventoryItem.deleteMany({
      where: { categoryId: stockCategoryId },
    });
  });

  afterAll(async () => {
    const userIds = Object.values(users);
    await prisma.staffMember.deleteMany({
      where: { OR: [{ id: mayaId }, { userId: { in: userIds } }] },
    });
    await prisma.location.deleteMany({ where: { id: locationId } });
    await prisma.category.deleteMany({ where: { id: categoryId } });
    await prisma.stockCategory.deleteMany({ where: { id: stockCategoryId } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
    process.env = originalEnvironment;
  });

  describe('saving and reading', () => {
    it('gives back every size, with amounts, "not used" and "missing"', async () => {
      const saved = await save(
        recipe(
          [ml(milkId, 150), ml(condensedId, 2.5)],
          [
            { inventoryItemId: milkId, use: RecipeUse.AMOUNT_MISSING },
            { inventoryItemId: condensedId, use: RecipeUse.NOT_USED },
          ],
        ),
      );

      expect(saved).toMatchObject({ status: 201, body: { number: 1 } });
      expect(await read()).toMatchObject({
        productName: 'Spanish Latte',
        number: 1,
        saveId: saved.body.id,
        startsOn: saved.body.startsOn,
        sizes: [
          {
            name: 'Regular',
            lines: [
              { inventoryItemId: condensedId, amountParts: 600, unit: 'ML' },
              { inventoryItemId: milkId, amountParts: 36000, unit: 'ML' },
            ],
          },
          {
            name: 'Large',
            lines: [
              { inventoryItemId: condensedId, use: 'NOT_USED' },
              { inventoryItemId: milkId, use: 'AMOUNT_MISSING' },
            ],
          },
        ],
      });
    });

    it('says when a drink has no recipe yet', async () => {
      expect(await read()).toMatchObject({
        number: 0,
        saveId: null,
        startsOn: null,
        sizes: [
          { id: regularId, lines: null },
          { id: largeId, lines: null },
        ],
      });
      expect(
        (await send('GET', `/recipes/products/${randomUUID()}`)).status,
      ).toBe(404);
      expect((await save(recipe([]), randomUUID())).status).toBe(404);
    });

    it('keeps the earlier versions when a recipe changes', async () => {
      await save(recipe([ml(condensedId, 35)]));
      await save(recipe([ml(condensedId, 45)], undefined, { basedOnNumber: 1 }));

      const versions = (await recipes.versionsOf([regularId])).get(regularId)!;
      expect(
        versions.map(({ number, lines }) => [
          number,
          lines.map((line) =>
            line.use === RecipeUse.AMOUNT ? recipeAmount(line.amountParts) : null,
          ),
        ]),
      ).toEqual([
        [2, [45]],
        [1, [35]],
      ]);
    });

    it('lists every stock item with its unit and what stops it', async () => {
      const noSizeId = await addItem('Oat milk', { fullSize: null });
      const cupId = await addItem('Cup', { ...piece, reconciled: true });

      const { body } = await send<RecipeIngredient[]>('GET', '/recipes/ingredients');
      const found = (id: string) => body.find((item) => item.id === id);

      expect(found(milkId)).toEqual({
        id: milkId,
        name: 'Full cream milk',
        active: true,
        unit: 'ML',
        isPackaging: false,
        missingSizes: [],
        shotParts: null,
      });
      expect(found(strawId)).toMatchObject({ unit: 'PIECE', missingSizes: [] });
      expect(found(noSizeId)).toMatchObject({ missingSizes: ['FULL_SIZE'] });
      expect(found(cupId)).toMatchObject({ isPackaging: true });
    });
  });

  describe('which day uses which recipe', () => {
    const saveAt = (time: string, amount: number, basedOnNumber: number) =>
      recipes.save(
        productId,
        recipe([ml(condensedId, amount)], undefined, { basedOnNumber }),
        users[Role.ADMIN],
        new Date(time),
      );
    /** Of a full 360 ml bottle, after the sales of one business date. */
    const leftAfter = async (businessDate: string) => {
      const lines = await prisma.saleLine.findMany({
        where: {
          sale: { tradingDay: { locationId, businessDate: new Date(businessDate) } },
        },
        include: { sale: { include: { tradingDay: true } } },
      });
      const [versions, items] = await Promise.all([
        recipes.versionsOf(lines.map((line) => line.productVariantId)),
        recipes.listIngredients(),
      ]);
      let left = 360;
      for (const line of lines) {
        const used = ingredientsUsed(
          {
            businessDate: line.sale.tradingDay.businessDate
              .toISOString()
              .slice(0, 10),
            quantity: line.quantity,
            servings: line.packagingServingsSnapshot,
            shotChange: line.shotChange,
          },
          versions.get(line.productVariantId) ?? [],
          [],
          new Map(items.map((item) => [item.id, item])),
        );
        if (used.status !== 'LISTED') throw new Error(used.status);
        left -= recipeAmount(used.ingredients[0]!.usedParts!);
      }
      return left;
    };
    const sellTwo = (tradingDayId: string, completedAt: string) =>
      prisma.sale.create({
        data: {
          clientGeneratedId: randomUUID(),
          locationId,
          tradingDayId,
          kind: SaleKind.PURCHASE,
          dayOrderNumber: 1,
          status: OrderStatus.COMPLETED,
          serviceType: ServiceType.TAKE_OUT,
          subtotalCents: 20000,
          taxCents: 0,
          totalCents: 20000,
          completedAt: new Date(completedAt),
          lines: {
            create: {
              productVariantId: regularId,
              quantity: 2,
              unitPriceCents: 10000,
              lineGrossCents: 20000,
              discountKind: 'NONE',
              freeUpsizeEligible: false,
              lineTotalCents: 20000,
              productNameSnapshot: 'Spanish Latte',
              variantNameSnapshot: 'Regular',
            },
          },
        },
      });

    it('Recipe_ChangedToday_KeepsEarlierDays', async () => {
      await addDay('2098-12-26', 'CLOSED');
      expect((await saveAt('2098-12-27T01:00:00Z', 35, 0)).startsOn).toBe(
        '2098-12-27',
      );
      const day27 = await addDay('2098-12-27', 'OPEN');
      await sellTwo(day27.id, '2098-12-27T05:00:00Z');
      expect((await saveAt('2098-12-27T06:00:00Z', 45, 1)).startsOn).toBe(
        '2098-12-28',
      );
      expect(await leftAfter('2098-12-27')).toBe(290);

      await prisma.tradingDay.update({
        where: { id: day27.id },
        data: { status: 'CLOSED' },
      });
      const day28 = await addDay('2098-12-28', 'OPEN');
      await sellTwo(day28.id, '2098-12-28T05:00:00Z');

      expect(await leftAfter('2098-12-27')).toBe(290);
      expect(await leftAfter('2098-12-28')).toBe(270);
    });

    it('Recipe_SaleAfterMidnight_UsesBusinessDate', async () => {
      await saveAt('2098-12-27T01:00:00Z', 35, 0);
      const day27 = await addDay('2098-12-27', 'OPEN');
      await saveAt('2098-12-27T06:00:00Z', 45, 1);
      // 00:20 on 28 December in the shop.
      await sellTwo(day27.id, '2098-12-27T16:20:00Z');

      expect(await leftAfter('2098-12-27')).toBe(290);
    });

    it.each([
      ['a day is open', '2098-12-28', 'OPEN', '2098-12-29'],
      ['today is already closed', '2098-12-28', 'CLOSED', '2098-12-29'],
      ['yesterday is still open after midnight', '2098-12-27', 'OPEN', '2098-12-28'],
      ['no day is open and none was closed today', '2098-12-27', 'CLOSED', '2098-12-28'],
      ['the shop was closed for a week', '2098-12-20', 'CLOSED', '2098-12-28'],
    ] as const)('starts on the right day when %s', async (_, date, status, expected) => {
      await addDay(date, status);
      // 01:00 on 28 December in the shop, still 27 December in UTC.
      const now = '2098-12-27T17:00:00Z';

      expect((await recipes.get(productId, new Date(now))).nextStartsOn).toBe(
        expected,
      );
      expect((await saveAt(now, 35, 0)).startsOn).toBe(expected);
    });
  });

  describe('what a recipe refuses', () => {
    const refused = async (lines: SaveRecipeLine[]) => {
      const answer = await save(recipe(lines));
      expect(await savesOf()).toBe(0);
      return answer;
    };
    const one = (inventoryItemId: string): SaveRecipeLine => ({
      inventoryItemId,
      use: RecipeUse.AMOUNT,
      amount: 1,
      unit: StockBaseUnit.PIECE,
    });

    it('Recipe_CupOrLidAdded_IsRefused', async () => {
      const comparedId = await addItem('Compared cup', { ...piece, reconciled: true });
      const cupId = await addItem('Cup', piece);
      const lidId = await addItem('Lid', piece);
      await prisma.productVariant.update({
        where: { id: regularId },
        data: { cupInventoryItemId: cupId, lidInventoryItemId: lidId },
      });

      for (const id of [comparedId, cupId, lidId]) {
        for (const line of [
          one(id),
          { inventoryItemId: id, use: RecipeUse.AMOUNT_MISSING },
        ]) {
          expect(await refused([line])).toMatchObject({
            status: 400,
            body: { reason: 'PACKAGING', inventoryItemId: id },
          });
        }
      }
    });

    it('an item without a size, with a reason that names it', async () => {
      const id = await addItem('Oat milk', { fullSize: null });

      expect(await refused([ml(id, 10)])).toMatchObject({
        status: 400,
        body: {
          reason: 'SIZE_MISSING',
          message: 'Oat milk has no size yet. Enter its size first.',
        },
      });
    });

    it('an amount in a unit that the item no longer has', async () => {
      await prisma.inventoryItem.update({
        where: { id: condensedId },
        data: { baseUnit: 'G' },
      });

      expect(await refused([ml(condensedId, 35)])).toMatchObject({
        status: 400,
        body: { reason: 'UNIT_CHANGED', inventoryItemId: condensedId },
      });
    });

    it.each([0, -35, 0.05, 2.55, 1_000_001])('the amount %d', async (amount) => {
      expect(await refused([ml(condensedId, amount)])).toMatchObject({
        status: 400,
        body: { reason: 'NOT_A_VALID_AMOUNT' },
      });
    });

    it.each([
      { use: 'AMOUNT', unit: 'ML' },
      { use: 'AMOUNT', amount: '35', unit: 'ML' },
      { use: 'AMOUNT', amount: 35 },
      { use: 'AMOUNT', amount: null, unit: 'ML' },
      { use: 'NOT_USED', amount: 35 },
      { use: 'AMOUNT_MISSING', unit: 'ML' },
      { use: 'SOMETIMES' },
      { use: 'NOT_USED', note: 'x' },
    ])('the line %j', async (line) => {
      const answer = await refused([
        { inventoryItemId: condensedId, ...line } as unknown as SaveRecipeLine,
      ]);

      expect(answer.status).toBe(400);
    });

    it('the same ingredient twice, and an unknown one', async () => {
      expect(
        (await refused([ml(condensedId, 35), ml(condensedId, 40)])).status,
      ).toBe(400);
      expect(await refused([ml(randomUUID(), 35)])).toMatchObject({
        status: 400,
        body: { reason: 'ITEM_NOT_FOUND' },
      });
    });

    it('the same size or ingredient again in upper case', async () => {
      const lines = [ml(condensedId, 35)];
      const again = await save(
        recipe([], [], {
          sizes: [
            { sizeId: regularId, lines },
            { sizeId: largeId, lines },
            { sizeId: regularId.toUpperCase(), lines },
          ],
        }),
      );
      expect(again.status).toBe(400);
      expect(
        (await refused([ml(condensedId, 35), ml(condensedId.toUpperCase(), 40)]))
          .status,
      ).toBe(400);
    });

    it('a save that misses a size, or has the size of another drink', async () => {
      const other = await addDrink(['Regular']);
      const regular = { sizeId: regularId, lines: [ml(condensedId, 35)] };

      for (const sizes of [
        [regular],
        [regular, { sizeId: other.sizeIds[0]!, lines: [] }],
      ]) {
        expect(await save(recipe([], [], { sizes }))).toMatchObject({
          status: 409,
          body: { reason: 'SIZES_CHANGED' },
        });
      }
      expect(await savesOf()).toBe(0);
    });
  });

  describe('saving again, and two owners', () => {
    it('saves once when the answer of the first try was lost', async () => {
      const input = recipe([ml(condensedId, 35), ml(milkId, 150)]);
      const first = await save(input);
      const again = await save({
        ...input,
        sizes: [...input.sizes]
          .reverse()
          .map((size) => ({ ...size, lines: [...size.lines].reverse() })),
      });

      expect(again).toEqual(first);
      expect(await savesOf()).toBe(1);
    });

    it('saves once when both tries arrive together', async () => {
      const input = recipe([ml(condensedId, 35)]);
      const [first, second] = await Promise.all([save(input), save(input)]);

      expect([first.status, second.status]).toEqual([201, 201]);
      expect(second.body).toEqual(first.body);
      expect(await savesOf()).toBe(1);
    });

    it('refuses a used id with another recipe, and names the saved one', async () => {
      const input = recipe([ml(condensedId, 35)]);
      const first = await save(input);
      const sameId = { clientGeneratedId: input.clientGeneratedId };

      for (const changed of [
        recipe([ml(condensedId, 40)], undefined, sameId),
        recipe([], undefined, sameId),
      ]) {
        expect(await save(changed)).toMatchObject({
          status: 409,
          body: { reason: 'ALREADY_SAVED_DIFFERENTLY', savedId: first.body.id },
        });
      }
    });

    it('tells the second of two owners, and keeps the first recipe', async () => {
      const answers = await Promise.all([
        save(recipe([ml(condensedId, 35)])),
        save(recipe([ml(condensedId, 45)])),
      ]);

      expect(answers.map(({ status }) => status).sort()).toEqual([201, 409]);
      expect(answers.find(({ status }) => status === 409)!.body.reason).toBe(
        'RECIPE_CHANGED',
      );
      expect(await savesOf()).toBe(1);

      const winner = answers[0]!.status === 201 ? 35 : 45;
      expect((await read()).sizes[0]!.lines).toEqual([
        expect.objectContaining({ amountParts: winner * 240 }),
      ]);
    });
  });

  describe('a product that uses no ingredients', () => {
    const mark = (changes: Partial<SaveRecipeInput> = {}) =>
      recipe([], [], { usesNoIngredients: true, ...changes });
    const versionOn = async (sizeId: string, businessDate: string) =>
      recipeOn((await recipes.versionsOf([sizeId])).get(sizeId)!, businessDate);

    it('is saved, leaves the list of work, and can be undone', async () => {
      expect(await read()).toMatchObject({ usesNoIngredients: false });

      const saved = await save(mark());
      expect(saved).toMatchObject({ status: 201, body: { number: 1 } });
      expect(await read()).toMatchObject({
        usesNoIngredients: true,
        startsOn: saved.body.startsOn,
      });
      expect(await taskOf()).toMatchObject({
        usesNoIngredients: true,
        noList: false,
        amountMissing: false,
        canCopy: false,
      });

      await save(recipe([], [], { basedOnNumber: 1 }));
      expect(await read()).toMatchObject({ usesNoIngredients: false, number: 2 });
      expect(await taskOf()).toMatchObject({
        usesNoIngredients: false,
        noList: true,
      });
    });

    it('starts on the next business day, so a day with a recipe keeps it', async () => {
      await addDay('2099-01-01', TradingDayStatus.CLOSED);
      await save(recipe([ml(condensedId, 35)]));
      await addDay('2099-01-02', TradingDayStatus.OPEN);
      await save(mark({ basedOnNumber: 1 }));

      expect(await versionOn(regularId, '2099-01-02')).toMatchObject({
        usesNoIngredients: false,
        lines: [{ inventoryItemId: condensedId }],
      });
      expect(await versionOn(regularId, '2099-01-03')).toMatchObject({
        usesNoIngredients: true,
        lines: [],
      });
    });

    it('cannot have ingredients', async () => {
      const { status, body } = await save(
        recipe([ml(milkId, 150)], [], { usesNoIngredients: true }),
      );

      expect(status).toBe(400);
      expect(body.reason).toBe('USES_NO_INGREDIENTS');
      expect(await savesOf()).toBe(0);
    });

    it('is kept when a page from before the mark existed saves', async () => {
      const fromOldPage = (lines: SaveRecipeLine[]) => {
        const input: Partial<SaveRecipeInput> = recipe(lines);
        delete input.usesNoIngredients;
        return input as SaveRecipeInput;
      };
      await save(mark());
      expect(await save(fromOldPage([ml(milkId, 150)]))).toMatchObject({
        status: 409,
        body: { reason: 'RECIPE_CHANGED' },
      });
      expect(await read()).toMatchObject({ usesNoIngredients: true, number: 1 });

      const other = await addDrink();
      [productId, regularId, largeId] = [other.id, ...other.sizeIds] as [
        string,
        string,
        string,
      ];
      expect((await save(fromOldPage([ml(milkId, 150)]))).status).toBe(201);
      expect(await read()).toMatchObject({ usesNoIngredients: false, number: 1 });
    });

    it.each([null, 'true', 1])('refuses %j as an answer', async (answer) => {
      const input = { ...mark(), usesNoIngredients: answer };
      expect((await save(input as unknown as SaveRecipeInput)).status).toBe(400);
      expect(await savesOf()).toBe(0);
    });

    it('is part of what a save holds', async () => {
      const input = mark();
      const first = await save(input);
      expect(await save(input)).toEqual(first);
      expect(await save({ ...input, usesNoIngredients: false })).toMatchObject({
        status: 409,
        body: { reason: 'ALREADY_SAVED_DIFFERENTLY' },
      });
      expect(await savesOf()).toBe(1);
    });

    it('holds for a size that comes later, and for one that was off', async () => {
      await save(recipe([ml(milkId, 150)]));
      await prisma.productVariant.update({
        where: { id: largeId },
        data: { active: false },
      });
      await save(
        mark({ basedOnNumber: 1, sizes: [{ sizeId: regularId, lines: [] }] }),
      );
      const { id: newId } = await prisma.productVariant.create({
        data: { productId, name: 'Small', priceCents: 9000, sortWeight: 9 },
      });
      await prisma.productVariant.update({
        where: { id: largeId },
        data: { active: true },
      });

      expect(await taskOf()).toMatchObject({
        usesNoIngredients: true,
        noList: false,
      });
      expect((await read()).sizes.map(({ lines }) => lines)).toEqual([[], [], []]);

      // The recipe was removed for all sizes, so the old one does not come back.
      await prisma.productVariant.update({
        where: { id: largeId },
        data: { active: false },
      });
      await save(
        recipe([], [], {
          basedOnNumber: 2,
          sizes: [regularId, newId].map((sizeId) => ({ sizeId, lines: [] })),
        }),
      );
      const { startsOn } = await read();
      expect(await versionOn(largeId, startsOn!)).toMatchObject({
        usesNoIngredients: false,
        lines: [],
      });
    });

    it('is for administrators only', async () => {
      const answers = await Promise.all(
        [Role.STAFF, null].map((role) =>
          send('POST', `/recipes/products/${productId}`, mark(), role),
        ),
      );

      expect(answers.map(({ status }) => status)).toEqual([403, 401]);
      expect(await savesOf()).toBe(0);
    });
  });

  describe('what is still to do', () => {
    const setActive = (id: string, active: boolean) =>
      prisma.productVariant.update({ where: { id }, data: { active } });

    it('counts a drink without a list, then with an amount missing, then none', async () => {
      const flags = { noList: true, amountMissing: false, canCopy: false };
      expect(await taskOf()).toMatchObject(flags);

      await save(
        recipe(
          [ml(condensedId, 35)],
          [{ inventoryItemId: condensedId, use: RecipeUse.AMOUNT_MISSING }],
        ),
      );
      expect(await taskOf()).toMatchObject({
        noList: false,
        amountMissing: true,
        canCopy: true,
      });

      await save(
        recipe(
          [ml(condensedId, 35)],
          [{ inventoryItemId: condensedId, use: RecipeUse.NOT_USED }],
          { basedOnNumber: 1 },
        ),
      );
      expect(await taskOf()).toMatchObject({
        noList: false,
        amountMissing: false,
      });
    });

    it('asks for the amount again after the unit of an item changed', async () => {
      await save(recipe([ml(condensedId, 35)]));
      await prisma.inventoryItem.update({
        where: { id: condensedId },
        data: { baseUnit: 'G' },
      });

      expect(await taskOf()).toMatchObject({ amountMissing: true });
    });

    it('does not ask for the amount of an item that became a cup', async () => {
      await save(
        recipe([
          ml(condensedId, 35),
          { inventoryItemId: strawId, use: RecipeUse.AMOUNT_MISSING },
        ]),
      );
      expect(await taskOf()).toMatchObject({ amountMissing: true });

      await prisma.productVariant.update({
        where: { id: regularId },
        data: { cupInventoryItemId: strawId },
      });

      expect(await taskOf()).toMatchObject({ amountMissing: false });
    });

    it('asks for an ingredient that was added while a size was switched off', async () => {
      await save(recipe([ml(condensedId, 35)]));
      await setActive(largeId, false);
      await save(
        recipe([], [], {
          basedOnNumber: 1,
          sizes: [
            { sizeId: regularId, lines: [ml(condensedId, 35), ml(milkId, 150)] },
          ],
        }),
      );
      expect(await taskOf()).toMatchObject({ amountMissing: false });

      await setActive(largeId, true);

      expect(await taskOf()).toMatchObject({ noList: false, amountMissing: true });
      expect((await read()).sizes[1]!.lines).toEqual([
        expect.objectContaining({ inventoryItemId: condensedId, use: 'AMOUNT' }),
        { inventoryItemId: milkId, use: 'AMOUNT_MISSING' },
      ]);
    });

    it('does not ask for an ingredient that was removed while a size was switched off', async () => {
      await save(recipe([ml(condensedId, 35), ml(milkId, 150)]));
      await setActive(largeId, false);
      await save(
        recipe([], [], {
          basedOnNumber: 1,
          sizes: [{ sizeId: regularId, lines: [ml(milkId, 150)] }],
        }),
      );
      await setActive(largeId, true);

      expect(await taskOf()).toMatchObject({ noList: false, amountMissing: false });
      const [regular, large] = (await read()).sizes;
      expect(regular!.lines!.map((line) => line.inventoryItemId)).toEqual([milkId]);
      expect(large!.lines).toHaveLength(2);
    });

    it('asks for an ingredient that only a switched-off size still names', async () => {
      await save(recipe([ml(condensedId, 35)]));
      await setActive(largeId, false);
      const { body: saved } = await save(
        recipe([], [], {
          basedOnNumber: 1,
          sizes: [
            { sizeId: regularId, lines: [ml(condensedId, 35), ml(milkId, 150)] },
          ],
        }),
      );
      await setActive(largeId, true);
      await setActive(regularId, false);

      expect(await taskOf()).toMatchObject({ noList: false, amountMissing: true });
      const { sizes } = await read();
      expect(sizes.map(({ id }) => id)).toEqual([largeId]);
      expect(sizes[0]!.lines).toEqual([
        expect.objectContaining({ inventoryItemId: condensedId, use: 'AMOUNT' }),
        { inventoryItemId: milkId, use: 'AMOUNT_MISSING' },
      ]);

      const [versions, items] = await Promise.all([
        recipes.versionsOf([regularId, largeId]),
        recipes.listIngredients(),
      ]);
      expect(
        ingredientsUsed(
          { businessDate: saved.startsOn, quantity: 1, servings: 1, shotChange: 0 },
          versions.get(largeId)!,
          [versions.get(regularId)!],
          new Map(items.map((item) => [item.id, item])),
        ),
      ).toMatchObject({
        status: 'LISTED',
        ingredients: [
          { inventoryItemId: condensedId, usedParts: 35 * 240, reason: null },
          { inventoryItemId: milkId, usedParts: null, reason: 'AMOUNT_MISSING' },
        ],
      });
    });

    it('does not ask for an ingredient that was added and removed again', async () => {
      const drink = await addDrink(['Small', 'Medium', 'Large']);
      const saveSizes = (
        count: number,
        basedOnNumber: number,
        lines: SaveRecipeLine[],
      ) =>
        save(
          {
            clientGeneratedId: randomUUID(),
            usesNoIngredients: false,
            basedOnNumber,
            sizes: drink.sizeIds
              .slice(0, count)
              .map((sizeId) => ({ sizeId, lines })),
          },
          drink.id,
        );
      const [, medium, large] = drink.sizeIds;
      const milk = ml(milkId, 150);
      expect((await saveSizes(3, 0, [milk])).status).toBe(201);
      await setActive(large!, false);
      expect((await saveSizes(2, 1, [milk, ml(condensedId, 35)])).status).toBe(201);
      await setActive(medium!, false);
      expect((await saveSizes(1, 2, [milk])).status).toBe(201);
      await setActive(medium!, true);
      await setActive(large!, true);

      expect(await taskOf(drink.id)).toMatchObject({ amountMissing: false });
      const { sizes } = await read(drink.id);
      expect(sizes[2]!.lines!.map((line) => line.inventoryItemId)).toEqual([milkId]);
    });

    it('loads the recipes of all drinks at once', async () => {
      await addDrink();
      const load = jest.spyOn(recipes, 'versionsOf');
      try {
        expect((await recipes.listTasks()).length).toBeGreaterThan(1);
        expect(load).toHaveBeenCalledTimes(1);
      } finally {
        load.mockRestore();
      }
    });

    it('asks about a new size, and not about one that is switched off', async () => {
      await save(recipe([ml(condensedId, 35)]));
      const { id } = await prisma.productVariant.create({
        data: { productId, name: 'Small', priceCents: 1, sortWeight: 9 },
      });
      expect(await taskOf()).toMatchObject({ noList: true, canCopy: true });

      await prisma.productVariant.update({
        where: { id },
        data: { active: false },
      });
      expect(await taskOf()).toMatchObject({ noList: false });
    });

    it('leaves out a drink that is not sold any more', async () => {
      await prisma.product.update({
        where: { id: productId },
        data: { active: false },
      });

      expect(await taskOf()).toBeUndefined();
    });
  });

  describe('the rest of the catalogue', () => {
    it('can still remove a size that was never sold', async () => {
      await save(recipe([ml(condensedId, 35)]));
      const response = await fetch(
        `${url}/catalog/products/${productId}/sizes/${largeId}`,
        { method: 'DELETE', headers: { Cookie: cookies[Role.ADMIN] } },
      );

      expect(response.status).toBe(204);
      expect((await read()).sizes.map(({ id }) => id)).toEqual([regularId]);
    });

    it('does not delete a stock item that a recipe names', async () => {
      await save(recipe([ml(condensedId, 35)]));

      expect(
        (await send('DELETE', `/inventory/items/${condensedId}`)).status,
      ).toBe(409);
    });
  });

  it('Access_StaffRole_IsRefusedOnEveryOwnerRoute', async () => {
    const routes = [
      ['GET', '/recipes/ingredients', undefined],
      ['GET', '/recipes/products', undefined],
      ['GET', `/recipes/products/${productId}`, undefined],
      ['POST', `/recipes/products/${productId}`, recipe([ml(condensedId, 35)])],
    ] as const;

    for (const [method, path, body] of routes) {
      expect((await send(method, path, body, Role.STAFF)).status).toBe(403);
      expect((await send(method, path, body, null)).status).toBe(401);
    }
    expect(await savesOf()).toBe(0);
  });

  describe('Constraint_InvalidRow_IsRefusedByDatabase', () => {
    let versionId: string;

    beforeEach(async () => {
      await save(recipe([]));
      const version = await prisma.recipeVersion.findFirstOrThrow({
        where: { productVariantId: regularId },
      });
      versionId = version.id;
    });

    it.each([
      ['a negative amount', 'AMOUNT', -24, 'ML'],
      ['zero', 'AMOUNT', 0, 'ML'],
      ['two decimals', 'AMOUNT', 25, 'ML'],
      ['more than a million', 'AMOUNT', 240_000_024, 'ML'],
      ['an amount without a number', 'AMOUNT', null, 'ML'],
      ['an amount without a unit', 'AMOUNT', 24, null],
      ['"not used" with a number', 'NOT_USED', 24, null],
      ['"missing" with a unit', 'AMOUNT_MISSING', null, 'ML'],
    ])('%s', async (_, use, parts, unit) => {
      await expect(
        prisma.$executeRaw`
          INSERT INTO "recipe_lines"
            ("id", "recipe_version_id", "inventory_item_id", "use", "amount_parts", "base_unit")
          VALUES
            (${randomUUID()}::uuid, ${versionId}::uuid, ${milkId}::uuid,
             ${use}::"RecipeUse", ${parts}, ${unit}::"StockBaseUnit")`,
      ).rejects.toThrow('recipe_lines_amount_check');
    });

    it('a second save with the same number', async () => {
      await expect(
        prisma.recipeSave.create({
          data: {
            clientGeneratedId: randomUUID(),
            productId,
            number: 1,
            startsOn: new Date('2098-12-28'),
            savedByUserId: users[Role.ADMIN],
          },
        }),
      ).rejects.toMatchObject({ code: 'P2002' });
    });
  });
});
