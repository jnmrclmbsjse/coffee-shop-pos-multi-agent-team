import { Injectable } from '@nestjs/common';
import type { ActiveCashier } from '@coffee-shop/shared';
import type { Prisma } from '@prisma/client';
import { pinMark } from '../auth/credentials-mark';
import { PrismaService } from '../prisma/prisma.service';

export interface AppendCashierSelectionInput {
  deviceId: string;
  locationId: string | null;
  staffMemberId: string | null;
  selectedByUserId: string;
  /** The mark of the PIN the person had then. Null when the choice is cleared. */
  pinMark: string | null;
}

@Injectable()
export class CashierSelectionService {
  constructor(private readonly prisma: PrismaService) {}

  async activeCashier(
    deviceId: string,
    client: PrismaService | Prisma.TransactionClient = this.prisma,
  ): Promise<ActiveCashier | null> {
    const latest = await client.cashierSelection.findFirst({
      where: { deviceId },
      select: {
        selectedAt: true,
        pinMark: true,
        staffMember: {
          select: {
            id: true,
            displayName: true,
            isActive: true,
            user: { select: { pinHash: true, updatedAt: true } },
          },
        },
      },
      orderBy: [{ selectedAt: 'desc' }, { id: 'desc' }],
    });

    if (!latest?.staffMember?.isActive) return null;

    // A new PIN must be entered before the person is the cashier again. A
    // selection from before the mark was kept stands until the account changes.
    const { user } = latest.staffMember;
    const samePin =
      latest.pinMark === null
        ? user === null || user.updatedAt <= latest.selectedAt
        : latest.pinMark === pinMark(user?.pinHash);
    if (!samePin) return null;

    return {
      id: latest.staffMember.id,
      displayName: latest.staffMember.displayName,
    };
  }

  async appendSelection(input: AppendCashierSelectionInput): Promise<void> {
    await this.prisma.cashierSelection.create({ data: input });
  }
}
