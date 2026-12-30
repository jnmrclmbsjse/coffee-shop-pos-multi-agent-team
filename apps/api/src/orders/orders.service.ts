import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  addMoney,
  atMostMoney,
  calculateVoidCashBack,
  cents,
  type DayMoney,
  MAX_LINE_QUANTITY,
  MAX_ORDER_CENTS,
  type OrderCashBack,
  Role,
} from '@coffee-shop/shared';
import {
  CashMovementKind,
  LineDiscountKind,
  LinePreference,
  OrderStatus,
  PaymentMethod,
  Prisma,
  SaleKind,
  ServiceType,
  TradingDayStatus,
} from '@prisma/client';
import {
  type ClientOperation,
  type RememberRequest,
  savedEntryRemoved,
  saveRequestOnce,
} from '../client-requests/client-requests';
import { PrismaService } from '../prisma/prisma.service';
import { RecipesService } from '../recipes/recipes.service';
import { SalesService } from '../sales/sales.service';
import { requireRoomInDay } from '../trading-day/day-cash';
import { unpaidOrderWhere } from './unpaid-orders';
import {
  AddOrderLineDto,
  CompleteOrderDto,
  CreateOrderDto,
  OrderLineStepDto,
  UpdateOrderDto,
  UpdateOrderLineDto,
  VoidOrderDto,
} from './orders.dto';
import {
  FREE_UPSIZE_UNIT_CENTS,
  STATUTORY_DISCOUNT_PERCENT,
} from './orders.constants';

export const NO_OPEN_DAY_MESSAGE = 'No business day is open';
export const ORDER_ALREADY_PAID_MESSAGE =
  'This order is already paid. Do not collect payment again.';
export const CHANGE_NEEDS_OPEN_DAY_MESSAGE =
  'Open a business day first, so the change comes out of that day\'s cash.';
export const CHANGE_RETURNED_WITH_VOID_MESSAGE =
  'This order was voided. Its change was returned with the refund.';
export const ORDER_FROZEN_MESSAGE = 'Completed orders cannot be changed';
export const STAFF_VOID_OPEN_DAY_ONLY_MESSAGE =
  'Staff can only void orders from the business day that is open now. Ask an administrator to void an order from an earlier day.';
export const ORDER_REMOVED_MESSAGE =
  'This order was removed. Start a new order.';
export const ORDER_ALREADY_VOIDED_MESSAGE =
  'This order was already voided.';
export const PAID_ORDER_NOT_REMOVABLE_MESSAGE =
  'This order is already paid, so it cannot be removed. Void it to give the money back.';
export const ORDER_ALREADY_STARTED_MESSAGE =
  'This order was already started. Open it again before you add to it.';
export const VOID_REQUEST_ID_IN_USE_MESSAGE =
  'This void request ID is already used by another record';

const orderInclude = {
  lines: { orderBy: [{ id: 'asc' as const }] },
  payments: { orderBy: [{ method: 'asc' as const }] },
} satisfies Prisma.SaleInclude;

export type OrderRecord = Prisma.SaleGetPayload<{
  include: typeof orderInclude;
}>;

export type VoidedOrderRecord = OrderRecord & OrderCashBack;

type MutableLine = Pick<
  OrderRecord['lines'][number],
  | 'quantity'
  | 'unitPriceCents'
  | 'discountKind'
  | 'freeUpsizeCount'
  | 'freeUpsizeEligible'
>;

/** From what the void stored, so a repeat gives the same amount. */
function withCashBack(
  correction: OrderRecord,
  original: { changeOwedCents: number },
): VoidedOrderRecord {
  const cash = correction.payments.find(
    ({ method }) => method === PaymentMethod.CASH,
  );
  return {
    ...correction,
    cashBack: calculateVoidCashBack({
      // `0 -` and not a minus sign, which makes -0 of zero.
      cashPaymentCents: 0 - (cash?.amountCents ?? 0),
      cashTipCents: 0 - correction.cashTipCents,
      changeOwedCents: original.changeOwedCents,
      changeReturnedCents: correction.changeReturnedCents,
    }),
  };
}

export interface LineAmounts {
  lineGrossCents: number;
  freeUpsizeCents: number;
  discountCents: number;
  lineTotalCents: number;
}

function requireLineQuantity(quantity: number): void {
  if (quantity > MAX_LINE_QUANTITY) {
    throw new BadRequestException(
      `One line can have at most ${MAX_LINE_QUANTITY} of an item. Make another order for the rest.`,
    );
  }
}

/** An older order over the limit can still get smaller. */
function requireOrderSize(subtotalCents: number, earlierCents = 0): void {
  if (subtotalCents > MAX_ORDER_CENTS && subtotalCents > earlierCents) {
    throw new BadRequestException(
      `${atMostMoney('The items of one order', MAX_ORDER_CENTS)} Make another order for the rest.`,
    );
  }
}

export function calculateLineAmounts(line: MutableLine): LineAmounts {
  if (!Number.isSafeInteger(line.quantity) || line.quantity < 1) {
    throw new BadRequestException('quantity must be a positive integer');
  }
  if (
    !Number.isSafeInteger(line.freeUpsizeCount) ||
    line.freeUpsizeCount < 0 ||
    line.freeUpsizeCount > line.quantity
  ) {
    throw new BadRequestException(
      'freeUpsizeCount must be between zero and quantity',
    );
  }
  if (!line.freeUpsizeEligible && line.freeUpsizeCount > 0) {
    throw new BadRequestException(
      'This product is not eligible for a free upsize',
    );
  }

  const lineGrossCents = line.unitPriceCents * line.quantity;
  const freeUpsizeCents =
    line.freeUpsizeCount * FREE_UPSIZE_UNIT_CENTS;
  if (!Number.isSafeInteger(lineGrossCents)) {
    throw new BadRequestException('Line amount exceeds the supported range');
  }
  if (freeUpsizeCents > lineGrossCents) {
    throw new BadRequestException(
      'Free upsize value cannot exceed the line gross amount',
    );
  }

  const discountBaseCents = lineGrossCents - freeUpsizeCents;
  const discountCents =
    line.discountKind === LineDiscountKind.NONE
      ? 0
      : Math.floor(
          (discountBaseCents * STATUTORY_DISCOUNT_PERCENT + 50) / 100,
        );

  return {
    lineGrossCents,
    freeUpsizeCents,
    discountCents,
    lineTotalCents:
      lineGrossCents - freeUpsizeCents - discountCents,
  };
}

export function normalizePreferences(
  preferences: readonly LinePreference[],
): LinePreference[] {
  const declarationOrder = Object.values(LinePreference);
  return declarationOrder.filter((preference) =>
    preferences.includes(preference),
  );
}

export function isPlainMergeableLine(
  line: Pick<
    OrderRecord['lines'][number],
    | 'discountKind'
    | 'preferences'
    | 'preferenceNote'
    | 'freeUpsizeCount'
    | 'shotChange'
  >,
): boolean {
  return (
    line.discountKind === LineDiscountKind.NONE &&
    line.preferences.length === 0 &&
    line.preferenceNote === null &&
    line.freeUpsizeCount === 0 &&
    line.shotChange === 0
  );
}

/**
 * A retry whose first response was lost must return the stored order. Anything
 * else is a second collection, and answering it as a success would tell staff
 * that money the system never recorded was taken.
 */
function isCompletionReplay(
  order: OrderRecord,
  input: CompleteOrderDto,
): boolean {
  // A page loaded before completion ids existed sends none, so it can only be
  // retrying a payment that was stored without one.
  if ((input.completionId ?? null) !== order.completionId) return false;
  const cashTender = input.payments
    .filter((payment) => payment.method === PaymentMethod.CASH)
    .reduce((sum, payment) => sum + payment.amountCents, 0);
  const cashReceivedCents =
    cashTender === 0 ? null : (input.cashReceivedCents ?? cashTender);
  return (
    input.payments.length === order.payments.length &&
    input.payments.every((payment) =>
      order.payments.some(
        (stored) =>
          stored.method === payment.method &&
          stored.amountCents === payment.amountCents,
      ),
    ) &&
    cashReceivedCents === order.cashReceivedCents &&
    (input.cashTipCents ?? 0) === order.cashTipCents &&
    (input.changeOwedCents ?? 0) === order.changeOwedCents
  );
}

export function validateTender(
  totalCents: number,
  input: CompleteOrderDto,
): { cashReceivedCents: number | null } {
  if (!Array.isArray(input.payments) || input.payments.length === 0) {
    throw new BadRequestException('At least one payment is required');
  }
  const methods = input.payments.map((payment) => payment.method);
  if (new Set(methods).size !== methods.length) {
    throw new BadRequestException('Each payment method may appear only once');
  }
  if (
    input.payments.some(
      (payment) =>
        !Number.isSafeInteger(payment.amountCents) ||
        payment.amountCents < 0,
    )
  ) {
    throw new BadRequestException(
      'Payment portions must be non-negative integers',
    );
  }
  const paid = input.payments.reduce(
    (sum, payment) => sum + payment.amountCents,
    0,
  );
  if (paid !== totalCents) {
    throw new BadRequestException('Payment total must equal the amount due');
  }
  if (
    !Number.isSafeInteger(input.cashTipCents ?? 0) ||
    (input.cashTipCents ?? 0) < 0
  ) {
    throw new BadRequestException(
      'cashTipCents must be a non-negative integer',
    );
  }

  const cashTender = input.payments
    .filter((payment) => payment.method === PaymentMethod.CASH)
    .reduce((sum, payment) => sum + payment.amountCents, 0);
  if (cashTender === 0) {
    if (
      input.cashReceivedCents !== undefined &&
      input.cashReceivedCents !== null
    ) {
      throw new BadRequestException(
        'Online-only payment cannot record cash received',
      );
    }
    if ((input.changeOwedCents ?? 0) !== 0) {
      throw new BadRequestException(
        'Online-only payment cannot record change owed',
      );
    }
    return { cashReceivedCents: null };
  }

  const cashReceivedCents = input.cashReceivedCents ?? cashTender;
  if (cashReceivedCents < cashTender) {
    throw new BadRequestException(
      'cashReceivedCents cannot be less than the cash payment',
    );
  }
  const changeDueCents = cashReceivedCents - cashTender;
  if ((input.changeOwedCents ?? 0) > changeDueCents) {
    throw new BadRequestException(
      'changeOwedCents cannot exceed the calculated change due',
    );
  }
  return { cashReceivedCents };
}

function paymentChange(
  payments: { method: PaymentMethod; amountCents: number }[],
): Pick<DayMoney, 'cashSalesCents' | 'onlineSalesCents'> {
  const total = (method: PaymentMethod) =>
    addMoney(
      ...payments
        .filter((payment) => payment.method === method)
        .map(({ amountCents }) => cents(amountCents)),
    );
  return {
    cashSalesCents: total(PaymentMethod.CASH),
    onlineSalesCents: total(PaymentMethod.ONLINE),
  };
}

/** The reason tells the till to drop its draft, as for any deleted record. */
function orderRemoved(): ConflictException {
  return new ConflictException({
    message: ORDER_REMOVED_MESSAGE,
    reason: 'SAVED_ENTRY_REMOVED',
  });
}

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly salesService: SalesService,
    private readonly recipes: RecipesService,
  ) {}

  /**
   * `requestId` names the tap that adds the first item. The order's own ID is
   * reused after the last item is removed, so it cannot tell a repeated tap
   * from a new one.
   */
  create(input: CreateOrderDto): Promise<OrderRecord> {
    return saveRequestOnce(
      this.prisma,
      {
        id: input.requestId,
        operation: 'order.create',
        content: {
          clientGeneratedId: input.clientGeneratedId,
          customerName: input.customerName ?? null,
          serviceType: input.serviceType ?? ServiceType.DINE_IN,
          line: this.lineContent(input),
        },
      },
      async (saleId) => {
        const order = await this.findSavedOrder(saleId);
        if (order === null) throw savedEntryRemoved();
        return order;
      },
      (remember) => this.saveNewOrder(input, remember),
    );
  }

  private async saveNewOrder(
    input: CreateOrderDto,
    remember: RememberRequest,
  ): Promise<OrderRecord> {
    const replay = await this.findStartedOrder(input, this.prisma);
    if (replay !== null) return replay;

    try {
      return await this.prisma.$transaction(async (transaction) => {
        const transactionReplay = await this.findStartedOrder(
          input,
          transaction,
        );
        if (transactionReplay !== null) return transactionReplay;

        const day = await transaction.tradingDay.findFirst({
          where: { status: TradingDayStatus.OPEN },
          orderBy: { openedAt: 'desc' },
          select: { id: true, locationId: true, businessDate: true },
        });
        if (day === null) throw new ConflictException(NO_OPEN_DAY_MESSAGE);

        // Before the lock, because other devices wait for it.
        const takesShots = await this.recipes.takesShots(
          input.productVariantId,
          day.businessDate,
          transaction,
        );
        await this.lockTradingDay(transaction, day.id);
        const stillOpen = await transaction.tradingDay.findFirst({
          where: { id: day.id, status: TradingDayStatus.OPEN },
          select: { id: true },
        });
        if (stillOpen === null) {
          throw new ConflictException(NO_OPEN_DAY_MESSAGE);
        }

        const lockedReplay = await this.findStartedOrder(input, transaction);
        if (lockedReplay !== null) return lockedReplay;

        const [lastOrder, variant, cashier] = await Promise.all([
          transaction.sale.findFirst({
            where: { tradingDayId: day.id },
            orderBy: { dayOrderNumber: 'desc' },
            select: { dayOrderNumber: true },
          }),
          this.requireSellableVariant(transaction, input.productVariantId),
          this.salesService.activeCashier(input.deviceId, transaction),
        ]);
        const line = this.lineCreateData(input, variant, takesShots);
        const amounts = calculateLineAmounts(line);
        requireOrderSize(amounts.lineGrossCents);

        const order = await transaction.sale.create({
          data: {
            clientGeneratedId: input.clientGeneratedId,
            locationId: day.locationId,
            tradingDayId: day.id,
            cashierStaffMemberId: cashier?.id ?? null,
            cashierNameSnapshot: cashier?.displayName ?? null,
            kind: SaleKind.PURCHASE,
            dayOrderNumber: (lastOrder?.dayOrderNumber ?? 0) + 1,
            status: OrderStatus.PARKED,
            customerName: input.customerName ?? null,
            serviceType: input.serviceType ?? ServiceType.DINE_IN,
            subtotalCents: amounts.lineGrossCents,
            discountCents: amounts.discountCents,
            freeUpsizeCents: amounts.freeUpsizeCents,
            taxCents: 0,
            totalCents: amounts.lineTotalCents,
            lines: { create: { ...line, ...amounts } },
          },
          include: orderInclude,
        });
        await Promise.all(remember(transaction, order.id));
        return order;
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const replay = await this.findStartedOrder(input, this.prisma);
        if (replay !== null) return replay;
      }
      throw error;
    }
  }

  /**
   * A page that sends no request ID gets the started order back, as before
   * request IDs existed. A page that sends one is adding a different item here,
   * because its own repeat was answered already, so it must not see success.
   */
  private async findStartedOrder(
    input: CreateOrderDto,
    client: Prisma.TransactionClient | PrismaService,
  ): Promise<OrderRecord | null> {
    const order = await this.findByClientGeneratedId(
      input.clientGeneratedId,
      client,
    );
    await this.requireStillUsable(order, client);
    if (order !== null && input.requestId != null) {
      throw new ConflictException({
        message: ORDER_ALREADY_STARTED_MESSAGE,
        reason: 'ALREADY_SAVED_DIFFERENTLY',
        savedId: order.id,
      });
    }
    return order;
  }

  async listParked(): Promise<OrderRecord[]> {
    const day = await this.requireOpenDay(this.prisma);
    return this.prisma.sale.findMany({
      where: {
        tradingDayId: day.id,
        ...unpaidOrderWhere,
      },
      orderBy: [{ dayOrderNumber: 'asc' }],
      include: orderInclude,
    });
  }

  async get(clientGeneratedId: string): Promise<OrderRecord> {
    const order = await this.findByClientGeneratedId(clientGeneratedId);
    if (order === null || order.kind !== SaleKind.PURCHASE) {
      throw new NotFoundException('Order not found');
    }
    // A removed order cannot be resumed; it can be read in the order history.
    if (
      order.status === OrderStatus.PARKED &&
      (await this.hasVoid(order.id, this.prisma))
    ) {
      throw new NotFoundException(ORDER_REMOVED_MESSAGE);
    }
    return order;
  }

  async update(
    clientGeneratedId: string,
    input: UpdateOrderDto,
  ): Promise<OrderRecord> {
    return this.mutateParked(clientGeneratedId, async (transaction, order) => {
      await transaction.sale.updateMany({
        where: { id: order.id, status: OrderStatus.PARKED },
        data: {
          ...(input.customerName !== undefined
            ? { customerName: input.customerName }
            : {}),
          ...(input.serviceType !== undefined
            ? { serviceType: input.serviceType }
            : {}),
        },
      });
    });
  }

  async addLine(
    clientGeneratedId: string,
    input: AddOrderLineDto,
  ): Promise<OrderRecord> {
    const order = await this.changeLineOnce(
      'order.line.add',
      clientGeneratedId,
      input,
      this.lineContent(input),
      (remember) => this.saveLine(clientGeneratedId, input, remember),
    );
    if (order === null) throw new NotFoundException('Order not found');
    return order;
  }

  private saveLine(
    clientGeneratedId: string,
    input: AddOrderLineDto,
    remember: RememberRequest,
  ): Promise<OrderRecord> {
    return this.mutateParked(clientGeneratedId, async (transaction, order) => {
      await Promise.all(remember(transaction, order.id));
      const variant = await this.requireSellableVariant(
        transaction,
        input.productVariantId,
      );
      // After midnight the order still belongs to the day that is open.
      const { businessDate } = await transaction.tradingDay.findUniqueOrThrow({
        where: { id: order.tradingDayId },
        select: { businessDate: true },
      });
      const takesShots = await this.recipes.takesShots(
        input.productVariantId,
        businessDate,
        transaction,
      );
      const incoming = this.lineCreateData(input, variant, takesShots);
      const mergeLine =
        isPlainMergeableLine(incoming)
          ? order.lines.find(
              (line) =>
                line.productVariantId === input.productVariantId &&
                isPlainMergeableLine(line),
            )
          : undefined;

      if (mergeLine) {
        const quantity = mergeLine.quantity + (input.quantity ?? 1);
        requireLineQuantity(quantity);
        await transaction.saleLine.update({
          where: { id: mergeLine.id },
          data: {
            quantity,
            // The owner can have entered the shot amount since the first one.
            takesShots,
            ...calculateLineAmounts({ ...mergeLine, quantity }),
          },
        });
      } else {
        await transaction.saleLine.create({
          data: {
            saleId: order.id,
            ...incoming,
            ...calculateLineAmounts(incoming),
          },
        });
      }
    });
  }

  async updateLine(
    clientGeneratedId: string,
    lineId: string,
    input: UpdateOrderLineDto,
  ): Promise<OrderRecord> {
    return this.mutateParked(clientGeneratedId, async (transaction, order) => {
      const current = this.requireOwnedLine(order, lineId);
      const next = {
        ...current,
        ...(input.quantity !== undefined ? { quantity: input.quantity } : {}),
        ...(input.discountKind !== undefined
          ? { discountKind: input.discountKind }
          : {}),
        ...(input.preferences !== undefined
          ? { preferences: normalizePreferences(input.preferences) }
          : {}),
        ...(input.preferenceNote !== undefined
          ? { preferenceNote: input.preferenceNote }
          : {}),
        ...(input.freeUpsizeCount !== undefined
          ? { freeUpsizeCount: input.freeUpsizeCount }
          : {}),
        ...(input.shotChange !== undefined
          ? { shotChange: input.shotChange }
          : {}),
      };
      if (next.shotChange !== 0 && !next.takesShots) {
        throw new BadRequestException(
          'This item has no coffee shots. Write it in the preparation note.',
        );
      }
      await transaction.saleLine.update({
        where: { id: current.id },
        data: {
          quantity: next.quantity,
          discountKind: next.discountKind,
          preferences: next.preferences,
          preferenceNote: next.preferenceNote,
          freeUpsizeCount: next.freeUpsizeCount,
          shotChange: next.shotChange,
          ...calculateLineAmounts(next),
        },
      });
    });
  }

  async incrementLine(
    clientGeneratedId: string,
    lineId: string,
    input: OrderLineStepDto = {},
  ): Promise<OrderRecord> {
    const order = await this.changeLineOnce(
      'order.line.increment',
      clientGeneratedId,
      input,
      { lineId },
      (remember) =>
        this.mutateParked(clientGeneratedId, async (transaction, order) => {
          await Promise.all(remember(transaction, order.id));
          const line = this.requireOwnedLine(order, lineId);
          const quantity = line.quantity + 1;
          requireLineQuantity(quantity);
          await transaction.saleLine.update({
            where: { id: line.id },
            data: { quantity, ...calculateLineAmounts({ ...line, quantity }) },
          });
        }),
    );
    if (order === null) throw new NotFoundException('Order not found');
    return order;
  }

  async decrementLine(
    clientGeneratedId: string,
    lineId: string,
    input: OrderLineStepDto = {},
  ): Promise<OrderRecord | null> {
    return this.changeLineOnce(
      'order.line.decrement',
      clientGeneratedId,
      input,
      { lineId },
      (remember) =>
        this.mutateParkedWithDiscard(
          clientGeneratedId,
          async (transaction, order) => {
            await Promise.all(remember(transaction, order.id));
            const line = this.requireOwnedLine(order, lineId);
            const quantity = line.quantity - 1;
            if (quantity === 0) {
              await transaction.saleLine.delete({ where: { id: line.id } });
              return;
            }
            await transaction.saleLine.update({
              where: { id: line.id },
              data: {
                quantity,
                ...calculateLineAmounts({ ...line, quantity }),
              },
            });
          },
        ),
    );
  }

  async removeLine(
    clientGeneratedId: string,
    lineId: string,
  ): Promise<OrderRecord | null> {
    return this.mutateParkedWithDiscard(
      clientGeneratedId,
      async (transaction, order) => {
        this.requireOwnedLine(order, lineId);
        await transaction.saleLine.delete({ where: { id: lineId } });
      },
    );
  }

  async complete(
    clientGeneratedId: string,
    input: CompleteOrderDto,
  ): Promise<OrderRecord> {
    return this.prisma.$transaction(async (transaction) => {
      const order = await this.lockAndRequireOrder(
        clientGeneratedId,
        transaction,
      );
      if (order.status === OrderStatus.COMPLETED) {
        if (!isCompletionReplay(order, input)) {
          throw new ConflictException(ORDER_ALREADY_PAID_MESSAGE);
        }
        return order;
      }
      await this.requireNotRemoved(order.id, transaction);
      if (order.lines.length === 0) {
        throw new BadRequestException('An empty order cannot be completed');
      }
      await this.requireDayOpen(transaction, order.tradingDayId, {
        lock: 'UPDATE',
      });

      const settlement = validateTender(order.totalCents, input);
      await requireRoomInDay(transaction, order.tradingDayId, {
        ...paymentChange(input.payments),
        tipsCents: cents(input.cashTipCents ?? 0),
        outstandingChangeCents: cents(input.changeOwedCents ?? 0),
      });
      const updated = await transaction.sale.updateMany({
        where: { id: order.id, status: OrderStatus.PARKED },
        data: {
          status: OrderStatus.COMPLETED,
          cashTipCents: input.cashTipCents ?? 0,
          cashReceivedCents: settlement.cashReceivedCents,
          changeOwedCents: input.changeOwedCents ?? 0,
          completedAt: new Date(),
          completionId: input.completionId ?? null,
        },
      });
      if (updated.count === 0) {
        return this.requireOrder(clientGeneratedId, transaction);
      }
      await transaction.salePayment.createMany({
        data: input.payments.map((payment) => ({
          saleId: order.id,
          method: payment.method,
          amountCents: payment.amountCents,
        })),
      });
      return this.requireOrder(clientGeneratedId, transaction);
    });
  }

  /**
   * Staff may void only orders recorded on the business day that is open now;
   * administrators may void a completed order from any day. Either way the
   * correcting row lands on the open day (ADR 0004 §2).
   */
  async void(
    originalClientGeneratedId: string,
    input: VoidOrderDto,
    actorRole: Role,
  ): Promise<VoidedOrderRecord> {
    const replay = await this.findVoidReplay(
      input.clientGeneratedId,
      originalClientGeneratedId,
      this.prisma,
    );
    if (replay !== null) return replay;

    return this.prisma.$transaction(async (transaction) => {
      const transactionReplay = await this.findVoidReplay(
        input.clientGeneratedId,
        originalClientGeneratedId,
        transaction,
      );
      if (transactionReplay !== null) return transactionReplay;

      const original = await this.lockAndRequireOrder(
        originalClientGeneratedId,
        transaction,
      );
      const lockedReplay = await this.findVoidReplay(
        input.clientGeneratedId,
        originalClientGeneratedId,
        transaction,
      );
      if (lockedReplay !== null) return lockedReplay;
      if (original.status !== OrderStatus.COMPLETED) {
        throw new ConflictException('Only a completed order can be voided');
      }
      const existingVoid = await transaction.sale.findFirst({
        where: { kind: SaleKind.VOID, correctsSaleId: original.id },
        select: { id: true },
      });
      if (existingVoid !== null) {
        throw new ConflictException('Order has already been voided');
      }

      const day = await this.requireOpenDay(transaction);
      await this.lockTradingDay(transaction, day.id);
      const stillOpen = await transaction.tradingDay.findFirst({
        where: { id: day.id, status: TradingDayStatus.OPEN },
        select: { id: true },
      });
      if (stillOpen === null) throw new ConflictException(NO_OPEN_DAY_MESSAGE);
      if (actorRole !== Role.ADMIN && original.tradingDayId !== day.id) {
        throw new ForbiddenException(STAFF_VOID_OPEN_DAY_ONLY_MESSAGE);
      }

      // The refund includes the cash tip and withheld change, so nothing stays
      // owed on a voided order.
      const changeReturnedCents =
        original.changeSettledAt === null ? original.changeOwedCents : 0;
      await requireRoomInDay(transaction, day.id, {
        ...paymentChange(
          original.payments.map(({ method, amountCents }) => ({
            method,
            amountCents: -amountCents,
          })),
        ),
        tipsCents: cents(-original.cashTipCents),
        // Handed over below, before the refund is saved, so it counts here too.
        cashOutCents: cents(
          original.tradingDayId === day.id ? 0 : changeReturnedCents,
        ),
      });

      const [lastOrder, cashier] = await Promise.all([
        transaction.sale.findFirst({
          where: { tradingDayId: day.id },
          orderBy: { dayOrderNumber: 'desc' },
          select: { dayOrderNumber: true },
        }),
        this.salesService.activeCashier(input.deviceId, transaction),
      ]);

      if (changeReturnedCents > 0) {
        await this.payOwedChange(
          transaction,
          original,
          day.id,
          'Owed change returned with voided order',
          cashier,
        );
      }

      const correction = await transaction.sale.create({
        data: {
          clientGeneratedId: input.clientGeneratedId,
          locationId: day.locationId,
          tradingDayId: day.id,
          cashierStaffMemberId: cashier?.id ?? null,
          cashierNameSnapshot: cashier?.displayName ?? null,
          kind: SaleKind.VOID,
          correctsSaleId: original.id,
          dayOrderNumber: (lastOrder?.dayOrderNumber ?? 0) + 1,
          status: OrderStatus.COMPLETED,
          customerName: original.customerName,
          serviceType: original.serviceType,
          subtotalCents: -original.subtotalCents,
          discountCents: -original.discountCents,
          freeUpsizeCents: -original.freeUpsizeCents,
          taxCents: -original.taxCents,
          totalCents: -original.totalCents,
          cashTipCents: -original.cashTipCents,
          changeReturnedCents,
          voidReason: input.voidReason.trim(),
          lines: {
            create: original.lines.map((line) => ({
              productVariantId: line.productVariantId,
              quantity: -line.quantity,
              unitPriceCents: line.unitPriceCents,
              lineGrossCents: -line.lineGrossCents,
              discountKind: line.discountKind,
              discountCents: -line.discountCents,
              preferences: line.preferences,
              preferenceNote: line.preferenceNote,
              freeUpsizeCount: -line.freeUpsizeCount,
              freeUpsizeCents: -line.freeUpsizeCents,
              freeUpsizeEligible: line.freeUpsizeEligible,
              takesShots: line.takesShots,
              shotChange: line.shotChange,
              packagingServingsSnapshot: line.packagingServingsSnapshot,
              lineTotalCents: -line.lineTotalCents,
              productNameSnapshot: line.productNameSnapshot,
              variantNameSnapshot: line.variantNameSnapshot,
            })),
          },
          payments: {
            create: original.payments.map((payment) => ({
              method: payment.method,
              amountCents: -payment.amountCents,
            })),
          },
        },
        include: orderInclude,
      });
      return withCashBack(correction, original);
    });
  }

  /**
   * Takes an unpaid order off the parked list and keeps it in the order history
   * with its reason. The correcting row carries no lines or money, because
   * nothing was sold or paid.
   *
   * Kept apart from `void`, so a till with an old copy of an order that has
   * since been paid is refused instead of refunding it.
   */
  async removeParked(
    originalClientGeneratedId: string,
    input: VoidOrderDto,
  ): Promise<OrderRecord> {
    return this.prisma.$transaction(async (transaction) => {
      const original = await this.lockAndRequireOrder(
        originalClientGeneratedId,
        transaction,
      );
      const replay = await this.findVoidReplay(
        input.clientGeneratedId,
        originalClientGeneratedId,
        transaction,
      );
      if (replay !== null) return replay;
      if (original.status !== OrderStatus.PARKED) {
        throw new ConflictException(
          (await this.hasVoid(original.id, transaction))
            ? ORDER_ALREADY_VOIDED_MESSAGE
            : PAID_ORDER_NOT_REMOVABLE_MESSAGE,
        );
      }
      await this.requireNotRemoved(original.id, transaction);

      await this.lockTradingDay(transaction, original.tradingDayId);
      await this.requireDayOpen(transaction, original.tradingDayId);
      const [lastOrder, cashier] = await Promise.all([
        transaction.sale.findFirst({
          where: { tradingDayId: original.tradingDayId },
          orderBy: { dayOrderNumber: 'desc' },
          select: { dayOrderNumber: true },
        }),
        this.salesService.activeCashier(input.deviceId, transaction),
      ]);

      return transaction.sale.create({
        data: {
          clientGeneratedId: input.clientGeneratedId,
          locationId: original.locationId,
          tradingDayId: original.tradingDayId,
          cashierStaffMemberId: cashier?.id ?? null,
          cashierNameSnapshot: cashier?.displayName ?? null,
          kind: SaleKind.VOID,
          correctsSaleId: original.id,
          dayOrderNumber: (lastOrder?.dayOrderNumber ?? 0) + 1,
          status: OrderStatus.COMPLETED,
          customerName: original.customerName,
          serviceType: original.serviceType,
          subtotalCents: 0,
          taxCents: 0,
          totalCents: 0,
          voidReason: input.voidReason.trim(),
        },
        include: orderInclude,
      });
    });
  }

  async settleChange(clientGeneratedId: string): Promise<OrderRecord> {
    return this.prisma.$transaction(async (transaction) => {
      const order = await this.lockAndRequireOrder(
        clientGeneratedId,
        transaction,
      );
      if (order.status !== OrderStatus.COMPLETED) {
        throw new ConflictException(
          'Only a completed order can settle outstanding change',
        );
      }
      if (order.changeOwedCents <= 0) {
        throw new ConflictException('Order has no change owed');
      }
      const voided = await transaction.sale.count({
        where: { kind: SaleKind.VOID, correctsSaleId: order.id },
      });
      if (voided > 0) {
        throw new ConflictException(CHANGE_RETURNED_WITH_VOID_MESSAGE);
      }
      if (order.changeSettledAt !== null) return order;

      const day = await transaction.tradingDay.findFirst({
        where: { status: TradingDayStatus.OPEN },
        orderBy: { openedAt: 'desc' },
        select: { id: true },
      });
      if (day === null) {
        throw new ConflictException(CHANGE_NEEDS_OPEN_DAY_MESSAGE);
      }
      await this.requireDayOpen(
        transaction,
        day.id,
        { lock: 'UPDATE', message: CHANGE_NEEDS_OPEN_DAY_MESSAGE },
      );
      await this.payOwedChange(
        transaction,
        order,
        day.id,
        'Owed change paid for order',
      );
      return this.requireOrder(clientGeneratedId, transaction);
    });
  }

  /**
   * Hands over withheld change from the open day's drawer. On the order's own
   * day the amount simply stops being outstanding. On a later day the order's
   * day has already closed with that cash counted, so the payment is recorded
   * as cash out of the day whose drawer it left.
   *
   * Callers hold the update lock on the open day, so `changeSettledAt` is
   * always on the correct side of that day's `closedAt`; the cash reads depend
   * on it.
   */
  private async payOwedChange(
    transaction: Prisma.TransactionClient,
    order: OrderRecord,
    openDayId: string,
    reason: string,
    cashier: { id: string; displayName: string } | null = null,
  ): Promise<void> {
    const settled = await transaction.sale.updateMany({
      where: {
        id: order.id,
        status: OrderStatus.COMPLETED,
        changeOwedCents: { gt: 0 },
        changeSettledAt: null,
      },
      data: { changeSettledAt: new Date() },
    });
    if (settled.count === 0 || order.tradingDayId === openDayId) return;

    await requireRoomInDay(transaction, openDayId, {
      cashOutCents: cents(order.changeOwedCents),
    });
    const orderDay = await transaction.tradingDay.findUniqueOrThrow({
      where: { id: order.tradingDayId },
      select: { businessDate: true },
    });
    const businessDate = orderDay.businessDate.toISOString().slice(0, 10);
    await transaction.cashMovement.create({
      data: {
        tradingDayId: openDayId,
        kind: CashMovementKind.CASH_OUT,
        amountCents: order.changeOwedCents,
        description: `${reason} #${order.dayOrderNumber} from ${businessDate}`,
        recordedByStaffMemberId: cashier?.id ?? null,
        recordedByNameSnapshot: cashier?.displayName ?? null,
      },
    });
  }

  /** Null when the order has been discarded since, as after its last item. */
  private changeLineOnce(
    operation: ClientOperation,
    clientGeneratedId: string,
    input: OrderLineStepDto,
    change: Prisma.InputJsonObject,
    save: (remember: RememberRequest) => Promise<OrderRecord | null>,
  ): Promise<OrderRecord | null> {
    return saveRequestOnce(
      this.prisma,
      {
        id: input.requestId,
        operation,
        content: { clientGeneratedId, change },
      },
      (saleId) => this.findSavedOrder(saleId),
      save,
    );
  }

  private async mutateParked(
    clientGeneratedId: string,
    mutation: (
      transaction: Prisma.TransactionClient,
      order: OrderRecord,
    ) => Promise<void>,
  ): Promise<OrderRecord> {
    return this.prisma.$transaction(async (transaction) => {
      const order = await this.lockAndRequireOrder(
        clientGeneratedId,
        transaction,
      );
      if (order.status !== OrderStatus.PARKED) {
        throw new ConflictException(ORDER_FROZEN_MESSAGE);
      }
      await this.requireNotRemoved(order.id, transaction);
      await this.requireDayOpen(transaction, order.tradingDayId);
      await mutation(transaction, order);
      await this.recalculateOrder(transaction, order);
      return this.requireOrder(clientGeneratedId, transaction);
    });
  }

  private async mutateParkedWithDiscard(
    clientGeneratedId: string,
    mutation: (
      transaction: Prisma.TransactionClient,
      order: OrderRecord,
    ) => Promise<void>,
  ): Promise<OrderRecord | null> {
    return this.prisma.$transaction(async (transaction) => {
      const order = await this.lockAndRequireOrder(
        clientGeneratedId,
        transaction,
      );
      if (order.status !== OrderStatus.PARKED) {
        throw new ConflictException(ORDER_FROZEN_MESSAGE);
      }
      await this.requireNotRemoved(order.id, transaction);
      await this.requireDayOpen(transaction, order.tradingDayId);
      await mutation(transaction, order);

      const remainingLines = await transaction.saleLine.count({
        where: { saleId: order.id },
      });
      if (remainingLines === 0) {
        await transaction.sale.delete({ where: { id: order.id } });
        return null;
      }

      await this.recalculateOrder(transaction, order);
      return this.requireOrder(clientGeneratedId, transaction);
    });
  }

  private async recalculateOrder(
    transaction: Prisma.TransactionClient,
    order: Pick<OrderRecord, 'id' | 'subtotalCents'>,
  ): Promise<void> {
    const saleId = order.id;
    const lines = await transaction.saleLine.findMany({ where: { saleId } });
    const subtotalCents = lines.reduce(
      (total, line) => total + line.lineGrossCents,
      0,
    );
    requireOrderSize(subtotalCents, order.subtotalCents);
    const discountCents = lines.reduce(
      (total, line) => total + line.discountCents,
      0,
    );
    const freeUpsizeCents = lines.reduce(
      (total, line) => total + line.freeUpsizeCents,
      0,
    );
    await transaction.sale.updateMany({
      where: { id: saleId, status: OrderStatus.PARKED },
      data: {
        subtotalCents,
        discountCents,
        freeUpsizeCents,
        taxCents: 0,
        totalCents: subtotalCents - freeUpsizeCents - discountCents,
      },
    });
  }

  private lineContent(input: AddOrderLineDto) {
    return {
      productVariantId: input.productVariantId,
      quantity: input.quantity ?? 1,
      discountKind: input.discountKind ?? LineDiscountKind.NONE,
      preferences: normalizePreferences(input.preferences ?? []),
      preferenceNote: input.preferenceNote ?? null,
      freeUpsizeCount: input.freeUpsizeCount ?? 0,
    };
  }

  private lineCreateData(
    input: AddOrderLineDto,
    variant: Awaited<ReturnType<OrdersService['requireSellableVariant']>>,
    takesShots: boolean,
  ) {
    return {
      productVariantId: variant.id,
      quantity: input.quantity ?? 1,
      unitPriceCents: variant.priceCents,
      discountKind: input.discountKind ?? LineDiscountKind.NONE,
      preferences: normalizePreferences(input.preferences ?? []),
      preferenceNote: input.preferenceNote ?? null,
      freeUpsizeCount: input.freeUpsizeCount ?? 0,
      freeUpsizeEligible: variant.product.category.freeUpsizeEligible,
      takesShots,
      shotChange: 0,
      packagingServingsSnapshot: variant.product.packagingServings,
      productNameSnapshot: variant.product.name,
      variantNameSnapshot: variant.name,
    };
  }

  private async requireSellableVariant(
    transaction: Prisma.TransactionClient,
    productVariantId: string,
  ) {
    const variant = await transaction.productVariant.findFirst({
      where: {
        id: productVariantId,
        active: true,
        product: { active: true, available: true },
      },
      select: {
        id: true,
        name: true,
        priceCents: true,
        product: {
          select: {
            name: true,
            packagingServings: true,
            category: { select: { freeUpsizeEligible: true } },
          },
        },
      },
    });
    if (variant === null) {
      throw new BadRequestException('Product size is not available for sale');
    }
    return variant;
  }

  private requireOwnedLine(order: OrderRecord, lineId: string) {
    const line = order.lines.find((candidate) => candidate.id === lineId);
    if (!line) throw new NotFoundException('Order line not found');
    return line;
  }

  private async requireOpenDay(client: Prisma.TransactionClient | PrismaService) {
    const day = await client.tradingDay.findFirst({
      where: { status: TradingDayStatus.OPEN },
      orderBy: { openedAt: 'desc' },
      select: { id: true, locationId: true },
    });
    if (day === null) throw new ConflictException(NO_OPEN_DAY_MESSAGE);
    return day;
  }

  /**
   * The shared lock lets tills work at the same time but makes closing wait, so
   * nothing lands on a day after its closing figures are read. Money needs the
   * update lock, so that two tills cannot both take the last room in a day.
   */
  private async requireDayOpen(
    transaction: Prisma.TransactionClient,
    tradingDayId: string,
    {
      message = NO_OPEN_DAY_MESSAGE,
      lock = 'SHARE',
    }: { message?: string; lock?: 'SHARE' | 'UPDATE' } = {},
  ): Promise<void> {
    if (lock === 'UPDATE') await this.lockTradingDay(transaction, tradingDayId);
    else {
      await transaction.$queryRaw(
        Prisma.sql`SELECT "id" FROM "trading_days" WHERE "id" = ${tradingDayId}::uuid FOR SHARE`,
      );
    }
    const day = await transaction.tradingDay.findFirst({
      where: { id: tradingDayId, status: TradingDayStatus.OPEN },
      select: { id: true },
    });
    if (day === null) throw new ConflictException(message);
  }

  /** Answers a repeated request with the order as it is now. */
  private async findSavedOrder(saleId: string): Promise<OrderRecord | null> {
    const order = await this.prisma.sale.findUnique({
      where: { id: saleId },
      include: orderInclude,
    });
    await this.requireStillUsable(order, this.prisma);
    return order;
  }

  /** A removed order stays parked, so a till would go on with it. */
  private async requireStillUsable(
    order: OrderRecord | null,
    client: Prisma.TransactionClient | PrismaService,
  ): Promise<void> {
    if (
      order?.status === OrderStatus.PARKED &&
      (await this.hasVoid(order.id, client))
    ) {
      throw orderRemoved();
    }
  }

  /** Callers that go on to write hold the order's row lock. */
  private async hasVoid(
    saleId: string,
    client: Prisma.TransactionClient | PrismaService,
  ): Promise<boolean> {
    const corrections = await client.sale.count({
      where: { kind: SaleKind.VOID, correctsSaleId: saleId },
    });
    return corrections > 0;
  }

  private async requireNotRemoved(
    saleId: string,
    transaction: Prisma.TransactionClient,
  ): Promise<void> {
    if (await this.hasVoid(saleId, transaction)) {
      throw orderRemoved();
    }
  }

  private async requireOrder(
    clientGeneratedId: string,
    client: Prisma.TransactionClient | PrismaService,
  ): Promise<OrderRecord> {
    const order = await this.findByClientGeneratedId(clientGeneratedId, client);
    if (order === null || order.kind !== SaleKind.PURCHASE) {
      throw new NotFoundException('Order not found');
    }
    return order;
  }

  private async lockAndRequireOrder(
    clientGeneratedId: string,
    transaction: Prisma.TransactionClient,
  ): Promise<OrderRecord> {
    const identity = await transaction.sale.findUnique({
      where: { clientGeneratedId },
      select: { id: true, kind: true },
    });
    if (identity === null || identity.kind !== SaleKind.PURCHASE) {
      throw new NotFoundException('Order not found');
    }
    await transaction.$queryRaw(
      Prisma.sql`SELECT "id" FROM "sales" WHERE "id" = ${identity.id}::uuid FOR UPDATE`,
    );
    return this.requireOrder(clientGeneratedId, transaction);
  }

  /**
   * A void request ID counts as a replay only when it already names the void
   * that corrects this original. Any other record holding the ID (the original
   * itself, another order's void, an unrelated sale) is a collision: answering
   * it as a replay would tell the client the order is void when it is not.
   * Checked before the staff day rule, so a replay is honoured after rollover.
   */
  private async findVoidReplay(
    voidClientGeneratedId: string,
    originalClientGeneratedId: string,
    client: Prisma.TransactionClient | PrismaService,
  ): Promise<VoidedOrderRecord | null> {
    const existing = await this.findByClientGeneratedId(
      voidClientGeneratedId,
      client,
    );
    if (existing === null) return null;
    if (existing.kind === SaleKind.VOID && existing.correctsSaleId !== null) {
      const original = await client.sale.findUnique({
        where: { clientGeneratedId: originalClientGeneratedId },
        select: { id: true, changeOwedCents: true },
      });
      if (original?.id === existing.correctsSaleId) {
        return withCashBack(existing, original);
      }
    }
    throw new ConflictException(VOID_REQUEST_ID_IN_USE_MESSAGE);
  }

  private findByClientGeneratedId(
    clientGeneratedId: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<OrderRecord | null> {
    return client.sale.findUnique({
      where: { clientGeneratedId },
      include: orderInclude,
    });
  }

  private async lockTradingDay(
    transaction: Prisma.TransactionClient,
    tradingDayId: string,
  ): Promise<void> {
    await transaction.$queryRaw(
      Prisma.sql`SELECT "id" FROM "trading_days" WHERE "id" = ${tradingDayId}::uuid FOR UPDATE`,
    );
  }
}
