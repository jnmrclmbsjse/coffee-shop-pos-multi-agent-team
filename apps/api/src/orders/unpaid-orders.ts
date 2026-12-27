import { OrderStatus, Prisma, SaleKind } from '@prisma/client';

/**
 * An order that still has to be paid or removed. The parked list and the
 * closing rule share this, so staff can always find what blocks a closing.
 */
export const unpaidOrderWhere = {
  kind: SaleKind.PURCHASE,
  status: OrderStatus.PARKED,
  corrections: { none: { kind: SaleKind.VOID } },
} satisfies Prisma.SaleWhereInput;
