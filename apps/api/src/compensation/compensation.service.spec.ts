import { NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ALLOWANCE_DESCRIPTION_PRESETS,
  cents,
  CompensationAdjustmentKind,
} from '@coffee-shop/shared';
import type { PrismaService } from '../prisma/prisma.service';
import type { ReportingService } from '../reporting/reporting.service';
import { CompensationService } from './compensation.service';

describe('CompensationService', () => {
  const staffMemberId = '9e55c455-879c-4ea8-8365-433e0e2cf4a3';
  const locationId = '0dd85c48-9de0-405e-a899-803108c161d4';
  const entryId = '190d7f48-9389-4a6d-9348-fe056148bb97';
  const adjustmentId = '378de65f-e46d-45eb-a5c2-9d35cfe95d94';
  const adminUserId = '44fc441b-a59f-45c3-b7ae-7ea93d1b06d3';
  const updatedAdminUserId = '3e428f7e-d295-45a4-9fe7-c9c8e39f2b46';
  const now = new Date('2026-08-15T04:00:00.000Z');
  const record = {
    id: entryId,
    staffMemberId,
    workDate: new Date('2026-08-15T00:00:00.000Z'),
    salaryCents: 10_000,
    commissionCents: 500,
    personalCommissionCents: 0,
    locationId,
    createdByUserId: adminUserId,
    updatedByUserId: adminUserId,
    createdAt: now,
    updatedAt: now,
    staffMember: { displayName: 'Jane Santos' },
  };
  const adjustmentRecord = {
    id: adjustmentId,
    staffMemberId,
    kind: 'ALLOWANCE' as const,
    effectiveDate: new Date('2026-08-15T00:00:00.000Z'),
    amountCents: 200,
    description: 'MiXeD  café allowance',
    locationId,
    createdByUserId: adminUserId,
    updatedByUserId: adminUserId,
    createdAt: now,
    updatedAt: now,
    staffMember: { displayName: 'Jane Santos' },
  };
  const createInput = {
    staffMemberId,
    workDate: '2026-08-15',
    salaryCents: 10_000,
    commissionCents: 500,
  };

  function setup(options: {
    staffMember?: {
      displayName: string;
      isActive: boolean;
      locationId: string | null;
    } | null;
    createError?: Error;
    updateError?: Error;
    deleteError?: Error;
    findManyResult?: typeof record[];
    adjustmentFindManyResult?: Array<
      Omit<typeof adjustmentRecord, 'kind'> & {
        kind: 'ADVANCE' | 'ALLOWANCE' | 'BONUS';
      }
    >;
    dailyGross?: { hasBusinessDay: boolean; grossSalesCents: number };
    rates?: Array<{ id: string; staffMemberId: string; effectiveFrom: Date; ratePerBandCents: number; createdAt: Date }>;
  } = {}) {
    const prisma = {
      staffMember: {
        findUnique: jest.fn().mockResolvedValue(
          options.staffMember === undefined
              ? {
                id: staffMemberId,
                displayName: 'Jane Santos',
                isActive: true,
                locationId,
              }
            : options.staffMember,
        ),
      },
      staffCompensationEntry: {
        findMany: jest
          .fn()
          .mockResolvedValue(options.findManyResult ?? [record]),
        create: options.createError
          ? jest.fn().mockRejectedValue(options.createError)
          : jest.fn().mockResolvedValue(record),
        update: options.updateError
          ? jest.fn().mockRejectedValue(options.updateError)
          : jest.fn().mockResolvedValue({
              ...record,
              salaryCents: 20_000,
              commissionCents: 1_000,
              updatedByUserId: updatedAdminUserId,
            }),
        delete: options.deleteError
          ? jest.fn().mockRejectedValue(options.deleteError)
          : jest.fn().mockResolvedValue(record),
      },
      staffCompensationAdjustment: {
        findMany: jest
          .fn()
          .mockResolvedValue(options.adjustmentFindManyResult ?? []),
        create: jest.fn().mockResolvedValue(adjustmentRecord),
      },
      staffCommissionRate: {
        findFirst: jest.fn().mockResolvedValue(options.rates?.at(-1) ?? null),
        findMany: jest.fn().mockResolvedValue(options.rates ?? []),
        upsert: jest.fn().mockImplementation(({ create }: { create: object }) => Promise.resolve({ id: 'rate-id', createdAt: now, ...create })),
        delete: jest.fn().mockResolvedValue({}),
      },
      $transaction: jest.fn(),
    };
    prisma.$transaction.mockImplementation(
      async (operation: (transaction: typeof prisma) => Promise<unknown>) =>
        operation(prisma),
    );
    const reportingService = {
      getDailyGrossSales: jest.fn().mockResolvedValue(
        options.dailyGross ?? {
          hasBusinessDay: true,
          grossSalesCents: cents(275_000),
        },
      ),
    };
    return {
      prisma,
      reportingService,
      service: new CompensationService(
        prisma as unknown as PrismaService,
        reportingService as unknown as ReportingService,
      ),
    };
  }

  function prismaError(code: string): Error {
    return new Prisma.PrismaClientKnownRequestError('Database error', {
      code,
      clientVersion: '6.19.0',
    });
  }

  function setupAdjustments(options: {
    staffMember?: { displayName: string; locationId: string | null } | null;
    updateError?: Error;
    deleteError?: Error;
  } = {}) {
    const prisma = {
      staffMember: {
        findUnique: jest.fn().mockResolvedValue(
          options.staffMember === undefined
            ? { displayName: 'Jane Santos', locationId }
            : options.staffMember,
        ),
      },
      staffCompensationAdjustment: {
        findMany: jest.fn().mockResolvedValue([adjustmentRecord]),
        create: jest.fn().mockResolvedValue(adjustmentRecord),
        update: options.updateError
          ? jest.fn().mockRejectedValue(options.updateError)
          : jest.fn().mockResolvedValue({
              ...adjustmentRecord,
              effectiveDate: new Date('2026-08-16T00:00:00.000Z'),
              amountCents: 300,
              description: 'Spot bonus',
              updatedByUserId: updatedAdminUserId,
            }),
        delete: options.deleteError
          ? jest.fn().mockRejectedValue(options.deleteError)
          : jest.fn().mockResolvedValue(adjustmentRecord),
      },
      $transaction: jest.fn(),
    };
    prisma.$transaction.mockImplementation(
      (save: (transaction: typeof prisma) => Promise<unknown>) => save(prisma),
    );

    return {
      adjustmentRecord,
      prisma,
      service: new CompensationService(
        prisma as unknown as PrismaService,
        undefined as never,
      ),
    };
  }

  it.each([
    [true, 275_000, 10_000],
    [true, 0, 0],
    [false, 0, 0],
  ])(
    'returns gross and a server-computed suggestion (business day: %s, gross: %i)',
    async (hasBusinessDay, grossSalesCents, suggestedCommissionCents) => {
      const { reportingService, service } = setup({
        dailyGross: { hasBusinessDay, grossSalesCents },
      });

      await expect(
        service.getDailyGrossSuggestion('2026-08-15'),
      ).resolves.toEqual({
        workDate: '2026-08-15',
        hasBusinessDay,
        grossSalesCents,
        suggestedCommissionCents,
        personalCommissionRateCents: null,
        suggestedPersonalCommissionCents: 0,
      });
      expect(reportingService.getDailyGrossSales).toHaveBeenCalledWith(
        '2026-08-15',
      );
    },
  );

  it.each([
    ['2026-08-09', null, 0],
    ['2026-08-10', 2_000, 4_000],
    ['2026-08-20', 2_500, 5_000],
  ])('uses the personal rate in force on %s', async (workDate, expectedRate, expectedSuggestion) => {
    const rates = expectedRate === null ? [] : [{ id: 'rate-id', staffMemberId, effectiveFrom: new Date(`${workDate}T00:00:00Z`), ratePerBandCents: expectedRate, createdAt: now }];
    const { service } = setup({ rates, dailyGross: { hasBusinessDay: true, grossSalesCents: 275_000 } });
    await expect(service.getDailyGrossSuggestion(workDate, staffMemberId)).resolves.toMatchObject({ personalCommissionRateCents: expectedRate, suggestedPersonalCommissionCents: expectedSuggestion });
  });

  it('upserts a rate on the same staff/date key', async () => {
    const { prisma, service } = setup();
    await service.upsertCommissionRate(staffMemberId, { effectiveFrom: '2026-08-15', ratePerBandCents: cents(2_000) }, adminUserId);
    expect(prisma.staffCommissionRate.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { staffMemberId_effectiveFrom: { staffMemberId, effectiveFrom: new Date('2026-08-15T00:00:00Z') } } }));
  });

  it('removes only the rate row and never rewrites saved entries', async () => {
    const { prisma, service } = setup();
    await service.removeCommissionRate('rate-id');
    expect(prisma.staffCommissionRate.delete).toHaveBeenCalledWith({ where: { id: 'rate-id' } });
    expect(prisma.staffCompensationEntry.update).not.toHaveBeenCalled();
  });

  it('includes personal amounts and every in-force rate segment in a payslip', async () => {
    const rates = [
      { id: 'old', staffMemberId, effectiveFrom: new Date('2026-07-01T00:00:00Z'), ratePerBandCents: 2_000, createdAt: now },
      { id: 'first', staffMemberId, effectiveFrom: new Date('2026-08-01T00:00:00Z'), ratePerBandCents: 2_500, createdAt: now },
      { id: 'change', staffMemberId, effectiveFrom: new Date('2026-08-10T00:00:00Z'), ratePerBandCents: 3_000, createdAt: now },
    ];
    const { service } = setup({
      rates,
      findManyResult: [{ ...record, personalCommissionCents: 4_000 }],
    });
    const result = await service.getPayslip({ staffMemberId, from: '2026-08-05', to: '2026-08-15' });
    expect(result).toMatchObject({
      personalCommissionTotalCents: 4_000,
      grandTotalCents: 14_500,
      entries: [{ personalCommissionCents: 4_000, dailyTotalCents: 14_500 }],
      personalCommissionRates: [
        { effectiveFrom: '2026-08-01', ratePerBandCents: 2_500 },
        { effectiveFrom: '2026-08-10', ratePerBandCents: 3_000 },
      ],
    });
  });

  it('generates a payslip with inclusive bounds and integer totals', async () => {
    const boundaryRecords = [
      {
        ...record,
        id: 'a2cffea6-a6a7-481a-b809-fcad1d4b89d8',
        workDate: new Date('2026-08-01T00:00:00.000Z'),
        salaryCents: 8_000,
        commissionCents: 250,
      },
      {
        ...record,
        workDate: new Date('2026-08-15T00:00:00.000Z'),
        salaryCents: 10_000,
        commissionCents: 500,
      },
    ];
    const { prisma, service } = setup({ findManyResult: boundaryRecords });

    await expect(
      service.getPayslip({
        staffMemberId,
        from: '2026-08-01',
        to: '2026-08-15',
      }),
    ).resolves.toEqual({
      staffMember: { id: staffMemberId, displayName: 'Jane Santos' },
      from: '2026-08-01',
      to: '2026-08-15',
      entries: [
        expect.objectContaining({
          workDate: '2026-08-01',
          salaryCents: 8_000,
          commissionCents: 250,
          dailyTotalCents: 8_250,
        }),
        expect.objectContaining({
          workDate: '2026-08-15',
          salaryCents: 10_000,
          commissionCents: 500,
          dailyTotalCents: 10_500,
        }),
      ],
      adjustments: [],
      adjustmentGroups: [],
      salaryTotalCents: 18_000,
      commissionTotalCents: 750,
      personalCommissionTotalCents: 0,
      personalCommissionRates: [],
      grandTotalCents: 18_750,
      allowanceTotalCents: 0,
      bonusTotalCents: 0,
      advanceTotalCents: 0,
      earningsTotalCents: 18_750,
      netPayableCents: 18_750,
    });
    expect(prisma.staffCompensationEntry.findMany).toHaveBeenCalledWith({
      where: {
        staffMemberId,
        workDate: {
          gte: new Date('2026-08-01T00:00:00.000Z'),
          lte: new Date('2026-08-15T00:00:00.000Z'),
        },
      },
      orderBy: { workDate: 'asc' },
    });
    expect(prisma.staffCompensationAdjustment.findMany).toHaveBeenCalledWith({
      where: {
        staffMemberId,
        effectiveDate: {
          gte: new Date('2026-08-01T00:00:00.000Z'),
          lte: new Date('2026-08-15T00:00:00.000Z'),
        },
      },
      include: expect.any(Object),
      orderBy: [{ effectiveDate: 'asc' }, { createdAt: 'asc' }],
    });
  });

  it('itemizes adjustments and computes each total without changing the legacy grand total', async () => {
    const adjustments = [
      {
        ...adjustmentRecord,
        id: '65ee78ef-7936-4c12-9d95-1d522ee981f7',
        kind: 'ALLOWANCE' as const,
        effectiveDate: new Date('2026-08-01T00:00:00.000Z'),
        amountCents: 1_000,
        description: 'Transportation allowance',
      },
      {
        ...adjustmentRecord,
        id: 'cc71c6c7-b1b7-4bdf-a813-a959703d939f',
        kind: 'BONUS' as const,
        amountCents: 2_000,
        description: 'Performance bonus',
      },
      {
        ...adjustmentRecord,
        id: 'bd6039f8-ee6f-4371-816e-e3aef0480572',
        kind: 'ADVANCE' as const,
        amountCents: 14_000,
        description: 'Salary advance',
      },
    ];
    const { service } = setup({
      findManyResult: [{ ...record, salaryCents: 10_000, commissionCents: 500 }],
      adjustmentFindManyResult: adjustments,
    });

    const result = await service.getPayslip({
      staffMemberId,
      from: '2026-08-01',
      to: '2026-08-15',
    });

    expect(result.adjustments).toEqual([
      expect.objectContaining({
        kind: CompensationAdjustmentKind.ALLOWANCE,
        effectiveDate: '2026-08-01',
        amountCents: 1_000,
        description: 'Transportation allowance',
      }),
      expect.objectContaining({
        kind: CompensationAdjustmentKind.BONUS,
        amountCents: 2_000,
        description: 'Performance bonus',
      }),
      expect.objectContaining({
        kind: CompensationAdjustmentKind.ADVANCE,
        amountCents: 14_000,
        description: 'Salary advance',
      }),
    ]);
    expect(result.adjustmentGroups).toEqual([
      {
        kind: CompensationAdjustmentKind.ALLOWANCE,
        description: 'Transportation allowance',
        totalCents: 1_000,
        effectiveDates: ['2026-08-01'],
        itemCount: 1,
        adjustmentIds: ['65ee78ef-7936-4c12-9d95-1d522ee981f7'],
      },
      {
        kind: CompensationAdjustmentKind.BONUS,
        description: 'Performance bonus',
        totalCents: 2_000,
        effectiveDates: ['2026-08-15'],
        itemCount: 1,
        adjustmentIds: ['cc71c6c7-b1b7-4bdf-a813-a959703d939f'],
      },
      {
        kind: CompensationAdjustmentKind.ADVANCE,
        description: 'Salary advance',
        totalCents: 14_000,
        effectiveDates: ['2026-08-15'],
        itemCount: 1,
        adjustmentIds: ['bd6039f8-ee6f-4371-816e-e3aef0480572'],
      },
    ]);
    expect(result).toMatchObject({
      salaryTotalCents: 10_000,
      commissionTotalCents: 500,
      grandTotalCents: 10_500,
      allowanceTotalCents: 1_000,
      bonusTotalCents: 2_000,
      advanceTotalCents: 14_000,
      earningsTotalCents: 13_500,
      netPayableCents: -500,
    });
  });

  it('groups adjustments by kind and case-folded trimmed description in query order', async () => {
    const loadAllowanceIds = [
      '11111111-1111-4111-8111-111111111111',
      '22222222-2222-4222-8222-222222222222',
      '33333333-3333-4333-8333-333333333333',
    ] as const;
    const adjustments = [
      {
        ...adjustmentRecord,
        id: loadAllowanceIds[0],
        effectiveDate: new Date('2026-08-01T00:00:00.000Z'),
        amountCents: 100,
        description: 'Load allowance',
      },
      {
        ...adjustmentRecord,
        id: '44444444-4444-4444-8444-444444444444',
        kind: 'BONUS' as const,
        effectiveDate: new Date('2026-08-01T00:00:00.000Z'),
        amountCents: 700,
        description: 'load allowance',
      },
      {
        ...adjustmentRecord,
        id: '55555555-5555-4555-8555-555555555555',
        effectiveDate: new Date('2026-08-01T00:00:00.000Z'),
        amountCents: 50,
        description: 'Load  allowance',
      },
      {
        ...adjustmentRecord,
        id: loadAllowanceIds[1],
        effectiveDate: new Date('2026-08-02T00:00:00.000Z'),
        amountCents: 200,
        description: 'load allowance ',
      },
      {
        ...adjustmentRecord,
        id: loadAllowanceIds[2],
        effectiveDate: new Date('2026-08-02T00:00:00.000Z'),
        amountCents: 300,
        description: 'LOAD ALLOWANCE',
      },
      {
        ...adjustmentRecord,
        id: '66666666-6666-4666-8666-666666666666',
        kind: 'ADVANCE' as const,
        effectiveDate: new Date('2026-08-03T00:00:00.000Z'),
        amountCents: 400,
        description: 'Load allowance',
      },
      {
        ...adjustmentRecord,
        id: '77777777-7777-4777-8777-777777777777',
        kind: 'BONUS' as const,
        effectiveDate: new Date('2026-08-04T00:00:00.000Z'),
        amountCents: 500,
        description: 'Spot bonus',
      },
    ];
    const { service } = setup({
      findManyResult: [
        { ...record, salaryCents: 10_000, commissionCents: 500 },
      ],
      adjustmentFindManyResult: adjustments,
    });

    const result = await service.getPayslip({
      staffMemberId,
      from: '2026-08-01',
      to: '2026-08-15',
    });

    expect(result.adjustmentGroups).toEqual([
      {
        kind: CompensationAdjustmentKind.ALLOWANCE,
        description: 'Load allowance',
        totalCents: 600,
        effectiveDates: ['2026-08-01', '2026-08-02', '2026-08-02'],
        itemCount: 3,
        adjustmentIds: loadAllowanceIds,
      },
      {
        kind: CompensationAdjustmentKind.BONUS,
        description: 'load allowance',
        totalCents: 700,
        effectiveDates: ['2026-08-01'],
        itemCount: 1,
        adjustmentIds: ['44444444-4444-4444-8444-444444444444'],
      },
      {
        kind: CompensationAdjustmentKind.ALLOWANCE,
        description: 'Load  allowance',
        totalCents: 50,
        effectiveDates: ['2026-08-01'],
        itemCount: 1,
        adjustmentIds: ['55555555-5555-4555-8555-555555555555'],
      },
      {
        kind: CompensationAdjustmentKind.ADVANCE,
        description: 'Load allowance',
        totalCents: 400,
        effectiveDates: ['2026-08-03'],
        itemCount: 1,
        adjustmentIds: ['66666666-6666-4666-8666-666666666666'],
      },
      {
        kind: CompensationAdjustmentKind.BONUS,
        description: 'Spot bonus',
        totalCents: 500,
        effectiveDates: ['2026-08-04'],
        itemCount: 1,
        adjustmentIds: ['77777777-7777-4777-8777-777777777777'],
      },
    ]);
    for (const group of result.adjustmentGroups) {
      expect(group.itemCount).toBe(group.effectiveDates.length);
      expect(group.itemCount).toBe(group.adjustmentIds.length);
    }
    const groupedTotalFor = (kind: CompensationAdjustmentKind) =>
      result.adjustmentGroups
        .filter((group) => group.kind === kind)
        .reduce((total, group) => total + group.totalCents, 0);
    expect(groupedTotalFor(CompensationAdjustmentKind.ALLOWANCE)).toBe(
      result.allowanceTotalCents,
    );
    expect(groupedTotalFor(CompensationAdjustmentKind.BONUS)).toBe(
      result.bonusTotalCents,
    );
    expect(groupedTotalFor(CompensationAdjustmentKind.ADVANCE)).toBe(
      result.advanceTotalCents,
    );
    expect(result).toMatchObject({
      earningsTotalCents: 12_350,
      netPayableCents: 11_950,
    });
  });

  it('changes payslip arithmetic when a seeded amount changes', async () => {
    const { service } = setup({
      findManyResult: [{ ...record, salaryCents: 10_001 }],
    });

    const result = await service.getPayslip({
      staffMemberId,
      from: '2026-08-15',
      to: '2026-08-15',
    });

    expect(result.salaryTotalCents).toBe(10_001);
    expect(result.grandTotalCents).toBe(10_501);
  });

  it('returns an empty payslip with zero totals for a valid range', async () => {
    const { service } = setup({ findManyResult: [] });

    await expect(
      service.getPayslip({
        staffMemberId,
        from: '2026-07-01',
        to: '2026-07-31',
      }),
    ).resolves.toEqual({
      staffMember: { id: staffMemberId, displayName: 'Jane Santos' },
      from: '2026-07-01',
      to: '2026-07-31',
      entries: [],
      adjustments: [],
      adjustmentGroups: [],
      salaryTotalCents: 0,
      commissionTotalCents: 0,
      grandTotalCents: 0,
      allowanceTotalCents: 0,
      bonusTotalCents: 0,
      advanceTotalCents: 0,
      earningsTotalCents: 0,
      netPayableCents: 0,
      personalCommissionTotalCents: 0,
      personalCommissionRates: [],
    });
  });

  it('returns a field-level 400 without querying for a reversed range', async () => {
    const { prisma, service } = setup();

    await expect(
      service.getPayslip({
        staffMemberId,
        from: '2026-08-15',
        to: '2026-08-14',
      }),
    ).rejects.toMatchObject({
      status: 400,
      response: {
        message: 'to must be on or after from',
        field: 'to',
        reason: 'INVALID_DATE_RANGE',
      },
    });
    expect(prisma.staffMember.findUnique).not.toHaveBeenCalled();
    expect(prisma.staffCompensationEntry.findMany).not.toHaveBeenCalled();
    expect(prisma.staffCompensationAdjustment.findMany).not.toHaveBeenCalled();
  });

  it('returns 404 for an unknown payslip staff member', async () => {
    const { prisma, service } = setup({ staffMember: null });

    await expect(
      service.getPayslip({
        staffMemberId,
        from: '2026-08-01',
        to: '2026-08-15',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.staffCompensationEntry.findMany).not.toHaveBeenCalled();
    expect(prisma.staffCompensationAdjustment.findMany).not.toHaveBeenCalled();
  });

  it('lists optional filters in deterministic order and derives the total', async () => {
    const { prisma, service } = setup();

    await expect(
      service.list({
        staffMemberId,
        from: '2026-08-01',
        to: '2026-08-15',
      }),
    ).resolves.toEqual([
      expect.objectContaining({
        staffMemberDisplayName: 'Jane Santos',
        workDate: '2026-08-15',
        salaryCents: 10_000,
        commissionCents: 500,
        dailyTotalCents: 10_500,
      }),
    ]);
    expect(prisma.staffCompensationEntry.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          staffMemberId,
          workDate: {
            gte: new Date('2026-08-01T00:00:00.000Z'),
            lte: new Date('2026-08-15T00:00:00.000Z'),
          },
        },
        orderBy: [
          { workDate: 'desc' },
          { staffMember: { displayName: 'asc' } },
        ],
      }),
    );
  });

  it('creates from integer amounts, snapshots location, and sets both audit users', async () => {
    const { prisma, service } = setup();

    await expect(
      service.create(createInput as never, adminUserId),
    ).resolves.toEqual(
      expect.objectContaining({
        dailyTotalCents: 10_500,
        locationId,
      }),
    );
    expect(prisma.staffCompensationEntry.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          staffMemberId,
          workDate: new Date('2026-08-15T00:00:00.000Z'),
          salaryCents: 10_000,
          commissionCents: 500,
          personalCommissionCents: 0,
          locationId,
          createdByUserId: adminUserId,
          updatedByUserId: adminUserId,
        },
      }),
    );
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.staffCompensationAdjustment.create).not.toHaveBeenCalled();
  });

  it('stores an explicitly overridden personal commission on create', async () => {
    const { prisma, service } = setup();
    await service.create({ ...createInput, personalCommissionCents: 750 } as never, adminUserId);
    expect(prisma.staffCompensationEntry.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ personalCommissionCents: 750 }) }),
    );
  });

  it('creates the entry and load allowance in one transaction', async () => {
    const { prisma, service } = setup();

    await service.create(
      {
        ...createInput,
        loadAllowance: { amountCents: 250 },
      } as never,
      adminUserId,
    );

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.staffCompensationAdjustment.create).toHaveBeenCalledWith({
      data: {
        staffMemberId,
        kind: CompensationAdjustmentKind.ALLOWANCE,
        effectiveDate: new Date('2026-08-15T00:00:00.000Z'),
        amountCents: 250,
        description: ALLOWANCE_DESCRIPTION_PRESETS[0],
        locationId,
        createdByUserId: adminUserId,
        updatedByUserId: adminUserId,
      },
    });
  });

  it('refuses an unknown staff member', async () => {
    const { prisma, service } = setup({ staffMember: null });

    await expect(
      service.create(createInput as never, adminUserId),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.staffCompensationEntry.create).not.toHaveBeenCalled();
  });

  it('accepts a future calendar work date without applying trading-day rules', async () => {
    const { prisma, service } = setup();

    await expect(
      service.create(
        { ...createInput, workDate: '2026-08-17' } as never,
        adminUserId,
      ),
    ).resolves.toEqual(expect.objectContaining({ dailyTotalCents: 10_500 }));
    expect(prisma.staffCompensationEntry.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          workDate: new Date('2026-08-17T00:00:00.000Z'),
        }),
      }),
    );
  });

  it('maps P2002 to a named 409 without attempting to modify the existing row', async () => {
    const { prisma, service } = setup({ createError: prismaError('P2002') });

    await expect(
      service.create(createInput as never, adminUserId),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({
        message: expect.stringContaining('Jane Santos'),
        reason: 'DUPLICATE_COMPENSATION_ENTRY',
      }),
    });
    expect(prisma.staffCompensationEntry.update).not.toHaveBeenCalled();
    expect(prisma.staffCompensationEntry.delete).not.toHaveBeenCalled();
  });

  it('updates only amounts and the authenticated updater, then derives the new total', async () => {
    const { prisma, service } = setup();

    await expect(
      service.update(
        entryId,
        { salaryCents: 20_000, commissionCents: 1_000 } as never,
        updatedAdminUserId,
      ),
    ).resolves.toEqual(expect.objectContaining({ dailyTotalCents: 21_000 }));
    expect(prisma.staffCompensationEntry.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: entryId },
        data: {
          salaryCents: 20_000,
          commissionCents: 1_000,
          updatedByUserId: updatedAdminUserId,
        },
      }),
    );
  });

  it('leaves personal commission unchanged when omitted and writes it when supplied', async () => {
    const { prisma, service } = setup();
    await service.update(entryId, { salaryCents: 20_000, commissionCents: 1_000 } as never, updatedAdminUserId);
    expect(prisma.staffCompensationEntry.update).toHaveBeenNthCalledWith(1, expect.objectContaining({ data: expect.not.objectContaining({ personalCommissionCents: expect.anything() }) }));
    await service.update(entryId, { salaryCents: 20_000, commissionCents: 1_000, personalCommissionCents: 600 } as never, updatedAdminUserId);
    expect(prisma.staffCompensationEntry.update).toHaveBeenNthCalledWith(2, expect.objectContaining({ data: expect.objectContaining({ personalCommissionCents: 600 }) }));
  });

  it.each(['update', 'delete'] as const)(
    'maps an unknown entry on %s to 404',
    async (operation) => {
      const { service } = setup({
        ...(operation === 'update'
          ? { updateError: prismaError('P2025') }
          : { deleteError: prismaError('P2025') }),
      });

      const result =
        operation === 'update'
          ? service.update(
              entryId,
              { salaryCents: 1, commissionCents: 2 } as never,
              adminUserId,
            )
          : service.remove(entryId);

      await expect(result).rejects.toBeInstanceOf(NotFoundException);
    },
  );

  it('hard-deletes an existing entry', async () => {
    const { prisma, service } = setup();

    await expect(service.remove(entryId)).resolves.toBeUndefined();
    expect(prisma.staffCompensationEntry.delete).toHaveBeenCalledWith({
      where: { id: entryId },
    });
  });

  it('does not hide entries belonging to deactivated staff on list or update', async () => {
    const { prisma, service } = setup({
      staffMember: {
        displayName: 'Jane Santos',
        isActive: false,
        locationId,
      },
    });

    await service.list({ staffMemberId });
    await service.update(
      entryId,
      { salaryCents: 20_000, commissionCents: 1_000 } as never,
      updatedAdminUserId,
    );

    expect(prisma.staffMember.findUnique).not.toHaveBeenCalled();
    expect(prisma.staffCompensationEntry.update).toHaveBeenCalled();
  });

  it('allows creating an entry for a deactivated staff member', async () => {
    const { prisma, service } = setup({
      staffMember: {
        displayName: 'Jane Santos',
        isActive: false,
        locationId,
      },
    });

    await expect(
      service.create(createInput as never, adminUserId),
    ).resolves.toEqual(expect.objectContaining({ dailyTotalCents: 10_500 }));
    expect(prisma.staffCompensationEntry.create).toHaveBeenCalled();
  });

  it('does not disguise unrelated database errors as conflicts', async () => {
    const error = prismaError('P2003');
    const { service } = setup({ createError: error });

    await expect(service.create(createInput as never, adminUserId)).rejects.toBe(
      error,
    );
  });

  it('lists adjustments with inclusive filters in deterministic order', async () => {
    const { prisma, service } = setupAdjustments();

    await expect(
      service.listAdjustments({
        staffMemberId,
        from: '2026-08-01',
        to: '2026-08-15',
      }),
    ).resolves.toEqual([
      expect.objectContaining({
        kind: CompensationAdjustmentKind.ALLOWANCE,
        effectiveDate: '2026-08-15',
        amountCents: 200,
        description: 'MiXeD  café allowance',
      }),
    ]);
    expect(prisma.staffCompensationAdjustment.findMany).toHaveBeenCalledWith({
      where: {
        staffMemberId,
        effectiveDate: {
          gte: new Date('2026-08-01T00:00:00.000Z'),
          lte: new Date('2026-08-15T00:00:00.000Z'),
        },
      },
      include: expect.any(Object),
      orderBy: [{ effectiveDate: 'desc' }, { createdAt: 'asc' }],
    });
  });

  it('refuses a reversed adjustment range before querying records', async () => {
    const { prisma, service } = setupAdjustments();

    await expect(
      service.listAdjustments({ from: '2026-08-16', to: '2026-08-15' }),
    ).rejects.toMatchObject({ status: 400 });
    expect(prisma.staffCompensationAdjustment.findMany).not.toHaveBeenCalled();
  });

  it('returns 404 when an adjustment list filters by an unknown staff member', async () => {
    const { prisma, service } = setupAdjustments({ staffMember: null });

    await expect(
      service.listAdjustments({ staffMemberId }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.staffCompensationAdjustment.findMany).not.toHaveBeenCalled();
  });

  it.each(Object.values(CompensationAdjustmentKind))(
    'creates a %s adjustment with a location snapshot and both audit users',
    async (kind) => {
      const { prisma, service } = setupAdjustments();

      await expect(
        service.createAdjustment(
          {
            staffMemberId,
            kind,
            effectiveDate: '2026-08-15',
            amountCents: 200,
            description: '  MiXeD  café allowance  ',
          } as never,
          adminUserId,
        ),
      ).resolves.toEqual(
        expect.objectContaining({
          locationId,
          description: 'MiXeD  café allowance',
        }),
      );
      expect(prisma.staffCompensationAdjustment.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            staffMemberId,
            kind,
            effectiveDate: new Date('2026-08-15T00:00:00.000Z'),
            amountCents: 200,
            description: 'MiXeD  café allowance',
            locationId,
            createdByUserId: adminUserId,
            updatedByUserId: adminUserId,
          },
        }),
      );
    },
  );

  it('does not suppress identical adjustment creates', async () => {
    const { prisma, service } = setupAdjustments();
    const input = {
      staffMemberId,
      kind: CompensationAdjustmentKind.ALLOWANCE,
      effectiveDate: '2026-08-15',
      amountCents: 200,
      description: 'Transportation allowance',
    } as never;

    await service.createAdjustment(input, adminUserId);
    await service.createAdjustment(input, adminUserId);

    expect(prisma.staffCompensationAdjustment.create).toHaveBeenCalledTimes(2);
  });

  it('updates date, amount, verbatim description, and the authenticated updater', async () => {
    const { prisma, service } = setupAdjustments();

    await expect(
      service.updateAdjustment(
        adjustmentId,
        {
          effectiveDate: '2026-08-16',
          amountCents: 300,
          description: '  Spot bonus  ',
        } as never,
        updatedAdminUserId,
      ),
    ).resolves.toEqual(
      expect.objectContaining({
        effectiveDate: '2026-08-16',
        amountCents: 300,
        description: 'Spot bonus',
      }),
    );
    expect(prisma.staffCompensationAdjustment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: adjustmentId },
        data: {
          effectiveDate: new Date('2026-08-16T00:00:00.000Z'),
          amountCents: 300,
          description: 'Spot bonus',
          updatedByUserId: updatedAdminUserId,
        },
      }),
    );
  });

  it.each(['update', 'delete'] as const)(
    'maps an unknown adjustment on %s to 404',
    async (operation) => {
      const { service } = setupAdjustments({
        ...(operation === 'update'
          ? { updateError: prismaError('P2025') }
          : { deleteError: prismaError('P2025') }),
      });
      const result =
        operation === 'update'
          ? service.updateAdjustment(
              adjustmentId,
              {
                effectiveDate: '2026-08-16',
                amountCents: 300,
                description: 'Spot bonus',
              } as never,
              updatedAdminUserId,
            )
          : service.removeAdjustment(adjustmentId);

      await expect(result).rejects.toBeInstanceOf(NotFoundException);
    },
  );

  it('hard-deletes an adjustment', async () => {
    const { prisma, service } = setupAdjustments();

    await expect(
      service.removeAdjustment(adjustmentId),
    ).resolves.toBeUndefined();
    expect(prisma.staffCompensationAdjustment.delete).toHaveBeenCalledWith({
      where: { id: adjustmentId },
    });
  });
});
