import { runPrisma } from './reporting-seed';

export interface SuggestedWorld {
  categoryName: string;
  /** Level items: a 360 ml bottle, a 750 g tub and a 1,000 g bag. */
  syrup: { id: string; name: string };
  cocoa: { id: string; name: string };
  beans: { id: string; name: string };
  /** Counted in cartons of 1,000 ml, with the open one. */
  oat: { id: string; name: string };
  /** Uses 35 ml, 35 g, 60 g and 150 ml. */
  latteId: string;
  mysteryId: string;
  mysteryName: string;
}

/** Ingredients with sizes and targets, a drink with a recipe and one without. */
export function seedSuggestedWorld(tag: string): SuggestedWorld {
  return JSON.parse(
    runPrisma(`
      const tag = ${JSON.stringify(tag)};
      const categoryName = 'QA Suggest ' + tag;
      const stockCategory = await prisma.stockCategory.create({
        data: { name: categoryName, sortWeight: -1 },
      });
      const add = async (key, name, data, target) => {
        const item = await prisma.inventoryItem.create({
          data: {
            sku: 'E2E-SUGGEST-' + key + '-' + tag,
            name: name + ' ' + tag,
            categoryId: stockCategory.id,
            countMethod: 'LEVEL',
            ...data,
            parLevels: { create: ['NORMAL', 'PEAK'].map((dayType) => ({ dayType, ...target })) },
          },
        });
        return { id: item.id, name: item.name };
      };
      const most = { parLevel: 'THREE_QUARTERS' };
      const syrup = await add('SYRUP', 'Hazelnut syrup',
        { unit: 'bottle', baseUnit: 'ML', fullSize: 360, packName: 'can', packSize: 360 }, { parLevel: 'LOW' });
      const cocoa = await add('COCOA', 'Cocoa powder',
        { unit: 'tub', baseUnit: 'G', fullSize: 750, packName: 'bag', packSize: 750 }, { parLevel: 'LOW' });
      const beans = await add('BEANS', 'House beans',
        { unit: 'bag', baseUnit: 'G', fullSize: 1000, packName: 'bag', packSize: 1000 }, most);
      const oat = await add('OAT', 'Oat drink',
        { unit: 'carton', countMethod: 'QUANTITY', openOneMeasured: true, baseUnit: 'ML', fullSize: 1000 },
        { parQty: 4 });

      const category = await prisma.category.create({
        data: { name: categoryName, sortWeight: 990400 },
      });
      const drink = (name) => prisma.product.create({
        data: {
          sku: 'E2E-SUGGEST-' + name + '-' + tag,
          name: name + ' ' + tag,
          categoryId: category.id,
          variants: { create: { name: 'Regular', priceCents: 15000, sortWeight: 0 } },
        },
        include: { variants: true },
      });
      const latte = await drink('QA Hazelnut latte');
      const mystery = await drink('QA Mystery latte with oat drink and two extra shots');
      const admin = await prisma.user.findFirstOrThrow({ where: { role: 'ADMIN' } });
      const line = (item, amount, baseUnit) => ({
        inventoryItemId: item.id, use: 'AMOUNT', amountParts: amount * 240, baseUnit,
      });
      await prisma.recipeSave.create({
        data: {
          clientGeneratedId: require('node:crypto').randomUUID(),
          productId: latte.id,
          number: 1,
          startsOn: new Date('2026-01-01T00:00:00Z'),
          savedByUserId: admin.id,
          versions: {
            create: {
              productVariantId: latte.variants[0].id,
              lines: {
                create: [
                  line(syrup, 35, 'ML'), line(cocoa, 35, 'G'),
                  line(beans, 60, 'G'), line(oat, 150, 'ML'),
                ],
              },
            },
          },
        },
      });
      process.stdout.write(JSON.stringify({
        categoryName, syrup, cocoa, beans, oat,
        latteId: latte.variants[0].id,
        mysteryId: mystery.variants[0].id,
        mysteryName: mystery.name,
      }));
    `),
  ) as SuggestedWorld;
}

/** One drink with a recipe that uses 10 of each item. They need a size. */
export function seedRecipeWith(tag: string, itemIds: string[]): void {
  runPrisma(`
    const name = 'QA Uses all ' + ${JSON.stringify(tag)};
    const items = await prisma.inventoryItem.findMany({
      where: { id: { in: ${JSON.stringify(itemIds)} } },
    });
    const admin = await prisma.user.findFirstOrThrow({ where: { role: 'ADMIN' } });
    const category = await prisma.category.create({ data: { name, sortWeight: 990401 } });
    const product = await prisma.product.create({
      data: {
        sku: name,
        name,
        categoryId: category.id,
        variants: { create: { name: 'Regular', priceCents: 15000, sortWeight: 0 } },
      },
      include: { variants: true },
    });
    await prisma.recipeSave.create({
      data: {
        clientGeneratedId: require('node:crypto').randomUUID(),
        productId: product.id,
        number: 1,
        startsOn: new Date('2026-01-01T00:00:00Z'),
        savedByUserId: admin.id,
        versions: {
          create: {
            productVariantId: product.variants[0].id,
            lines: {
              create: items.map(({ id, baseUnit }) => ({
                inventoryItemId: id, use: 'AMOUNT', amountParts: 10 * 240, baseUnit,
              })),
            },
          },
        },
      },
    });
  `);
}

/** The items would ask for a count in every later suite. */
export function clearSuggestedWorld({ syrup, cocoa, beans, oat }: SuggestedWorld): void {
  runPrisma(`
    await prisma.inventoryItem.updateMany({
      where: { id: { in: ${JSON.stringify([syrup, cocoa, beans, oat].map(({ id }) => id))} } },
      data: { active: false },
    });
  `);
}
