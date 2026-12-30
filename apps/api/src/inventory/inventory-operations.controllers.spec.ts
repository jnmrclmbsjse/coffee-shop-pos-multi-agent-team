import 'reflect-metadata';
import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { Role } from '@coffee-shop/shared';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ROLES_KEY } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { TradingDayController } from '../trading-day/trading-day.controller';
import type { BuyListService } from './buy-list.service';
import { BuyListController } from './buy-list.controller';
import { RestockController } from './restock.controller';
import type { RestockService } from './restock.service';
import { StockCountsController } from './stock-counts.controller';
import { StockMovementsController } from './stock-movements.controller';

describe('staff inventory operation controllers', () => {
  const controllers = [
    TradingDayController,
    StockCountsController,
    StockMovementsController,
    RestockController,
  ];

  it.each(controllers)(
    '%p allows admin and staff behind both auth guards',
    (controller) => {
      expect(Reflect.getMetadata(ROLES_KEY, controller)).toEqual([
        Role.ADMIN,
        Role.STAFF,
      ]);
      expect(Reflect.getMetadata(GUARDS_METADATA, controller)).toEqual([
        JwtAuthGuard,
        RolesGuard,
      ]);
    },
  );

  it('does not expose mutation handlers for counts or count lines', () => {
    expect(
      Object.getOwnPropertyNames(StockCountsController.prototype),
    ).toEqual(
      expect.arrayContaining([
        'constructor',
        'openingSheet',
        'closingSheet',
        'listActiveStaff',
        'submit',
      ]),
    );
    expect(
      Object.getOwnPropertyNames(StockCountsController.prototype),
    ).not.toEqual(expect.arrayContaining(['update', 'remove']));
  });

  it('does not expose update or delete handlers for movements', () => {
    expect(
      Object.getOwnPropertyNames(StockMovementsController.prototype),
    ).not.toEqual(expect.arrayContaining(['update', 'remove']));
  });

  it.each([
    [
      'the history of deliveries',
      StockMovementsController,
      StockMovementsController.prototype.history,
    ],
    ['the Buy list', BuyListController, BuyListController.prototype.getBuyList],
  ])('refuses staff on %s, and lets the owner in', (_, controller, handler) => {
    const guard = new RolesGuard(new Reflector());
    const as = (role: Role) =>
      ({
        getHandler: () => handler,
        getClass: () => controller,
        switchToHttp: () => ({ getRequest: () => ({ user: { role } }) }),
      }) as unknown as ExecutionContext;

    expect(() => guard.canActivate(as(Role.STAFF))).toThrow(ForbiddenException);
    expect(guard.canActivate(as(Role.ADMIN))).toBe(true);
  });

  it('asks for the hidden numbers of cups on the Buy list only', () => {
    const service = { getStatus: jest.fn(), getBuyList: jest.fn() };
    const buyList = { getBuyList: jest.fn() };

    void new RestockController(service as unknown as RestockService).getStatus();
    expect(service.getBuyList).not.toHaveBeenCalled();
    void new BuyListController(buyList as unknown as BuyListService).getBuyList();
    expect(buyList.getBuyList).toHaveBeenCalledTimes(1);
    expect(service.getStatus).toHaveBeenCalledTimes(1);
  });
});
