import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  addMoney,
  BUSINESS_DATE_OUT_OF_RANGE,
  calculateCashReconciliation,
  cents,
  CloseRefusal,
  DayType as SharedDayType,
  CashMovementKind as SharedCashMovementKind,
  CashMovementPurpose,
  TradingDayStatus as SharedTradingDayStatus,
} from '@coffee-shop/shared';
import type {
  BusinessDayList,
  CashMovement as CashMovementResponse,
  CashMovementList,
  CashReconciliation,
  CurrentOpenBusinessDay,
  CurrentOpenBusinessDayWithReopening,
  DayClosing as DayClosingResponse,
  LatestDayClosing,
  TradingDayClosingSummaryWithReopening,
} from '@coffee-shop/shared';
import {
  CashMovementKind,
  DayType,
  Prisma,
  SaleKind,
  StockCountPhase,
  TradingDayStatus,
} from '@prisma/client';
import { withoutUncountedExpected } from '../inventory/closing-packaging';
import {
  countAgainNow,
  reopeningCountedAfter,
} from '../inventory/count-again';
import { PackagingReconciliationService } from '../inventory/packaging-reconciliation.service';
import { resolveExpenseDetails } from '../expenses/expense-details';
import { saveOnce } from '../inventory/stock-save-replay';
import { unpaidOrderWhere } from '../orders/unpaid-orders';
import { PrismaService } from '../prisma/prisma.service';
import {
  dayClosingInclude,
  toDateOnly,
  toStaffDayClosing,
} from './day-closing.mapper';
import {
  assertPurposeFitsKind,
  isSwap,
  purposeOfCorrection,
} from './cash-movement-purpose';
import {
  AmendCashMovementDto,
  CloseBusinessDayDto,
  CreateCashMovementDto,
  OpenBusinessDayDto,
} from './trading-day.dto';
import {
  MISSED_DAY_LIMIT,
  readableDate,
  shiftIsoDate,
  shopDate,
} from './shop-date';

export interface OpenTradingDay {
  id: string;
  locationId: string | null;
  businessDate: Date;
  status?: TradingDayStatus;
  dayType: DayType;
  openingFloatCents: number;
  openedAt: Date;
  openedByStaffMember: {
    displayName: string;
  };
}

type TradingDayClient = PrismaService | Prisma.TransactionClient;

const openTradingDaySelect = {
  id: true,
  locationId: true,
  businessDate: true,
  status: true,
  dayType: true,
  openingFloatCents: true,
  openedAt: true,
  openedByStaffMember: {
    select: {
      displayName: true,
    },
  },
} satisfies Prisma.TradingDaySelect;

const latestDayClosingInclude = {
  ...dayClosingInclude,
  tradingDay: {
    select: { businessDate: true },
  },
} satisfies Prisma.DayClosingInclude;

const cashMovementInclude = {
  amendedBy: {
    select: { id: true },
  },
} satisfies Prisma.CashMovementInclude;

type CashMovementRecord = Prisma.CashMovementGetPayload<{
  include: typeof cashMovementInclude;
}>;

@Injectable()
export class TradingDayService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly packagingReconciliation: PackagingReconciliationService,
  ) {}

  findCurrentOpenDay(): Promise<OpenTradingDay | null> {
    return this.prisma.tradingDay.findFirst({
      where: { status: TradingDayStatus.OPEN },
      orderBy: { openedAt: 'desc' },
      select: openTradingDaySelect,
    });
  }

  findByBusinessDate(businessDate: string): Promise<OpenTradingDay | null> {
    return this.prisma.tradingDay.findFirst({
      where: {
        locationId: null,
        businessDate: this.parseBusinessDate(businessDate),
      },
      orderBy: [{ openedAt: 'desc' }, { id: 'asc' }],
      select: openTradingDaySelect,
    });
  }

  async getCurrentOpenDay(): Promise<CurrentOpenBusinessDayWithReopening> {
    const day = await this.findCurrentOpenDay();
    const [reopening = null] =
      day === null ? [] : await this.findReopenings(day.id, this.prisma);
    return {
      ...this.toResponse(day),
      reopening:
        reopening === null
          ? null
          : {
              id: reopening.id,
              reopenedByName: reopening.reopenedByNameSnapshot,
              reason: reopening.reason,
              reopenedAt: reopening.reopenedAt.toISOString(),
            },
    };
  }

  async getLatestClosing(): Promise<LatestDayClosing> {
    const closing = await this.prisma.dayClosing.findFirst({
      where: {
        tradingDay: { status: TradingDayStatus.CLOSED },
        reopening: { is: null },
      },
      orderBy: [
        { tradingDay: { businessDate: 'desc' } },
        { closedAt: 'desc' },
      ],
      include: latestDayClosingInclude,
    });

    return {
      closing:
        closing === null
          ? null
          : {
              ...toStaffDayClosing(closing),
              businessDate: toDateOnly(closing.tradingDay.businessDate),
            },
    };
  }

  async listBusinessDays(): Promise<BusinessDayList> {
    const days = await this.prisma.tradingDay.findMany({
      orderBy: [
        { businessDate: 'desc' },
        { openedAt: 'desc' },
        { id: 'asc' },
      ],
      select: {
        id: true,
        businessDate: true,
        status: true,
      },
    });

    return {
      items: days.map((day) => ({
        id: day.id,
        businessDate: toDateOnly(day.businessDate),
        status: day.status as SharedTradingDayStatus,
      })),
      currentOpenBusinessDayId:
        days.find((day) => day.status === TradingDayStatus.OPEN)?.id ??
        null,
    };
  }

  async open(input: OpenBusinessDayDto): Promise<CurrentOpenBusinessDay> {
    const today = shopDate(new Date());
    const requestedDate = input.businessDate ?? today;
    this.validateOpenInput({ ...input, businessDate: requestedDate });
    this.requireOpenableDate(requestedDate, today);
    const businessDate = this.parseBusinessDate(requestedDate);

    try {
      const day = await this.prisma.$transaction(async (transaction) => {
        const [openDay, usedDate, opener] = await Promise.all([
          transaction.tradingDay.findFirst({
            where: { status: TradingDayStatus.OPEN },
            select: { id: true },
          }),
          transaction.tradingDay.findFirst({
            where: {
              locationId: null,
              businessDate,
            },
            select: { status: true },
          }),
          transaction.staffMember.findFirst({
            where: {
              id: input.openedByStaffMemberId,
              isActive: true,
            },
            select: { id: true },
          }),
        ]);

        // Another till can open the day between these two reads.
        if (openDay !== null || usedDate?.status === TradingDayStatus.OPEN) {
          throw new ConflictException('A business day is already open');
        }
        if (usedDate !== null) {
          throw new ConflictException(
            `${readableDate(requestedDate)} was already closed. Ask an admin to reopen it: Reports, Details of that day, Closing record, Reopen this day.`,
          );
        }
        if (opener === null) {
          throw new BadRequestException(
            'openedByStaffMemberId must reference an active staff member',
          );
        }

        return transaction.tradingDay.create({
          data: {
            locationId: null,
            businessDate,
            status: TradingDayStatus.OPEN,
            dayType: input.dayType as DayType,
            openedAt: new Date(),
            openingFloatCents: input.openingFloatCents,
            openedByStaffMemberId: opener.id,
          },
          select: openTradingDaySelect,
        });
      });

      return this.toResponse(day);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('A business day is already open');
      }
      throw error;
    }
  }

  async getClosingSummary(): Promise<TradingDayClosingSummaryWithReopening> {
    const day = await this.findCurrentOpenDay();
    if (day === null) return this.noOpenDaySummary();

    const [cash, packaging, closingCount, reopenings] = await Promise.all([
      this.calculateCash(day, this.prisma, 'OPEN', null),
      this.packagingReconciliation.getForTradingDay(day).then(withoutUncountedExpected),
      this.prisma.stockCount.findFirst({
        where: {
          locationId: day.locationId,
          businessDate: day.businessDate,
          phase: StockCountPhase.CLOSE,
        },
        orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
        select: { cutOffAt: true },
      }),
      this.findReopenings(day.id, this.prisma),
    ]);

    return {
      isOpen: true,
      reopeningId: reopenings[0]?.id ?? null,
      businessDate: toDateOnly(day.businessDate),
      openingFloatCents: cents(day.openingFloatCents),
      cashSalesCents: cash.cashSalesCents,
      onlineSalesCents: cash.onlineSalesCents,
      grossSalesCents: cash.grossSalesCents,
      cashTipsCents: cash.tipsCents,
      cashInCents: cash.cashInCents,
      cashOutCents: cash.cashOutCents,
      cashExpensesCents: cash.cashExpensesCents,
      outstandingChangeCents: cash.outstandingChangeCents,
      expectedCashCents: cash.expectedCashCents,
      packaging,
      hasClosingStockCount: closingCount !== null,
      closingCountCutOffAt: closingCount?.cutOffAt.toISOString() ?? null,
      countAgain:
        reopenings.length === 0 ? null : await countAgainNow(this.prisma, day),
      isCountedAgain:
        reopenings.length > 0 &&
        closingCount !== null &&
        (await reopeningCountedAfter(
          this.prisma,
          day,
          closingCount.cutOffAt,
        )) !== null,
    };
  }

  async getCashMovements(): Promise<CashMovementList> {
    const day = await this.findCurrentOpenDay();
    if (day === null) {
      return {
        businessDay: this.toResponse(null),
        movements: [],
      };
    }

    const movements = await this.prisma.cashMovement.findMany({
      where: { tradingDayId: day.id },
      orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
      include: cashMovementInclude,
    });

    return {
      businessDay: this.toResponse(day),
      movements: movements.map((movement) =>
        this.toCashMovement(movement),
      ),
    };
  }

  async recordCashMovement(
    input: CreateCashMovementDto,
  ): Promise<CashMovementResponse> {
    this.validateCashMovementInput(input);
    return this.toCashMovement(
      await saveOnce(
        input.clientGeneratedId,
        (id) => this.findCashMovement(id),
        (stored) => this.isSameCashMovement(stored, input, null),
        () => this.saveCashMovement(input),
      ),
    );
  }

  async amendCashMovement(
    targetId: string,
    input: AmendCashMovementDto,
  ): Promise<CashMovementResponse> {
    this.validateCashMovementInput(input);
    return this.toCashMovement(
      await saveOnce(
        input.clientGeneratedId,
        (id) => this.findCashMovement(id),
        (stored) => this.isSameCashMovement(stored, input, targetId),
        () => this.saveCashMovementAmendment(targetId, input),
      ),
    );
  }

  private findCashMovement(id: string): Promise<CashMovementRecord | null> {
    return this.prisma.cashMovement.findUnique({
      where: { id },
      include: cashMovementInclude,
    });
  }

  private isSameCashMovement(
    stored: CashMovementRecord,
    input: CreateCashMovementDto,
    amendsCashMovementId: string | null,
  ): boolean {
    // The database returns UUIDs in lower case; a client may send either.
    const sameId = (left: string | null, right: string | null | undefined) =>
      left === (right?.toLowerCase() ?? null);
    return (
      sameId(stored.amendsCashMovementId, amendsCashMovementId) &&
      stored.kind === (input.kind as CashMovementKind) &&
      stored.purpose ===
        (input.purpose ??
          (amendsCashMovementId === null
            ? CashMovementPurpose.ORDINARY
            : stored.purpose)) &&
      stored.amountCents === input.amountCents &&
      stored.description === (input.description?.trim() ?? '') &&
      // Typed words are never stored beside a button.
      stored.category ===
        (input.expenseCategoryId ? null : input.category?.trim() || null) &&
      sameId(stored.expenseCategoryId, input.expenseCategoryId) &&
      sameId(stored.salaryStaffMemberId, input.salaryStaffMemberId) &&
      sameId(stored.recordedByStaffMemberId, input.recordedByStaffMemberId)
    );
  }

  private async saveCashMovement(
    input: CreateCashMovementDto,
  ): Promise<CashMovementRecord> {
    const initiallyOpenDay = await this.findCurrentOpenDay();
    if (initiallyOpenDay === null) {
      throw new ConflictException('No business day is open');
    }

    return this.prisma.$transaction(
      async (transaction) => {
        await this.lockTradingDay(transaction, initiallyOpenDay.id);

        const [day, recorder] = await Promise.all([
          transaction.tradingDay.findFirst({
            where: {
              id: initiallyOpenDay.id,
              status: TradingDayStatus.OPEN,
            },
            select: { id: true, businessDate: true },
          }),
          input.recordedByStaffMemberId
            ? transaction.staffMember.findFirst({
                where: {
                  id: input.recordedByStaffMemberId,
                  isActive: true,
                },
                select: { id: true, displayName: true },
              })
            : Promise.resolve(null),
        ]);

        if (day === null) {
          throw new ConflictException('No business day is open');
        }
        const openBusinessDate = toDateOnly(day.businessDate);
        if (input.businessDate && input.businessDate !== openBusinessDate) {
          throw new ConflictException({
            code: 'OTHER_DAY_OPEN',
            message: `The open day is now ${readableDate(openBusinessDate)}. Check that it is the right day before you record this entry.`,
            openBusinessDate,
          });
        }
        if (input.recordedByStaffMemberId && recorder === null) {
          throw new BadRequestException(
            'recordedByStaffMemberId must reference an active staff member',
          );
        }

        return transaction.cashMovement.create({
          data: {
            id: input.clientGeneratedId,
            tradingDayId: day.id,
            kind: input.kind as CashMovementKind,
            purpose: input.purpose ?? CashMovementPurpose.ORDINARY,
            amountCents: input.amountCents,
            description: input.description?.trim() ?? '',
            ...(await resolveExpenseDetails(transaction, input, null)),
            recordedByStaffMemberId: recorder?.id ?? null,
            recordedByNameSnapshot: recorder?.displayName ?? null,
          },
          include: cashMovementInclude,
        });
      },
    );
  }

  private async saveCashMovementAmendment(
    targetId: string,
    input: AmendCashMovementDto,
  ): Promise<CashMovementRecord> {
    const target = await this.prisma.cashMovement.findUnique({
      where: { id: targetId },
      select: { tradingDayId: true },
    });
    if (target === null) {
      throw new NotFoundException('Cash movement was not found');
    }

    try {
      return await this.prisma.$transaction(
        async (transaction) => {
          await this.lockTradingDay(transaction, target.tradingDayId);

          const [lockedTarget, recorder] = await Promise.all([
            transaction.cashMovement.findUnique({
              where: { id: targetId },
              select: {
                tradingDayId: true,
                tradingDay: { select: { status: true } },
                amendedBy: { select: { id: true } },
                kind: true,
                purpose: true,
                expenseCategoryId: true,
                expenseCategoryNameSnapshot: true,
                salaryStaffMemberId: true,
                salaryStaffNameSnapshot: true,
              },
            }),
            input.recordedByStaffMemberId
              ? transaction.staffMember.findFirst({
                  where: {
                    id: input.recordedByStaffMemberId,
                    isActive: true,
                  },
                  select: { id: true, displayName: true },
                })
              : Promise.resolve(null),
          ]);

          if (lockedTarget === null) {
            throw new NotFoundException('Cash movement was not found');
          }
          if (lockedTarget.tradingDayId !== target.tradingDayId) {
            throw new ConflictException(
              'Cash movement cannot be amended across business days',
            );
          }
          if (lockedTarget.tradingDay.status !== TradingDayStatus.OPEN) {
            throw new ConflictException(
              'Cash movement belongs to a closed business day',
            );
          }
          if (lockedTarget.amendedBy !== null) {
            throw this.supersededConflict(lockedTarget.amendedBy.id);
          }
          if (input.recordedByStaffMemberId && recorder === null) {
            throw new BadRequestException(
              'recordedByStaffMemberId must reference an active staff member',
            );
          }

          return transaction.cashMovement.create({
            data: {
              id: input.clientGeneratedId,
              tradingDayId: lockedTarget.tradingDayId,
              amendsCashMovementId: targetId,
              kind: input.kind as CashMovementKind,
              purpose: purposeOfCorrection(input, lockedTarget),
              amountCents: input.amountCents,
              description: input.description?.trim() ?? '',
              ...(await resolveExpenseDetails(
                transaction,
                input,
                lockedTarget,
              )),
              recordedByStaffMemberId: recorder?.id ?? null,
              recordedByNameSnapshot: recorder?.displayName ?? null,
            },
            include: cashMovementInclude,
          });
        },
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const superseding = await this.prisma.cashMovement.findUnique({
          where: { amendsCashMovementId: targetId },
          select: { id: true },
        });
        if (superseding !== null) {
          throw this.supersededConflict(superseding.id);
        }
      }
      throw error;
    }
  }

  async close(input: CloseBusinessDayDto): Promise<DayClosingResponse> {
    this.validateCloseInput(input);

    const replay = await this.prisma.dayClosing.findUnique({
      where: { id: input.clientGeneratedId },
      include: dayClosingInclude,
    });
    if (replay !== null) return toStaffDayClosing(replay);

    const initiallyOpenDay = await this.findCurrentOpenDay();
    if (initiallyOpenDay === null) {
      throw new ConflictException('No business day is open');
    }
    // Another day can be open than the one on the screen, since an earlier day
    // can be reopened. Its closing must not get this day's cash count.
    const openDate = toDateOnly(initiallyOpenDay.businessDate);
    const otherDayOpen = (what: string) =>
      new ConflictException({
        code: CloseRefusal.OTHER_DAY_OPEN,
        message: `${what}. Open this page again before you close it.`,
        openBusinessDate: openDate,
      });
    const nowOpen = `The open day is now ${readableDate(openDate)}`;
    if (input.businessDate && input.businessDate !== openDate) {
      throw otherDayOpen(nowOpen);
    }

    const closing = await this.prisma.$transaction(async (transaction) => {
      const transactionReplay = await transaction.dayClosing.findUnique({
        where: { id: input.clientGeneratedId },
        include: dayClosingInclude,
      });
      if (transactionReplay !== null) return transactionReplay;

      await this.lockTradingDay(transaction, initiallyOpenDay.id);

      const [reopenings, day, closer] = await Promise.all([
        this.findReopenings(initiallyOpenDay.id, transaction),
        transaction.tradingDay.findUnique({
          where: { id: initiallyOpenDay.id },
          select: {
            ...openTradingDaySelect,
            status: true,
          },
        }),
        transaction.staffMember.findFirst({
          where: {
            id: input.closedByStaffMemberId,
            isActive: true,
          },
          select: {
            id: true,
            displayName: true,
          },
        }),
      ]);

      const closingNumber = reopenings.length + 1;
      const currentClosing = {
        tradingDayId_closingNumber: {
          tradingDayId: initiallyOpenDay.id,
          closingNumber,
        },
      };

      if (closer === null) {
        throw new BadRequestException(
          'closedByStaffMemberId must reference an active staff member',
        );
      }
      if (day === null || day.status !== TradingDayStatus.OPEN) {
        const existing = await transaction.dayClosing.findUnique({
          where: currentClosing,
          include: dayClosingInclude,
        });
        if (existing !== null) return existing;
        throw new ConflictException('No business day is open');
      }

      // A page from before these fields existed can still show another day.
      if (reopenings.length > 0 && !input.businessDate) {
        throw otherDayOpen(nowOpen);
      }
      const seenReopening = input.reopeningId?.toLowerCase() ?? null;
      if (seenReopening !== (reopenings[0]?.id ?? null)) {
        throw otherDayOpen(
          `${readableDate(openDate)} was closed and opened again`,
        );
      }

      await this.requireNoUnpaidOrders(day.id, transaction);

      const [cash, packaging] = await Promise.all([
        this.calculateCash(
          day,
          transaction,
          'CLOSED',
          input.actualCashCents,
        ),
        this.packagingReconciliation.getForTradingDay(day, transaction),
      ]);
      if (
        typeof input.expectedCashCents === 'number' &&
        input.expectedCashCents !== cash.expectedCashCents
      ) {
        throw new ConflictException({
          code: CloseRefusal.EXPECTED_CASH_CHANGED,
          message:
            'Expected cash changed after you opened this screen. Check the new figure, then close again.',
          expectedCashCents: cash.expectedCashCents,
        });
      }
      const closedAt = new Date();
      const transition = await transaction.tradingDay.updateMany({
        where: {
          id: day.id,
          status: TradingDayStatus.OPEN,
        },
        data: {
          status: TradingDayStatus.CLOSED,
          closedAt,
          closedByStaffMemberId: closer.id,
        },
      });

      if (transition.count === 0) {
        const existing = await transaction.dayClosing.findUnique({
          where: currentClosing,
          include: dayClosingInclude,
        });
        if (existing !== null) return existing;
        throw new ConflictException('Business day was already closed');
      }

      const cashCount = await transaction.cashCount.create({
        data: {
          tradingDayId: day.id,
          countedCents: input.actualCashCents,
          countedAt: closedAt,
          countedByStaffMemberId: closer.id,
        },
        select: { id: true },
      });

      return transaction.dayClosing.create({
        data: {
          id: input.clientGeneratedId,
          tradingDayId: day.id,
          closingNumber,
          cashCountId: cashCount.id,
          openingFloatCents: day.openingFloatCents,
          cashSalesCents: cash.cashSalesCents,
          onlineSalesCents: cash.onlineSalesCents,
          cashTipsCents: cash.tipsCents,
          cashInCents: cash.cashInCents,
          cashOutCents: cash.cashOutCents,
          cashExpensesCents: cash.cashExpensesCents,
          outstandingChangeCents: cash.outstandingChangeCents,
          expectedCashCents: cash.expectedCashCents,
          actualCashCents: input.actualCashCents,
          varianceCents: cash.varianceCents!,
          varianceReason: input.varianceReason ?? null,
          closedByStaffMemberId: closer.id,
          closedByNameSnapshot: closer.displayName,
          closedAt,
          lines: {
            create: packaging.map((line) => ({
              inventoryItemId: line.inventoryItemId,
              itemNameSnapshot: line.itemName,
              expectedQty: line.expectedQty,
              actualQty: line.actualQty,
              varianceQty: line.varianceQty,
            })),
          },
        },
        include: dayClosingInclude,
      });
    });

    return toStaffDayClosing(closing);
  }

  toResponse(day: OpenTradingDay | null): CurrentOpenBusinessDay {
    if (day === null) {
      return {
        isOpen: false,
        businessDate: null,
        dayType: null,
        openingFloatCents: null,
        openedByDisplayName: null,
        openedAt: null,
      };
    }

    return {
      id: day.id,
      isOpen: day.status !== TradingDayStatus.CLOSED,
      businessDate: toDateOnly(day.businessDate),
      dayType: day.dayType as SharedDayType,
      openingFloatCents: cents(day.openingFloatCents),
      openedByDisplayName: day.openedByStaffMember.displayName,
      openedAt: day.openedAt.toISOString(),
    };
  }

  /**
   * Once a day is closed, an unpaid order on it can no longer be paid or
   * removed. The caller holds the day's row lock, so no till can park an order
   * between this check and the close.
   */
  private async requireNoUnpaidOrders(
    tradingDayId: string,
    transaction: Prisma.TransactionClient,
  ): Promise<void> {
    const parkedOrders = await transaction.sale.findMany({
      where: { tradingDayId, ...unpaidOrderWhere },
      orderBy: { dayOrderNumber: 'asc' },
      select: {
        clientGeneratedId: true,
        dayOrderNumber: true,
        customerName: true,
        serviceType: true,
        totalCents: true,
        recordedAt: true,
      },
    });
    if (parkedOrders.length === 0) return;

    const names = parkedOrders.map(
      (order) => `#${order.dayOrderNumber} (${order.customerName ?? 'Walk-in'})`,
    );
    throw new ConflictException({
      code: CloseRefusal.PARKED_ORDERS,
      message: `Pay or remove these unpaid orders before you close the day: ${names.join(', ')}. Then open this page again.`,
      parkedOrders,
    });
  }

  /** Newest first. */
  private findReopenings(tradingDayId: string, client: TradingDayClient) {
    return client.dayReopening.findMany({
      where: { tradingDayId },
      orderBy: { dayClosing: { closingNumber: 'desc' } },
    });
  }

  private async calculateCash(
    day: Pick<OpenTradingDay, 'id' | 'openingFloatCents'>,
    client: TradingDayClient,
    status: 'OPEN' | 'CLOSED',
    countedCents: number | null,
  ): Promise<CashReconciliation> {
    const [payments, sales, movements, reopenings] = await Promise.all([
      client.salePayment.findMany({
        where: { sale: { tradingDayId: day.id } },
        select: { method: true, amountCents: true },
      }),
      client.sale.findMany({
        where: { tradingDayId: day.id },
        select: {
          cashTipCents: true,
          changeOwedCents: true,
          changeSettledAt: true,
          corrections: {
            where: { kind: SaleKind.VOID, tradingDayId: day.id },
            select: { id: true },
          },
        },
      }),
      client.cashMovement.findMany({
        where: {
          tradingDayId: day.id,
          amendedBy: { is: null },
        },
        select: { kind: true, amountCents: true },
      }),
      client.dayReopening.findMany({
        where: { tradingDayId: day.id },
        select: {
          reopenedAt: true,
          dayClosing: { select: { closedAt: true } },
        },
      }),
    ]);

    // While this day was closed, its owed change was paid from the drawer of
    // another day, which recorded it as cash out. This day still held it.
    const paidWhileClosed = (settledAt: Date) =>
      reopenings.some(
        ({ dayClosing, reopenedAt }) =>
          settledAt > dayClosing.closedAt && settledAt < reopenedAt,
      );

    const movementTotal = (kind: CashMovementKind) =>
      addMoney(
        ...movements
          .filter((movement) => movement.kind === kind)
          .map((movement) => cents(movement.amountCents)),
      );

    return calculateCashReconciliation({
      status,
      openingFloatCents: cents(day.openingFloatCents),
      payments: payments.map((payment) => ({
        method: payment.method,
        amountCents: cents(payment.amountCents),
      })),
      cashTipCents: sales.map((sale) => cents(sale.cashTipCents)),
      cashInCents: movementTotal(CashMovementKind.CASH_IN),
      cashOutCents: movementTotal(CashMovementKind.CASH_OUT),
      cashExpensesCents: movementTotal(CashMovementKind.EXPENSE),
      outstandingChangeCents: addMoney(
        ...sales
          .filter(
            (sale) =>
              sale.changeSettledAt === null
                ? sale.corrections.length === 0
                : paidWhileClosed(sale.changeSettledAt),
          )
          .map((sale) => cents(sale.changeOwedCents)),
      ),
      latestCountedCents:
        countedCents === null ? null : cents(countedCents),
    });
  }

  private noOpenDaySummary(): TradingDayClosingSummaryWithReopening {
    return {
      isOpen: false,
      reopeningId: null,
      businessDate: null,
      openingFloatCents: null,
      cashSalesCents: null,
      onlineSalesCents: null,
      grossSalesCents: null,
      cashTipsCents: null,
      cashInCents: null,
      cashOutCents: null,
      cashExpensesCents: null,
      outstandingChangeCents: null,
      expectedCashCents: null,
      packaging: [],
      hasClosingStockCount: false,
      closingCountCutOffAt: null,
      countAgain: null,
    };
  }

  /**
   * A day that runs past midnight stays open on its own date, so only a day
   * that was never opened needs an earlier one.
   */
  private requireOpenableDate(businessDate: string, today: string): void {
    const earliestDate = shiftIsoDate(today, -MISSED_DAY_LIMIT);
    if (businessDate >= earliestDate && businessDate <= today) return;
    throw new BadRequestException({
      code: BUSINESS_DATE_OUT_OF_RANGE,
      message: `Choose a business date from ${readableDate(earliestDate)} to today, ${readableDate(today)}.`,
      earliestDate,
      latestDate: today,
    });
  }

  private validateOpenInput(
    input: OpenBusinessDayDto & { businessDate: string },
  ): void {
    if (
      typeof input.businessDate !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(input.businessDate)
    ) {
      throw new BadRequestException(
        'businessDate must be a valid date in YYYY-MM-DD format',
      );
    }
    this.parseBusinessDate(input.businessDate);
    if (!Object.values(SharedDayType).includes(input.dayType)) {
      throw new BadRequestException('dayType must be NORMAL or PEAK');
    }
    if (
      !Number.isSafeInteger(input.openingFloatCents) ||
      input.openingFloatCents < 0
    ) {
      throw new BadRequestException(
        'openingFloatCents must be a non-negative integer',
      );
    }
    if (!input.openedByStaffMemberId) {
      throw new BadRequestException(
        'openedByStaffMemberId is required',
      );
    }
  }

  private validateCloseInput(input: CloseBusinessDayDto): void {
    if (!input.clientGeneratedId) {
      throw new BadRequestException('clientGeneratedId is required');
    }
    if (
      !Number.isSafeInteger(input.actualCashCents) ||
      input.actualCashCents < 0
    ) {
      throw new BadRequestException(
        'actualCashCents must be a non-negative integer',
      );
    }
    if (!input.closedByStaffMemberId) {
      throw new BadRequestException(
        'closedByStaffMemberId is required',
      );
    }
  }

  private validateCashMovementInput(input: CreateCashMovementDto): void {
    if (!input.clientGeneratedId) {
      throw new BadRequestException('clientGeneratedId is required');
    }
    if (!Object.values(SharedCashMovementKind).includes(input.kind)) {
      throw new BadRequestException(
        'kind must be CASH_IN, CASH_OUT or EXPENSE',
      );
    }
    if (
      !Number.isSafeInteger(input.amountCents) ||
      input.amountCents < 1 ||
      input.amountCents > 2_147_483_647
    ) {
      throw new BadRequestException(
        'amountCents must be a positive integer no greater than 2147483647',
      );
    }
    assertPurposeFitsKind(input);
    const isExpense = input.kind === SharedCashMovementKind.EXPENSE;
    if (
      !input.description?.trim() &&
      !isSwap(input.purpose) &&
      !(isExpense && input.expenseCategoryId)
    ) {
      throw new BadRequestException('description must not be blank');
    }
    if (
      !isExpense &&
      (input.category ?? input.expenseCategoryId ?? input.salaryStaffMemberId) !=
        null
    ) {
      throw new BadRequestException(
        'category is only allowed for EXPENSE',
      );
    }
  }

  private async lockTradingDay(
    transaction: Prisma.TransactionClient,
    tradingDayId: string,
  ): Promise<void> {
    await transaction.$queryRaw(
      Prisma.sql`SELECT "id" FROM "trading_days" WHERE "id" = ${tradingDayId}::uuid FOR UPDATE`,
    );
  }

  private supersededConflict(
    supersededByCashMovementId: string,
  ): ConflictException {
    return new ConflictException({
      message: 'Cash movement was already superseded',
      supersededByCashMovementId,
    });
  }

  private parseBusinessDate(value: string): Date {
    const date = new Date(`${value}T00:00:00.000Z`);
    if (
      Number.isNaN(date.getTime()) ||
      toDateOnly(date) !== value
    ) {
      throw new BadRequestException('businessDate must be a valid date');
    }
    return date;
  }

  private toCashMovement(
    record: CashMovementRecord,
  ): CashMovementResponse {
    return {
      id: record.id,
      tradingDayId: record.tradingDayId,
      amendsCashMovementId: record.amendsCashMovementId ?? null,
      supersededByCashMovementId: record.amendedBy?.id ?? null,
      kind: record.kind as SharedCashMovementKind,
      purpose: record.purpose as CashMovementPurpose,
      amountCents: cents(record.amountCents),
      description: record.description,
      category: record.expenseCategoryNameSnapshot ?? record.category,
      expenseCategoryId: record.expenseCategoryId,
      salaryStaffMemberId: record.salaryStaffMemberId,
      salaryStaffName: record.salaryStaffNameSnapshot,
      recordedByStaffMemberId: record.recordedByStaffMemberId,
      recordedByNameSnapshot: record.recordedByNameSnapshot,
      recordedAt: record.recordedAt.toISOString(),
    };
  }
}
