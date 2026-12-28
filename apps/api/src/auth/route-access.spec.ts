import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  MODULE_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { Role } from '@coffee-shop/shared';
import { AppModule } from '../app.module';
import { JwtAuthGuard } from './jwt-auth.guard';
import { ROLES_KEY } from './roles.decorator';
import { RolesGuard } from './roles.guard';

type Class = { new (...args: never[]): object; prototype: object };

async function controllersOf(
  imported: unknown,
  seen = new Set<unknown>(),
): Promise<Class[]> {
  const module = await imported;
  const target =
    typeof module === 'object' && module !== null && 'module' in module
      ? module.module
      : module;
  if (typeof target === 'object' && target !== null && 'forwardRef' in target) {
    return controllersOf((target as { forwardRef(): unknown }).forwardRef(), seen);
  }
  if (typeof target !== 'function') {
    throw new Error('This test cannot read one of the imported modules');
  }
  if (seen.has(target)) return [];
  seen.add(target);
  const read = (key: string) =>
    (Reflect.getMetadata(key, target) as unknown[] | undefined) ?? [];
  const controllers = [...(read(MODULE_METADATA.CONTROLLERS) as Class[])];
  for (const next of read(MODULE_METADATA.IMPORTS)) {
    controllers.push(...(await controllersOf(next, seen)));
  }
  return controllers;
}

function routesOf(controller: Class) {
  return Object.getOwnPropertyNames(controller.prototype).flatMap((name) => {
    const handler = (controller.prototype as Record<string, unknown>)[name];
    if (typeof handler !== 'function' || name === 'constructor') return [];
    const method = Reflect.getMetadata(METHOD_METADATA, handler) as
      | RequestMethod
      | undefined;
    if (method === undefined) return [];
    const path = [
      Reflect.getMetadata(PATH_METADATA, controller) as string,
      Reflect.getMetadata(PATH_METADATA, handler) as string,
    ]
      .join('/')
      .replace(/\/{2,}/g, '/')
      .replace(/(?<=.)\/$/, '')
      .replace(/^(?!\/)/, '/');
    const guards = [controller, handler].flatMap(
      (target) =>
        (Reflect.getMetadata(GUARDS_METADATA, target) as unknown[]) ?? [],
    );
    const roles = (Reflect.getMetadata(ROLES_KEY, handler) ??
      Reflect.getMetadata(ROLES_KEY, controller) ??
      []) as Role[];
    return [{ route: `${RequestMethod[method]} ${path}`, guards, roles }];
  });
}

/** Open to anyone, because no session exists yet or none is needed. */
const PUBLIC = [
  'GET /health',
  'POST /auth/login',
  'POST /auth/logout',
  'POST /auth/staff/login',
  'POST /auth/staff/pin',
];

/** What a till login may use. Everything else is for administrators only. */
const STAFF = [
  'DELETE /orders/:clientGeneratedId/lines/:lineId',
  'DELETE /sales/active-cashier',
  'GET /auth/session',
  'GET /catalog/categories',
  'GET /catalog/products',
  'GET /expense-categories',
  'GET /inventory/counts/closing-sheet',
  'GET /inventory/counts/opening-sheet',
  'GET /inventory/counts/staff',
  'GET /inventory/movements',
  'GET /inventory/restock',
  'GET /orders/:clientGeneratedId',
  'GET /orders/parked',
  'GET /reporting/staff-order-ledger/:businessDayId',
  'GET /sales/active-cashier',
  'GET /staff/selectable',
  'GET /trading-day',
  'GET /trading-day/current',
  'GET /trading-day/current/cash-movements',
  'GET /trading-day/current/closing-summary',
  'GET /trading-day/latest-closing',
  'PATCH /catalog/products/:id/availability',
  'PATCH /orders/:clientGeneratedId',
  'PATCH /orders/:clientGeneratedId/lines/:lineId',
  'POST /inventory/counts',
  'POST /inventory/counts/expected-amounts',
  'POST /inventory/movements',
  'POST /inventory/movements/:id/corrections',
  'POST /orders',
  'POST /orders/:clientGeneratedId/change-settlement',
  'POST /orders/:clientGeneratedId/complete',
  'POST /orders/:clientGeneratedId/lines',
  'POST /orders/:clientGeneratedId/lines/:lineId/decrement',
  'POST /orders/:clientGeneratedId/lines/:lineId/increment',
  'POST /orders/:clientGeneratedId/void',
  'POST /sales/active-cashier',
  'POST /trading-day/cash-movements',
  'POST /trading-day/cash-movements/:id/amendments',
  'POST /trading-day/close',
  'POST /trading-day/open',
];

describe('Route access', () => {
  let routes: ReturnType<typeof routesOf>;

  beforeAll(async () => {
    routes = (await controllersOf(AppModule)).flatMap(routesOf);
  });

  it('opens only the listed routes to visitors who are not signed in', () => {
    const open = routes
      .filter(
        ({ guards, roles }) =>
          !guards.includes(JwtAuthGuard) ||
          !guards.includes(RolesGuard) ||
          roles.length === 0,
      )
      .map(({ route }) => route);

    expect(open.sort()).toEqual(PUBLIC);
  });

  it('opens only the listed routes to staff', () => {
    const staff = routes
      .filter(({ roles }) => roles.includes(Role.STAFF))
      .map(({ route }) => route);

    expect(staff.sort()).toEqual(STAFF);
  });

  it('keeps salary from the drawer for administrators only', () => {
    expect(
      routes
        .filter(({ route }) => route.includes('/drawer-salaries'))
        .map(({ route, roles }) => [route, roles]),
    ).toEqual([
      ['GET /drawer-salaries', [Role.ADMIN]],
      ['POST /drawer-salaries/:id/confirm', [Role.ADMIN]],
      ['PUT /drawer-salaries/:id/answer', [Role.ADMIN]],
    ]);
  });

  it('keeps the history of deliveries for the owner', () => {
    const history = routes.find(
      ({ route }) => route === 'GET /inventory/movements/history',
    );

    expect(history?.roles).toEqual([Role.ADMIN]);
  });

  it('lets the owner read what staff see on Restock', () => {
    const restock = routes.filter(({ route }) =>
      route.includes(' /inventory/restock'),
    );

    expect(restock.map(({ route, roles }) => [route, [...roles].sort()])).toEqual([
      ['GET /inventory/restock', [Role.ADMIN, Role.STAFF].sort()],
    ]);
  });

  it("keeps the gaps in cups and lids for the owner, and lets staff ask for one count's number", () => {
    const rolesOf = (path: string) =>
      routes
        .filter(({ route }) => route.endsWith(path))
        .map(({ route, roles }) => [route, roles]);

    expect(rolesOf('/inventory/gaps')).toEqual([
      ['GET /inventory/gaps', [Role.ADMIN]],
    ]);
    expect(rolesOf('/expected-amounts')).toEqual([
      ['POST /inventory/counts/expected-amounts', [Role.ADMIN, Role.STAFF]],
    ]);
  });

  it('keeps the recipes for administrators', () => {
    expect(
      routes
        .filter(({ route }) => route.includes(' /recipes'))
        .map(({ route, roles }) => [route, roles]),
    ).toEqual([
      ['GET /recipes/ingredients', [Role.ADMIN]],
      ['GET /recipes/products', [Role.ADMIN]],
      ['GET /recipes/products/:productId', [Role.ADMIN]],
      ['POST /recipes/products/:productId', [Role.ADMIN]],
    ]);
  });

  it('keeps every owner alert for administrators', () => {
    expect(
      routes
        .filter(({ route }) => route.includes(' /alerts'))
        .map(({ route, roles }) => [route, roles]),
    ).toEqual([
      ['GET /alerts/cash', [Role.ADMIN]],
      ['GET /alerts/payday', [Role.ADMIN]],
      ['GET /alerts/salary', [Role.ADMIN]],
      ['GET /alerts/journal', [Role.ADMIN]],
    ]);
  });
});
