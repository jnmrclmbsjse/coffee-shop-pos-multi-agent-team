import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  CountMethod,
  MovementType,
  StockGapReason,
  StockLevel,
} from '@coffee-shop/shared';
import {
  CreateInventoryItemDto,
  CreateStockMovementDto,
  ExpectedAmountsDto,
  StockGapsQueryDto,
  StockMovementHistoryQueryDto,
  SubmitStockCountDto,
  UpsertParLevelDto,
} from './inventory.dto';

describe('Inventory DTO validation', () => {
  const categoryId = '56fe72cc-5c03-466c-bd87-7c5d2d732bbe';

  it('defaults a new item to pcs, Quantity, active, and false flags', async () => {
    const item = plainToInstance(CreateInventoryItemDto, {
      categoryId,
      name: 'Milk',
    });

    expect(await validate(item)).toHaveLength(0);
    expect(item).toMatchObject({
      unit: 'pcs',
      countMethod: CountMethod.QUANTITY,
      critical: false,
      reconciled: false,
      active: true,
    });
  });

  it('trims item fields and converts a blank optional size to null', async () => {
    const item = plainToInstance(CreateInventoryItemDto, {
      categoryId,
      name: '  Milk  ',
      unit: ' carton ',
      size: '   ',
    });

    expect(await validate(item)).toHaveLength(0);
    expect(item).toMatchObject({
      name: 'Milk',
      unit: 'carton',
      size: null,
    });
  });

  it.each([
    { parQty: -1 },
    { parQty: 1.5 },
    { parQty: 10, lowThreshold: -1 },
    { parQty: 10, lowThreshold: 2.5 },
    { parQty: 10, lowThreshold: 5, urgentThreshold: -1 },
    { parQty: 10, lowThreshold: 5, urgentThreshold: 1.5 },
  ])('rejects negative or non-whole par input: %j', async (input) => {
    const parLevel = plainToInstance(UpsertParLevelDto, input);

    expect(await validate(parLevel)).not.toHaveLength(0);
  });

  it.each([
    { parQty: 10, lowThreshold: 5, urgentThreshold: 2 },
    { parLevel: StockLevel.HALF },
  ])('accepts a valid par payload shape: %j', async (input) => {
    const parLevel = plainToInstance(UpsertParLevelDto, input);

    expect(await validate(parLevel)).toHaveLength(0);
  });

  it('rejects a level outside the StockLevel vocabulary', async () => {
    const parLevel = plainToInstance(UpsertParLevelDto, {
      parLevel: 'ALMOST_FULL',
    });

    expect(await validate(parLevel)).not.toHaveLength(0);
  });
});

describe.each([
  [
    'stock count',
    SubmitStockCountDto,
    {
      phase: 'close',
      submittedByStaffMemberId: '56fe72cc-5c03-466c-bd87-7c5d2d732bbe',
      lines: [
        {
          inventoryItemId: '56fe72cc-5c03-466c-bd87-7c5d2d732bbe',
          quantity: 1,
        },
      ],
    },
  ],
  [
    'stock movement',
    CreateStockMovementDto,
    {
      inventoryItemId: '56fe72cc-5c03-466c-bd87-7c5d2d732bbe',
      type: MovementType.DELIVERY,
      quantity: 1,
    },
  ],
])('The save id of a %s', (_label, metatype, body) => {
  // The options the API uses (main.ts).
  const pipe = new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  const receive = (input: object) =>
    pipe.transform(input, { type: 'body', metatype });

  it('is optional, for pages loaded before it existed', async () => {
    await expect(receive(body)).resolves.toMatchObject(body);
  });

  it('is kept when it is a UUID and refused when it is not', async () => {
    const clientGeneratedId = 'b4d5169f-3747-44a0-a011-1b22cadf26eb';
    await expect(
      receive({ ...body, clientGeneratedId }),
    ).resolves.toMatchObject({ clientGeneratedId });
    await expect(
      receive({ ...body, clientGeneratedId: 'not-an-id' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('The business day of a count', () => {
  const pipe = new ValidationPipe({ transform: true, whitelist: true });
  const id = '56fe72cc-5c03-466c-bd87-7c5d2d732bbe';
  const receive = (businessDate?: unknown) =>
    pipe.transform(
      {
        businessDate,
        phase: 'close',
        submittedByStaffMemberId: id,
        lines: [{ inventoryItemId: id, quantity: 1 }],
      },
      { type: 'body', metatype: SubmitStockCountDto },
    );

  it('is optional, for pages loaded before it existed', async () => {
    await expect(receive()).resolves.toMatchObject({ phase: 'close' });
    await expect(receive('2026-12-28')).resolves.toMatchObject({
      businessDate: '2026-12-28',
    });
  });

  it.each(['2026-02-31', '28/12/2026', 5])('refuses %s', async (date) => {
    await expect(receive(date)).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('The saved count that a count page showed', () => {
  const pipe = new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  const id = '56fe72cc-5c03-466c-bd87-7c5d2d732bbe';
  const receive = async (seen: object) => {
    const input = (await pipe.transform(
      {
        phase: 'close',
        submittedByStaffMemberId: id,
        lines: [{ inventoryItemId: id, quantity: 1 }],
        ...seen,
      },
      { type: 'body', metatype: SubmitStockCountDto },
    )) as SubmitStockCountDto;
    return input.seenStockCountId;
  };

  it('tells "showed none" from "did not say"', async () => {
    await expect(receive({ seenStockCountId: null })).resolves.toBeNull();
    await expect(receive({ seenStockCountId: id })).resolves.toBe(id);
    await expect(receive({})).resolves.toBeUndefined();
  });

  it('refuses something that is not a count', async () => {
    await expect(receive({ seenStockCountId: 'newest' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});

describe('The storage amount of a count line', () => {
  const pipe = new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  const id = '56fe72cc-5c03-466c-bd87-7c5d2d732bbe';
  const receive = (storageQuarters: unknown) =>
    pipe.transform(
      {
        phase: 'close',
        submittedByStaffMemberId: id,
        lines: [{ inventoryItemId: id, quantity: 1, storageQuarters }],
      },
      { type: 'body', metatype: SubmitStockCountDto },
    ) as Promise<SubmitStockCountDto>;

  it.each([0, 11, 400, undefined, null])('accepts %s', async (amount) => {
    const { lines } = await receive(amount);
    expect(lines[0]!.storageQuarters).toBe(amount);
  });

  it.each([-1, 0.25, '4', 4_000_001])('refuses %s', async (amount) => {
    await expect(receive(amount)).rejects.toBeInstanceOf(BadRequestException);
  });

  const receiveLine = (line: object) =>
    pipe.transform(
      {
        phase: 'close',
        submittedByStaffMemberId: id,
        lines: [{ inventoryItemId: id, ...line }],
      },
      { type: 'body', metatype: SubmitStockCountDto },
    ) as Promise<SubmitStockCountDto>;

  it.each([
    { quantity: 1_000_001 },
    { quantity: 1, storageQuarters: 4_000_001 },
  ])('says in plain words that %j is too large', async (line) => {
    await expect(receiveLine(line)).rejects.toMatchObject({
      response: {
        message: [
          expect.stringContaining(
            'This number is too large. The most for one item is 1,000,000.',
          ),
        ],
      },
    });
  });

  it('takes the largest number, packs and how full the open one is', async () => {
    const line = {
      quantity: 1_000_000,
      storageQuarters: 4_000_000,
      storageByPack: true,
      openLevel: 'HALF',
    };
    expect((await receiveLine(line)).lines[0]).toMatchObject(line);
    await expect(
      receiveLine({ quantity: 1, openLevel: 'BRIM' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('Deliveries and wastage', () => {
  it.each<[string | null, object]>([
    [null, { quantity: 1_000_000 }],
    [
      'This amount is too large. The most for one entry is 1,000,000.',
      { quantity: 1_000_001 },
    ],
    [
      'This amount is too large. The most for one entry is 1,000,000.',
      { quantity: 1_000_001, baseUnit: 'PIECE' },
    ],
    [null, { quantity: 1_008_000, baseUnit: 'ML' }],
    [null, { quantity: 100_000_000, baseUnit: 'G' }],
    [
      'This amount is too large. The most for one entry is 100,000,000.',
      { quantity: 100_000_001, baseUnit: 'G' },
    ],
    [null, { businessDate: '2026-12-28' }],
    ['businessDate must be a valid date', { businessDate: '2026-02-31' }],
    [null, { seenDeliveryIds: Array(200).fill(randomUUID()) }],
    [
      'seenDeliveryIds must contain no more than 200 elements',
      { seenDeliveryIds: Array(201).fill(randomUUID()) },
    ],
  ])('answers %s for %j', async (message, input) => {
    const errors = await validate(
      plainToInstance(CreateStockMovementDto, {
        inventoryItemId: randomUUID(),
        type: 'DELIVERY',
        quantity: 1,
        ...input,
      }),
    );

    expect(
      errors.flatMap(({ constraints }) => Object.values(constraints ?? {})),
    ).toEqual(message === null ? [] : [message]);
  });

  it.each<[boolean, object]>([
    [true, {}],
    [true, { from: '2026-12-01', to: '2026-12-31', type: 'WASTAGE', page: '2' }],
    [false, { from: '2026-02-31' }],
    [false, { to: '27/12/2026' }],
    [false, { type: 'GIFT' }],
    [false, { inventoryItemId: 'milk' }],
    [false, { page: '0' }],
  ])('answers %s for the delivery history filters %j', async (valid, query) => {
    const errors = await validate(
      plainToInstance(StockMovementHistoryQueryDto, query),
    );

    expect(errors.length === 0).toBe(valid);
  });

  describe('gaps in cups and lids', () => {
    const inventoryItemId = '0f0a1cf2-7f6f-4a4f-9d2b-6f7d1d0f6a11';
    const count = (line: object) =>
      plainToInstance(SubmitStockCountDto, {
        phase: 'close',
        submittedByStaffMemberId: inventoryItemId,
        lines: [{ inventoryItemId, quantity: 1, ...line }],
      });

    it('accepts a count line with a reason, and one from an older page', async () => {
      const withReason = count({
        gapReason: StockGapReason.OTHER,
        gapReasonNotes: '  Box was wet ',
      });
      expect(await validate(withReason)).toHaveLength(0);
      expect(withReason.lines[0]!.gapReasonNotes).toBe('Box was wet');
      expect(await validate(count({}))).toHaveLength(0);
    });

    it.each([
      { gapReason: 'REFILLED_FROM_STORAGE' },
      { gapReason: StockGapReason.OTHER, gapReasonNotes: 'x'.repeat(501) },
    ])('refuses %j', async (line) => {
      expect(await validate(count(line))).not.toHaveLength(0);
    });

    it('asks for an expected number only with both places counted', async () => {
      const ask = (line: object) =>
        validate(
          plainToInstance(ExpectedAmountsDto, {
            phase: 'close',
            lines: [{ inventoryItemId, ...line }],
          }),
        );
      expect(await ask({ quantity: 27, storageQuarters: 400 })).toHaveLength(0);
      for (const line of [
        { quantity: 27 },
        { storageQuarters: 400 },
        { quantity: null, storageQuarters: 400 },
        { quantity: -1, storageQuarters: 400 },
        { quantity: 1.5, storageQuarters: 400 },
      ]) {
        expect(await ask(line)).not.toHaveLength(0);
      }
    });

    it('takes a real date for the list of gaps', async () => {
      const query = (businessDate?: string) =>
        validate(plainToInstance(StockGapsQueryDto, { businessDate }));
      expect(await query('2026-12-27')).toHaveLength(0);
      expect(await query('2026-02-31')).not.toHaveLength(0);
      expect(await query()).not.toHaveLength(0);
    });
  });
});
