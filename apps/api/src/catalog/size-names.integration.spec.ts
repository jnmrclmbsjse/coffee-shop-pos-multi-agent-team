import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import type { ProductSizeDto } from './catalog.dto';
import { CatalogService } from './catalog.service';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

describeWithDatabase('Renaming the sizes of a product', () => {
  const categoryId = randomUUID();
  const productId = randomUUID();
  const smallId = randomUUID();
  const largeId = randomUUID();
  let prisma: PrismaService;
  let service: CatalogService;

  beforeAll(async () => {
    prisma = new PrismaService({
      datasources: { db: { url: testDatabaseUrl } },
    });
    service = new CatalogService(prisma);
    await prisma.category.create({
      data: { id: categoryId, name: `Sizes ${categoryId}`, sortWeight: 999 },
    });
    await prisma.product.create({
      data: { id: productId, sku: productId, name: 'Latte', categoryId },
    });
  });

  beforeEach(async () => {
    await prisma.productVariant.deleteMany({ where: { productId } });
    await prisma.productVariant.createMany({
      data: [
        { id: smallId, name: 'Small', priceCents: 100, sortWeight: 1 },
        { id: largeId, name: 'Large', priceCents: 200, sortWeight: 2 },
      ].map((size) => ({ ...size, productId })),
    });
  });

  afterAll(async () => {
    await prisma.productVariant.deleteMany({ where: { productId } });
    await prisma.product.deleteMany({ where: { id: productId } });
    await prisma.category.deleteMany({ where: { id: categoryId } });
    await prisma.$disconnect();
  });

  const size = (
    id: string | undefined,
    name: string,
    priceCents: number,
  ): ProductSizeDto => ({ id, name, priceCents, sortWeight: 1, active: true });

  const saved = async () =>
    Object.fromEntries(
      (await prisma.productVariant.findMany({ where: { productId } })).map(
        ({ id, name, priceCents }) => [id, `${name} ${priceCents}`],
      ),
    );

  it('swaps two names in one save', async () => {
    const product = await service.updateProduct(productId, {
      sizes: [size(smallId, 'Large', 100), size(largeId, 'Small', 200)],
    });

    expect(product.variants.map(({ name }) => name).sort()).toEqual([
      'Large',
      'Small',
    ]);
    expect(await saved()).toEqual({
      [smallId]: 'Large 100',
      [largeId]: 'Small 200',
    });
  });

  it('gives the old name of a size to a new size', async () => {
    await service.updateProduct(productId, {
      sizes: [size(undefined, 'Small', 50), size(smallId, 'Medium', 100)],
    });

    expect(Object.values(await saved()).sort()).toEqual([
      'Large 200',
      'Medium 100',
      'Small 50',
    ]);
  });

  it('still refuses the name of a size that is not in the save', async () => {
    await expect(
      service.updateProduct(productId, {
        name: 'Changed',
        sizes: [size(smallId, 'Large', 300)],
      }),
    ).rejects.toMatchObject({
      status: 409,
      message: 'A category or size with this name already exists',
    });

    expect(await saved()).toEqual({
      [smallId]: 'Small 100',
      [largeId]: 'Large 200',
    });
    expect(
      await prisma.product.findUnique({ where: { id: productId } }),
    ).toMatchObject({ name: 'Latte' });
  });

  it('still refuses the same name twice in one save', async () => {
    await expect(
      service.updateProduct(productId, {
        sizes: [size(smallId, 'Large', 100), size(largeId, 'large', 200)],
      }),
    ).rejects.toMatchObject({
      status: 400,
      message: 'Size names must be unique within a product',
    });
  });
});
