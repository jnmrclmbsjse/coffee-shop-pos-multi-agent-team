import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CountMethod, MovementType, StockLevel } from '@coffee-shop/shared';
import {
  CreateInventoryItemDto,
  CreateStockMovementDto,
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

describe('Deliveries and wastage', () => {
  it.each<[string | null, object]>([
    [null, { quantity: 1_000_000 }],
    [
      'This amount is too large. The most for one entry is 1,000,000.',
      { quantity: 1_000_001 },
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
});
