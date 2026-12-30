import {
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import {
  CountMethod,
  StockCountPhase,
  Prisma,
} from '@prisma/client';
import { StockLevel } from '@coffee-shop/shared';
import type { PrismaService } from '../prisma/prisma.service';
import type {
  OpenTradingDay,
  TradingDayService,
} from '../trading-day/trading-day.service';
import type { ClosingSuggestionsService } from './closing-suggestions.service';
import type { ExpectedAmountsService } from './expected-amounts.service';
import { StockCountsService } from './stock-counts.service';

describe('StockCountsService', () => {
  const businessDate = new Date('2026-07-23T00:00:00.000Z');
  const recordedAt = new Date('2026-07-23T08:00:00.000Z');
  const openDay: OpenTradingDay = {
    id: 'day-id',
    locationId: null,
    businessDate,
    dayType: 'NORMAL',
    openingFloatCents: 50000,
    openedAt: new Date('2026-07-23T00:00:00.000Z'),
    openedByStaffMember: { displayName: 'Staff Member' },
  };

  // cups-counted-first.integration.spec.ts covers the expected numbers.
  const expectedAmounts = {
    forCount: jest
      .fn()
      .mockResolvedValue({ expected: new Map(), firstTotals: new Map() }),
  };
  const suggestions = { forCount: jest.fn().mockResolvedValue(new Map()) };

  function createPrisma() {
    const prisma = {
      inventoryItem: {
        findMany: jest.fn(),
      },
      staffMember: {
        findMany: jest.fn(),
        findFirst: jest.fn(),
      },
      stockCount: {
        findFirst: jest.fn(),
        create: jest.fn(),
      },
      tradingDay: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      dayReopening: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      // Saving locks the open day first.
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'day-id' }]),
      $transaction: jest.fn(),
    };
    prisma.$transaction.mockImplementation(
      async (callback: (client: typeof prisma) => unknown) =>
        callback(prisma),
    );
    return prisma;
  }

  function createTradingDay(current: OpenTradingDay | null = openDay) {
    return {
      findCurrentOpenDay: jest.fn().mockResolvedValue(current),
      toResponse: jest.fn((day: OpenTradingDay | null) =>
        day
          ? {
              isOpen: true,
              businessDate: '2026-07-23',
              dayType: 'NORMAL',
            }
          : {
              isOpen: false,
              businessDate: null,
              dayType: null,
            },
      ),
    };
  }

  function countRecord(overrides: Record<string, unknown> = {}) {
    return {
      id: 'count-id',
      locationId: null,
      businessDate,
      phase: StockCountPhase.OPEN,
      recordedAt,
      cutOffAt: recordedAt,
      submittedByStaffMemberId: 'staff-id',
      submittedByNameSnapshot: 'Alex',
      shiftLeadStaffMemberId: null,
      shiftLeadNameSnapshot: null,
      notes: null,
      correctsStockCountId: null,
      lines: [
        {
          id: 'line-id',
          stockCountId: 'count-id',
          inventoryItemId: 'item-id',
          quantity: 4,
          level: null,
          storageQuarters: null,
          notes: null,
          inventoryItem: { name: 'Beans' },
        },
      ],
      ...overrides,
    };
  }

  function createService(
    prisma = createPrisma(),
    tradingDay = createTradingDay(),
  ) {
    return {
      prisma,
      tradingDay,
      service: new StockCountsService(
        prisma as unknown as PrismaService,
        tradingDay as unknown as TradingDayService,
        expectedAmounts as unknown as ExpectedAmountsService,
        suggestions as unknown as ClosingSuggestionsService,
      ),
    };
  }

  function validInput() {
    return {
      phase: 'open' as const,
      submittedByStaffMemberId: 'staff-id',
      lines: [{ inventoryItemId: 'item-id', quantity: 4 }],
    };
  }

  function prepareSubmit(prisma: ReturnType<typeof createPrisma>) {
    prisma.staffMember.findFirst.mockResolvedValue({
      id: 'staff-id',
      displayName: 'Alex',
    });
    prisma.inventoryItem.findMany.mockResolvedValue([
      {
        id: 'item-id',
        active: true,
        critical: true,
        countMethod: CountMethod.QUANTITY,
      },
    ]);
    prisma.stockCount.create.mockResolvedValue(countRecord());
  }

  it('returns active critical items and compared cups and lids on the opening sheet', async () => {
    const { prisma, service } = createService();
    prisma.inventoryItem.findMany.mockResolvedValue([]);
    prisma.stockCount.findFirst.mockResolvedValue(null);

    await service.openingSheet();

    expect(prisma.inventoryItem.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          active: true,
          OR: [{ critical: true }, { reconciled: true }],
        },
        orderBy: [
          { category: { sortWeight: 'asc' } },
          { category: { name: 'asc' } },
          { name: 'asc' },
        ],
      }),
    );
  });

  it('orders the closing sheet by category, then critical, then name', async () => {
    const { prisma, service } = createService();
    prisma.inventoryItem.findMany.mockResolvedValue([]);
    prisma.stockCount.findFirst.mockResolvedValue(null);

    await service.closingSheet();

    expect(prisma.inventoryItem.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { active: true },
        orderBy: [
          { category: { sortWeight: 'asc' } },
          { category: { name: 'asc' } },
          { critical: 'desc' },
          { name: 'asc' },
        ],
      }),
    );
  });

  it('flattens the item category onto each count sheet item', async () => {
    const { prisma, service } = createService();
    prisma.inventoryItem.findMany.mockResolvedValue([
      {
        id: 'item-id',
        name: 'Cup',
        size: '16 oz',
        unit: 'pcs',
        countMethod: CountMethod.QUANTITY,
        critical: true,
        categoryId: 'category-id',
        category: { name: 'Packaging' },
      },
    ]);
    prisma.stockCount.findFirst.mockResolvedValue(null);

    await expect(service.openingSheet()).resolves.toMatchObject({
      items: [
        {
          id: 'item-id',
          categoryId: 'category-id',
          categoryName: 'Packaging',
        },
      ],
    });
  });

  it('returns only active staff alphabetically', async () => {
    const { prisma, service } = createService();
    prisma.staffMember.findMany.mockResolvedValue([
      { id: 'staff-id', displayName: 'Alex' },
    ]);

    const result = await service.listActiveStaff();

    expect(prisma.staffMember.findMany).toHaveBeenCalledWith({
      where: { isActive: true },
      orderBy: { displayName: 'asc' },
      select: { id: true, displayName: true },
    });
    expect(result).toEqual([{ id: 'staff-id', displayName: 'Alex' }]);
    expect(JSON.stringify(result)).not.toMatch(/employment|sss|philhealth|pagibig|tin/i);
  });

  it('returns the latest submitted count for the phase', async () => {
    const { prisma, service } = createService();
    prisma.inventoryItem.findMany.mockResolvedValue([]);
    prisma.stockCount.findFirst.mockResolvedValue(
      countRecord({
        id: 'newer-count',
        recordedAt: new Date('2026-07-23T09:00:00.000Z'),
      }),
    );

    const result = await service.openingSheet();

    expect(result.submittedCount?.id).toBe('newer-count');
    expect(prisma.stockCount.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
      }),
    );
  });

  it('returns null when there is no prior closing count', async () => {
    const { prisma, service } = createService();
    prisma.inventoryItem.findMany.mockResolvedValue([]);
    prisma.stockCount.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null);

    await expect(service.openingSheet()).resolves.toMatchObject({
      lastClosingCount: null,
    });
    expect(prisma.stockCount.findFirst).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: {
          locationId: null,
          phase: StockCountPhase.CLOSE,
        },
        orderBy: [
          { businessDate: 'desc' },
          { recordedAt: 'desc' },
          { id: 'desc' },
        ],
      }),
    );
  });

  it('returns the last closing date and submitter on the opening sheet', async () => {
    const { prisma, service } = createService();
    prisma.inventoryItem.findMany.mockResolvedValue([]);
    prisma.stockCount.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(
        countRecord({
          id: 'closing-count',
          businessDate: new Date('2026-07-22T00:00:00.000Z'),
          phase: StockCountPhase.CLOSE,
          submittedByNameSnapshot: 'Morgan',
        }),
      );

    await expect(service.openingSheet()).resolves.toMatchObject({
      lastClosingCount: {
        id: 'closing-count',
        businessDate: '2026-07-22',
        phase: 'close',
        submittedByNameSnapshot: 'Morgan',
      },
    });
  });

  it('returns the latest correction in a closing-count chain', async () => {
    const { prisma, service } = createService();
    prisma.inventoryItem.findMany.mockResolvedValue([]);
    prisma.stockCount.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(
        countRecord({
          id: 'corrected-closing-count',
          phase: StockCountPhase.CLOSE,
          recordedAt: new Date('2026-07-22T19:30:00.000Z'),
          correctsStockCountId: 'superseded-closing-count',
        }),
      );

    const result = await service.openingSheet();

    expect(result.lastClosingCount?.id).toBe('corrected-closing-count');
    expect(prisma.stockCount.findFirst).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        orderBy: [
          { businessDate: 'desc' },
          { recordedAt: 'desc' },
          { id: 'desc' },
        ],
      }),
    );
  });

  it('returns a closing count from several business days earlier', async () => {
    const { prisma, service } = createService();
    prisma.inventoryItem.findMany.mockResolvedValue([]);
    prisma.stockCount.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(
        countRecord({
          businessDate: new Date('2026-07-18T00:00:00.000Z'),
          phase: StockCountPhase.CLOSE,
        }),
      );

    const result = await service.openingSheet();

    expect(result.lastClosingCount?.businessDate).toBe('2026-07-18');
    expect(prisma.stockCount.findFirst.mock.calls[1]![0].where).not.toHaveProperty(
      'businessDate',
    );
  });

  it('does not look up or return a prior close for the closing sheet', async () => {
    const { prisma, service } = createService();
    prisma.inventoryItem.findMany.mockResolvedValue([]);
    prisma.stockCount.findFirst.mockResolvedValue(null);

    await expect(service.closingSheet()).resolves.toMatchObject({
      lastClosingCount: null,
    });
    expect(prisma.stockCount.findFirst).toHaveBeenCalledTimes(1);
  });

  it('returns both quantity and level lines from the last closing count', async () => {
    const { prisma, service } = createService();
    prisma.inventoryItem.findMany.mockResolvedValue([]);
    prisma.stockCount.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(
        countRecord({
          phase: StockCountPhase.CLOSE,
          lines: [
            {
              id: 'quantity-line',
              stockCountId: 'count-id',
              inventoryItemId: 'quantity-item',
              quantity: 4,
              level: null,
              storageQuarters: null,
              notes: null,
              inventoryItem: { name: 'Beans' },
            },
            {
              id: 'level-line',
              stockCountId: 'count-id',
              inventoryItemId: 'level-item',
              quantity: null,
              level: StockLevel.EMPTY,
              storageQuarters: null,
              notes: null,
              inventoryItem: { name: 'Milk' },
            },
          ],
        }),
      );

    await expect(service.openingSheet()).resolves.toMatchObject({
      lastClosingCount: {
        lines: [
          {
            inventoryItemId: 'quantity-item',
            quantity: 4,
            level: null,
          },
          {
            inventoryItemId: 'level-item',
            quantity: null,
            level: StockLevel.EMPTY,
          },
        ],
      },
    });
  });

  it('rejects a level for a quantity-counted item', async () => {
    const { prisma, service } = createService();
    prepareSubmit(prisma);

    await expect(
      service.submit({
        ...validInput(),
        lines: [
          { inventoryItemId: 'item-id', level: StockLevel.LOW },
        ],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.stockCount.create).not.toHaveBeenCalled();
  });

  it('rejects a quantity for a level-counted item', async () => {
    const { prisma, service } = createService();
    prepareSubmit(prisma);
    prisma.inventoryItem.findMany.mockResolvedValue([
      {
        id: 'item-id',
        active: true,
        critical: true,
        countMethod: CountMethod.LEVEL,
      },
    ]);

    await expect(service.submit(validInput())).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.stockCount.create).not.toHaveBeenCalled();
  });

  it('rejects a negative quantity even when called without DTO validation', async () => {
    const { service } = createService();

    await expect(
      service.submit({
        ...validInput(),
        lines: [{ inventoryItemId: 'item-id', quantity: -1 }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('omits blank items instead of creating zero-valued lines', async () => {
    const { prisma, service } = createService();
    prepareSubmit(prisma);

    await service.submit(validInput());

    expect(prisma.stockCount.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          lines: {
            create: [
              expect.objectContaining({
                inventoryItemId: 'item-id',
                quantity: 4,
                level: null,
                storageQuarters: null,
                notes: null,
              }),
            ],
          },
        }),
      }),
    );
  });

  // The barista's note. Opening and closing counts are the SAME record shape
  // distinguished only by `phase`, so both phases are exercised here — that
  // equivalence is the reason the field was not restricted to closing.
  it.each([['open'], ['close']] as const)(
    'persists the session note on a %s count',
    async (phase) => {
      const { prisma, service } = createService();
      prepareSubmit(prisma);
      prisma.inventoryItem.findMany.mockResolvedValue([
        {
          id: 'item-id',
          active: true,
          critical: true,
          countMethod: CountMethod.QUANTITY,
        },
      ]);

      await service.submit({
        ...validInput(),
        phase,
        notes: 'Chest freezer reading 4C, flagged to maintenance.',
      });

      expect(prisma.stockCount.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            notes: 'Chest freezer reading 4C, flagged to maintenance.',
          }),
        }),
      );
    },
  );

  it('persists a per-item note on the line it belongs to', async () => {
    const { prisma, service } = createService();
    prepareSubmit(prisma);

    await service.submit({
      ...validInput(),
      lines: [
        { inventoryItemId: 'item-id', quantity: 4, notes: '3 lids cracked' },
      ],
    });

    expect(prisma.stockCount.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          lines: {
            create: [
              expect.objectContaining({
                inventoryItemId: 'item-id',
                quantity: 4,
                notes: '3 lids cracked',
              }),
            ],
          },
        }),
      }),
    );
  });

  it('stores a null item note when the line carries none', async () => {
    const { prisma, service } = createService();
    prepareSubmit(prisma);

    await service.submit(validInput());

    const data = prisma.stockCount.create.mock.calls[0]![0].data;
    expect(data.lines.create[0]).toEqual(
      expect.objectContaining({ notes: null }),
    );
  });

  it('returns the item note on the submitted count line', async () => {
    const { prisma, service } = createService();
    prepareSubmit(prisma);
    prisma.stockCount.create.mockResolvedValue(
      countRecord({
        lines: [
          {
            id: 'line-id',
            stockCountId: 'count-id',
            inventoryItemId: 'item-id',
            quantity: 4,
            level: null,
            storageQuarters: null,
            notes: 'Bag split, repacked',
            inventoryItem: { name: 'Beans' },
          },
        ],
      }),
    );

    const submitted = await service.submit(validInput());

    expect(submitted.lines[0]).toEqual(
      expect.objectContaining({
        itemName: 'Beans',
        notes: 'Bag split, repacked',
      }),
    );
  });

  it('stores null when no note was given', async () => {
    const { prisma, service } = createService();
    prepareSubmit(prisma);

    await service.submit(validInput());

    expect(prisma.stockCount.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ notes: null }),
      }),
    );
  });

  it('returns the stored note on the submitted count', async () => {
    const { prisma, service } = createService();
    prepareSubmit(prisma);
    prisma.stockCount.create.mockResolvedValue(
      countRecord({ notes: 'Two crates of beans arrived mid-count.' }),
    );

    const submitted = await service.submit(validInput());

    expect(submitted.notes).toBe('Two crates of beans arrived mid-count.');
  });

  it('reports a null note rather than omitting the field', async () => {
    const { prisma, service } = createService();
    prepareSubmit(prisma);

    const submitted = await service.submit(validInput());

    // `notes` is `string | null` in the shared contract, so an absent note
    // must read back as an explicit null — `undefined` would serialise the key
    // away and make the web client's `!== null` check silently wrong.
    expect(submitted.notes).toBeNull();
    expect('notes' in submitted).toBe(true);
  });

  describe('correcting a count', () => {
    const priorId = '2c7c0a6e-2f7c-4d6a-9a53-0d2a2d8f1c11';

    function priorCount(overrides: Record<string, unknown> = {}) {
      return {
        id: priorId,
        businessDate,
        locationId: null,
        phase: StockCountPhase.OPEN,
        lines: [],
        ...overrides,
      };
    }

    it('links the new count to the count it corrects', async () => {
      const { prisma, service } = createService();
      prepareSubmit(prisma);
      prisma.stockCount.findFirst
        .mockResolvedValueOnce(priorCount())
        .mockResolvedValueOnce(null);

      await service.submit({ ...validInput(), correctsStockCountId: priorId });

      expect(prisma.stockCount.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ correctsStockCountId: priorId }),
        }),
      );
    });

    it('stores no link for a first count', async () => {
      const { prisma, service } = createService();
      prepareSubmit(prisma);

      await service.submit(validInput());

      expect(prisma.stockCount.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ correctsStockCountId: null }),
        }),
      );
    });

    it('turns a concurrent duplicate correction into the same 400, not a 500', async () => {
      const { prisma, service } = createService();
      prepareSubmit(prisma);
      prisma.stockCount.findFirst
        .mockResolvedValueOnce(priorCount())
        .mockResolvedValueOnce(null);
      // The pre-check passed, but another correction won the race: the
      // database unique index refuses this insert.
      prisma.stockCount.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
          code: 'P2002',
          clientVersion: 'test',
          meta: { target: ['corrects_stock_count_id'] },
        }),
      );

      await expect(
        service.submit({ ...validInput(), correctsStockCountId: priorId }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('does not disguise an unrelated unique violation as a correction conflict', async () => {
      const { prisma, service } = createService();
      prepareSubmit(prisma);
      const lineConflict = new Prisma.PrismaClientKnownRequestError(
        'Unique constraint failed',
        {
          code: 'P2002',
          clientVersion: 'test',
          meta: { target: ['stock_count_id', 'inventory_item_id'] },
        },
      );
      prisma.stockCount.create.mockRejectedValue(lineConflict);

      await expect(service.submit(validInput())).rejects.toBe(lineConflict);
    });

    it.each([
      ['an unknown count', null, null],
      ['a count from the other phase', priorCount({ phase: StockCountPhase.CLOSE }), null],
      [
        'a count from another day',
        priorCount({ businessDate: new Date('2026-07-22T00:00:00.000Z') }),
        null,
      ],
      ['a count that was already corrected', priorCount(), { id: 'later-id' }],
    ])('refuses to correct %s and records nothing', async (_label, target, existing) => {
      const { prisma, service } = createService();
      prepareSubmit(prisma);
      prisma.stockCount.findFirst
        .mockResolvedValueOnce(target)
        .mockResolvedValueOnce(existing);

      await expect(
        service.submit({ ...validInput(), correctsStockCountId: priorId }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.stockCount.create).not.toHaveBeenCalled();
    });
  });

  it('snapshots submitter and shift-lead names in one transaction', async () => {
    const { prisma, service } = createService();
    prisma.staffMember.findFirst
      .mockResolvedValueOnce({
        id: 'staff-id',
        displayName: 'Alex',
      })
      .mockResolvedValueOnce({
        id: 'lead-id',
        displayName: 'Sam',
      });
    prisma.inventoryItem.findMany.mockResolvedValue([
      {
        id: 'item-id',
        active: true,
        critical: true,
        countMethod: CountMethod.QUANTITY,
      },
    ]);
    prisma.stockCount.create.mockResolvedValue(
      countRecord({
        shiftLeadStaffMemberId: 'lead-id',
        shiftLeadNameSnapshot: 'Sam',
      }),
    );

    await service.submit({
      ...validInput(),
      shiftLeadStaffMemberId: 'lead-id',
    });

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.stockCount.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          submittedByNameSnapshot: 'Alex',
          shiftLeadNameSnapshot: 'Sam',
        }),
      }),
    );
  });

  it('returns an empty sheet state when no day is open', async () => {
    const { service } = createService(
      createPrisma(),
      createTradingDay(null),
    );

    await expect(service.openingSheet()).resolves.toEqual({
      businessDay: {
        isOpen: false,
        businessDate: null,
        dayType: null,
      },
      phase: 'open',
      items: [],
      submittedCount: null,
      lastClosingCount: null,
      countAgain: null,
    });
  });

  it('returns 409 without writing when no day is open', async () => {
    const prisma = createPrisma();
    const { service } = createService(
      prisma,
      createTradingDay(null),
    );

    await expect(service.submit(validInput())).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
