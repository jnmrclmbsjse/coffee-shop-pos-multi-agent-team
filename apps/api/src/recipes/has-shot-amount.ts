import type { Prisma } from '@prisma/client';

/** Items that can give a drink the choice of shots. A cup or lid is no ingredient. */
export const HAS_SHOT_AMOUNT = {
  shotParts: { not: null },
  reconciled: false,
  cupProductVariants: { none: {} },
  lidProductVariants: { none: {} },
} satisfies Prisma.InventoryItemWhereInput;
