import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { AppModule } from './app.module';
import { PrismaService } from './prisma/prisma.service';

// Starts the whole API, which can take a while on a busy machine.
jest.setTimeout(60_000);

interface Layer {
  route?: { path: string; methods: Record<string, boolean> };
}

/**
 * Reads the addresses that the running API answers, so a new edit or delete is
 * found whatever its handler is called and whichever controller it is in.
 */
describe('Records that are corrected, never edited or deleted', () => {
  const originalEnvironment = { ...process.env };
  let app: NestExpressApplication;
  let routes: string[];

  beforeAll(async () => {
    process.env.JWT_SECRET = 'test-jwt-secret-with-at-least-32-characters';
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue({})
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({
      logger: false,
    });
    await app.init();
    const { router } = app.getHttpAdapter().getInstance() as {
      router: { stack: Layer[] };
    };
    routes = router.stack.flatMap(({ route }) =>
      route
        ? Object.keys(route.methods).map(
            (method) => `${method.toUpperCase()} ${route.path}`,
          )
        : [],
    );
  });

  afterAll(async () => {
    await app.close();
    process.env = originalEnvironment;
  });

  /** Everything under an address that is not a read or a new record. */
  const changesUnder = (address: string) =>
    routes.filter(
      (route) =>
        !/^(GET|HEAD|POST) /.test(route) &&
        ` ${route.split(' ')[1]}/`.startsWith(` ${address}/`),
    );

  it('reads the routes of the running API', () => {
    expect(routes).toEqual(
      expect.arrayContaining([
        'POST /inventory/counts',
        'POST /inventory/movements',
        'POST /trading-day/close',
        'POST /orders/:clientGeneratedId/void',
      ]),
    );
  });

  it.each(['/inventory/counts', '/inventory/movements', '/trading-day'])(
    'offers no edit or delete under %s',
    (address) => {
      expect(changesUnder(address)).toEqual([]);
    },
  );

  it('changes an order only in the ways a parked order allows', () => {
    expect(changesUnder('/orders').sort()).toEqual([
      'DELETE /orders/:clientGeneratedId/lines/:lineId',
      'PATCH /orders/:clientGeneratedId',
      'PATCH /orders/:clientGeneratedId/lines/:lineId',
    ]);
  });

  it('only reads in the reports', () => {
    expect(
      routes.filter(
        (route) => / \/reporting(\/|$)/.test(route) && !route.startsWith('GET '),
      ),
    ).toEqual([]);
  });

  it('deactivates a staff member and never deletes one', () => {
    expect(
      routes.filter((route) => /^(DELETE|_ALL) \/staff(\/|$)/.test(route)),
    ).toEqual([]);
  });
});
