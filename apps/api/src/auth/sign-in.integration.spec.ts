import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Role } from '@prisma/client';
import * as argon2 from 'argon2';
import { AppModule } from '../app.module';
import { configureApp } from '../configure-app';
import { PrismaService } from '../prisma/prisma.service';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

const PASSWORD = 'correct horse battery staple';
const PIN = '4821';
const CLOUDFRONT = '130.176.0.10';

describeWithDatabase('Signing in through the running API', () => {
  const tag = randomUUID().slice(0, 8);
  const originalEnvironment = { ...process.env };
  const userIds: string[] = [];
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let url: string;
  let passwordHash: string;
  let pinHash: string;
  let visitors = 0;

  beforeAll(async () => {
    process.env.JWT_SECRET = 'test-jwt-secret-with-at-least-32-characters';
    process.env.AUTH_THROTTLE_MAX_FAILURES = '5';
    prisma = new PrismaService({
      datasources: { db: { url: testDatabaseUrl } },
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({
      logger: false,
    });
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    const { port } = app.getHttpServer().address() as AddressInfo;
    url = `http://127.0.0.1:${port}`;
    [passwordHash, pinHash] = await Promise.all([
      argon2.hash(PASSWORD),
      argon2.hash(PIN),
    ]);
  });

  afterAll(async () => {
    await prisma.cashierSelection.deleteMany({
      where: { selectedByUserId: { in: userIds } },
    });
    await prisma.staffMember.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
    process.env = originalEnvironment;
  });

  async function account(role: Role, name: string) {
    const user = await prisma.user.create({
      data: {
        username: `${name}_${tag}`,
        displayName: `${name} ${tag}`,
        passwordHash,
        pinHash: role === Role.STAFF ? pinHash : null,
        role,
        ...(role === Role.STAFF
          ? { staffMember: { create: { displayName: `${name} ${tag}` } } }
          : {}),
      },
      include: { staffMember: true },
    });
    userIds.push(user.id);
    return user;
  }

  /** Sends what nginx would: the visitor's address, then CloudFront's. */
  function send(
    path: string,
    body: unknown,
    { from = newVisitor(), headers = {} as Record<string, string> } = {},
  ): Promise<Response> {
    return fetch(`${url}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': `${from}, ${CLOUDFRONT}`,
        ...headers,
      },
      body: JSON.stringify(body),
    });
  }

  function newVisitor(): string {
    visitors += 1;
    return `203.0.113.${visitors}`;
  }

  function cookieFrom(response: Response): string {
    return response.headers.get('set-cookie')!.split(';')[0]!;
  }

  function sessionStatus(cookie: string): Promise<number> {
    return fetch(`${url}/auth/session`, { headers: { cookie } }).then(
      (response) => response.status,
    );
  }

  it('stops an inactive person signing in and ends their open session', async () => {
    const user = await account(Role.STAFF, 'leaver');
    const password = { username: user.username, password: PASSWORD, deviceId: 'till' };
    const pin = { staffId: user.id, pin: PIN, deviceId: 'till' };
    const signedIn = await send('/auth/staff/login', password);
    expect(signedIn.status).toBe(201);
    const cookie = cookieFrom(signedIn);
    expect(await sessionStatus(cookie)).toBe(200);

    await prisma.staffMember.update({
      where: { id: user.staffMember!.id },
      data: { isActive: false },
    });

    expect(await sessionStatus(cookie)).toBe(401);
    expect((await send('/auth/staff/login', password)).status).toBe(401);
    expect((await send('/auth/staff/pin', pin)).status).toBe(401);

    await prisma.staffMember.update({
      where: { id: user.staffMember!.id },
      data: { isActive: true },
    });
    expect((await send('/auth/staff/pin', pin)).status).toBe(201);
  });

  it('ends a session when the account changes role', async () => {
    const user = await account(Role.ADMIN, 'promoted');
    const cookie = cookieFrom(
      await send('/auth/login', { username: user.username, password: PASSWORD }),
    );
    expect(await sessionStatus(cookie)).toBe(200);
    await prisma.user.update({
      where: { id: user.id },
      data: { role: Role.STAFF },
    });
    expect(await sessionStatus(cookie)).toBe(401);
  });

  it('matches usernames without case but takes % and _ literally', async () => {
    const user = await account(Role.ADMIN, 'owner');
    const signIn = (username: string) =>
      send('/auth/login', { username, password: PASSWORD });

    expect((await signIn(user.username.toUpperCase())).status).toBe(201);
    expect((await signIn(`owner%${tag}`)).status).toBe(401);
    expect((await signIn(user.username.replace('owner', 'o_ner'))).status).toBe(401);
  });

  it('checks only the allowed number of guesses sent at the same time', async () => {
    const user = await account(Role.ADMIN, 'parallel');
    const from = newVisitor();
    const replies = await Promise.all(
      Array.from({ length: 12 }, () =>
        send('/auth/login', { username: user.username, password: 'wrong' }, { from }),
      ),
    );
    const statuses = replies.map((reply) => reply.status);
    expect(statuses.filter((status) => status === 401)).toHaveLength(5);
    expect(statuses.filter((status) => status === 429)).toHaveLength(7);
  });

  it('keeps blocking a guesser who changes the device ID or invents an address', async () => {
    const user = await account(Role.STAFF, 'guessed');
    const from = newVisitor();
    const guess = (n: number, headers = {}) =>
      send(
        '/auth/staff/pin',
        { staffId: user.id, pin: '0000', deviceId: `device-${n}` },
        { from, headers },
      );

    for (let n = 0; n < 5; n += 1) expect((await guess(n)).status).toBe(401);
    expect((await guess(6)).status).toBe(429);
    // The proxies append to what the visitor sent, so an invented address
    // always comes first.
    expect(
      (
        await guess(7, {
          'X-Forwarded-For': `198.51.100.9, ${from}, ${CLOUDFRONT}`,
        })
      ).status,
    ).toBe(429);

    // Someone else at another address is not locked out.
    expect(
      (await send('/auth/staff/pin', { staffId: user.id, pin: PIN, deviceId: 'till' }))
        .status,
    ).toBe(201);
  });

  it('refuses a change sent from another website', async () => {
    const response = await send('/auth/logout', {}, {
      headers: { 'Sec-Fetch-Site': 'cross-site' },
    });
    expect(response.status).toBe(403);
    expect(
      (await send('/auth/logout', {}, { headers: { 'Sec-Fetch-Site': 'same-origin' } }))
        .status,
    ).toBe(204);
  });

  it('refuses to seed a live shop that already has accounts', async () => {
    const user = await account(Role.ADMIN, 'live');
    const seed = spawnSync(
      process.execPath,
      ['-r', 'ts-node/register', 'prisma/seed.ts'],
      {
        cwd: resolve(__dirname, '../..'),
        encoding: 'utf8',
        env: {
          ...process.env,
          NODE_ENV: 'production',
          DATABASE_URL: testDatabaseUrl,
          SEED_ADMIN_USERNAME: user.username,
          SEED_ADMIN_DISPLAY_NAME: 'Replaced',
          SEED_ADMIN_PASSWORD: 'replaced',
          SEED_STAFF_USERNAME: `seeded_${tag}`,
          SEED_STAFF_DISPLAY_NAME: `Seeded ${tag}`,
          SEED_STAFF_PASSWORD: 'replaced',
          SEED_STAFF_PIN: '1111',
        },
      },
    );

    expect(seed.status).toBe(1);
    expect(seed.stderr).toContain('This database already has accounts');
    expect(
      await prisma.user.findUniqueOrThrow({ where: { id: user.id } }),
    ).toMatchObject({ displayName: user.displayName, passwordHash });
  }, 60_000);
});
