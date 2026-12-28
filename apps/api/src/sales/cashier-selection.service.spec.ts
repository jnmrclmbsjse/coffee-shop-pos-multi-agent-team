import type { PrismaService } from '../prisma/prisma.service';
import { pinMark } from '../auth/credentials-mark';
import { CashierSelectionService } from './cashier-selection.service';

describe('CashierSelectionService', () => {
  const deviceId = 'till-1';
  const staffMemberId = '9e55c455-879c-4ea8-8365-433e0e2cf4a3';
  const selectedByUserId = '09571f7f-3bc4-4211-b22f-1f165323f9de';
  const selectedAt = new Date('2026-12-28T09:00:00Z');
  const before = new Date('2026-12-28T08:00:00Z');
  const after = new Date('2026-12-28T10:00:00Z');
  const locationId = '56fe72cc-5c03-466c-bd87-7c5d2d732bbe';

  function createService() {
    const prisma = {
      cashierSelection: {
        findFirst: jest.fn(),
        create: jest.fn().mockResolvedValue({ id: 'selection-id' }),
      },
      sale: { update: jest.fn() },
      saleLine: { update: jest.fn() },
    };

    return {
      prisma,
      service: new CashierSelectionService(
        prisma as unknown as PrismaService,
      ),
    };
  }

  it('reads the latest selection and resolves its roster identity', async () => {
    const { prisma, service } = createService();
    prisma.cashierSelection.findFirst.mockResolvedValue({
      selectedAt,
      pinMark: pinMark(null),
      staffMember: {
        id: staffMemberId,
        displayName: 'Alex Rivera',
        isActive: true,
        user: null,
      },
    });

    await expect(service.activeCashier(deviceId)).resolves.toEqual({
      id: staffMemberId,
      displayName: 'Alex Rivera',
    });
    expect(prisma.cashierSelection.findFirst).toHaveBeenCalledWith({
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
  });

  it.each([
    ['no history', null],
    ['latest row is cleared', { staffMember: null }],
  ])('returns null when %s', async (_case, latest) => {
    const { prisma, service } = createService();
    prisma.cashierSelection.findFirst.mockResolvedValue(latest);

    await expect(service.activeCashier(deviceId)).resolves.toBeNull();
  });

  it.each([
    ['the PIN is still the same', pinMark('pin'), { pinHash: 'pin', updatedAt: after }, true],
    ['the PIN was replaced', pinMark('pin'), { pinHash: 'new', updatedAt: after }, false],
    ['a first PIN was set', pinMark(null), { pinHash: 'new', updatedAt: after }, false],
    ['an account without a PIN was added', pinMark(null), { pinHash: null, updatedAt: after }, true],
    ['it is an older row and nothing changed', null, { pinHash: 'pin', updatedAt: before }, true],
    ['it is an older row and the account changed', null, { pinHash: 'new', updatedAt: after }, false],
    ['it is an older row for a person without an account', null, null, true],
  ])('when %s, tells whether the selection stands', async (_case, mark, user, stands) => {
    const { prisma, service } = createService();
    prisma.cashierSelection.findFirst.mockResolvedValue({
      selectedAt,
      pinMark: mark,
      staffMember: {
        id: staffMemberId,
        displayName: 'Alex Rivera',
        isActive: true,
        user,
      },
    });

    await expect(service.activeCashier(deviceId)).resolves.toEqual(
      stands ? { id: staffMemberId, displayName: 'Alex Rivera' } : null,
    );
  });

  it('does not attribute new orders to a deactivated selected cashier', async () => {
    const { prisma, service } = createService();
    prisma.cashierSelection.findFirst.mockResolvedValue({
      staffMember: {
        id: staffMemberId,
        displayName: 'Alex Rivera',
        isActive: false,
      },
    });

    await expect(service.activeCashier(deviceId)).resolves.toBeNull();
  });

  it('appends selections without rewriting selection or sale history', async () => {
    const { prisma, service } = createService();

    await service.appendSelection({
      deviceId,
      locationId,
      staffMemberId,
      selectedByUserId,
      pinMark: 'mark',
    });
    await service.appendSelection({
      deviceId,
      locationId,
      staffMemberId,
      selectedByUserId,
      pinMark: 'mark',
    });

    expect(prisma.cashierSelection.create).toHaveBeenCalledWith({
      data: {
        deviceId,
        locationId,
        staffMemberId,
        selectedByUserId,
        pinMark: 'mark',
      },
    });
    expect(prisma.cashierSelection.create).toHaveBeenCalledTimes(2);
    expect(prisma.sale.update).not.toHaveBeenCalled();
    expect(prisma.saleLine.update).not.toHaveBeenCalled();
  });
});
