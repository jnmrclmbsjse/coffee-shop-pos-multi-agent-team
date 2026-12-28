import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { text } from 'node:stream/consumers';
import { JwtService } from '@nestjs/jwt';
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
    [passwordHash, pinHash] = await Promise.all([
      argon2.hash(PASSWORD),
      argon2.hash(PIN),
    ]);
    await startApi();
  });

  async function startApi(): Promise<void> {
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
    // runScript blocks this process for seconds. The server would then drop an
    // idle connection just as the next request uses it (ECONNRESET).
    app.getHttpServer().keepAliveTimeout = 0;
    await app.listen(0, '127.0.0.1');
    const { port } = app.getHttpServer().address() as AddressInfo;
    url = `http://127.0.0.1:${port}`;
  }

  afterAll(async () => {
    await prisma.cashierSelection.deleteMany({
      where: { selectedByUserId: { in: userIds } },
    });
    await prisma.staffMember.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({
      where: { OR: [{ id: { in: userIds } }, { username: { contains: tag } }] },
    });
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
    {
      from = newVisitor(),
      headers = {} as Record<string, string>,
      method = 'POST',
    } = {},
  ): Promise<Response> {
    return fetch(`${url}${path}`, {
      method,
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
    return `203.0.${113 + Math.floor(visitors / 250)}.${visitors % 250}`;
  }

  function cookieFrom(response: Response, name = 'ucm_admin_session'): string {
    return response.headers
      .getSetCookie()
      .map((cookie) => cookie.split(';')[0]!)
      .find((cookie) => cookie.startsWith(`${name}=`))!;
  }

  /** Must not block: the API under test runs in this process. */
  async function runScript(
    script: string,
    { args = [] as string[], input = '', env = {} as NodeJS.ProcessEnv } = {},
  ) {
    const child = spawn(
      process.execPath,
      ['-r', 'ts-node/register', script, ...args],
      {
        cwd: resolve(__dirname, '../..'),
        env: { ...process.env, DATABASE_URL: testDatabaseUrl, ...env },
      },
    );
    child.stdin.end(input);
    const [stdout, stderr, [status]] = await Promise.all([
      text(child.stdout),
      text(child.stderr),
      once(child, 'close') as Promise<[number | null]>,
    ]);
    return { status, stdout, stderr };
  }

  function sessionStatus(cookie: string): Promise<number> {
    return fetch(`${url}/auth/session`, { headers: { cookie } }).then(
      (response) => response.status,
    );
  }

  async function signInStaff(
    user: { username: string },
    deviceId: string,
    password = PASSWORD,
  ): Promise<string> {
    const response = await send('/auth/staff/login', {
      username: user.username,
      password,
      deviceId,
    });
    expect(response.status).toBe(201);
    return cookieFrom(response);
  }

  async function signInAdmin(user: { username: string }): Promise<string> {
    const response = await send('/auth/login', {
      username: user.username,
      password: PASSWORD,
    });
    expect(response.status).toBe(201);
    return cookieFrom(response);
  }

  async function replaceCredentials(
    adminCookie: string,
    user: { staffMember: { id: string } | null },
    change: { password?: string; pin?: string },
  ): Promise<void> {
    const response = await send(
      `/staff/${user.staffMember!.id}/account/credentials`,
      change,
      { method: 'PATCH', headers: { cookie: adminCookie } },
    );
    expect(response.status).toBe(200);
  }

  async function activeCashierId(
    cookie: string,
    deviceId: string,
  ): Promise<string | null> {
    const response = await fetch(
      `${url}/sales/active-cashier?deviceId=${deviceId}`,
      { headers: { cookie } },
    );
    expect(response.status).toBe(200);
    const { cashier } = (await response.json()) as {
      cashier: { id: string } | null;
    };
    return cashier?.id ?? null;
  }

  /** What a till holds that signed in before tokens carried the mark. */
  function olderCookie(
    user: { id: string; username: string; role: Role },
    signedInAt = new Date(),
  ): Promise<string> {
    return app
      .get(JwtService, { strict: false })
      .signAsync({
        sub: user.id,
        username: user.username,
        role: user.role,
        iat: Math.floor(signedInAt.getTime() / 1000),
      })
      .then((token) => `ucm_admin_session=${token}`);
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

  it.each<[string, { password?: string; pin?: string }]>([
    ['password', { password: 'another password' }],
    ['PIN', { pin: '7305' }],
  ])(
    'signs out every till of an account whose %s is replaced, and nobody else',
    async (kind, change) => {
      const name = kind.toLowerCase();
      const manager = await signInAdmin(await account(Role.ADMIN, `boss_${name}`));
      const user = await account(Role.STAFF, `changed_${name}`);
      const tills = [await signInStaff(user, 'one'), await signInStaff(user, 'two')];
      const colleague = await signInStaff(
        await account(Role.STAFF, `colleague_${name}`),
        'three',
      );

      await replaceCredentials(manager, user, change);

      for (const cookie of tills) {
        const ended = await fetch(`${url}/auth/session`, { headers: { cookie } });
        expect(ended.status).toBe(401);
        expect(await ended.json()).toMatchObject({
          statusCode: 401,
          reason: 'CREDENTIALS_CHANGED',
        });
      }
      expect(await sessionStatus(manager)).toBe(200);
      expect(await sessionStatus(colleague)).toBe(200);
      expect(
        await sessionStatus(await signInStaff(user, 'one', change.password)),
      ).toBe(200);
    },
  );

  it('keeps an older session until the password or PIN is replaced', async () => {
    const manager = await signInAdmin(await account(Role.ADMIN, 'older_boss'));
    const user = await account(Role.STAFF, 'older');
    const cookie = await olderCookie(user);
    expect(await sessionStatus(cookie)).toBe(200);

    await prisma.user.update({
      where: { id: user.id },
      data: { updatedAt: new Date(Date.now() - 60_000) },
    });
    const longOpen = await olderCookie(user, new Date(Date.now() - 30_000));
    expect(await sessionStatus(longOpen)).toBe(200);
    await replaceCredentials(manager, user, { pin: '7305' });
    expect(await sessionStatus(longOpen)).toBe(401);
  });

  it('asks a chosen cashier for the new PIN, without signing the till out', async () => {
    const manager = await signInAdmin(await account(Role.ADMIN, 'cashier_boss'));
    const till = await signInStaff(await account(Role.STAFF, 'host'), 'shared');
    const cashier = await account(Role.STAFF, 'cashier');
    const cashierId = cashier.staffMember!.id;
    const choose = (pin: string) =>
      send(
        '/sales/active-cashier',
        { deviceId: 'shared', staffMemberId: cashierId, pin },
        { headers: { cookie: till } },
      ).then((response) => response.status);

    expect(await choose(PIN)).toBe(201);
    await replaceCredentials(manager, cashier, { password: 'another password' });
    expect(await activeCashierId(till, 'shared')).toBe(cashierId);

    await replaceCredentials(manager, cashier, { pin: '7305' });
    expect(await activeCashierId(till, 'shared')).toBeNull();
    expect(await choose(PIN)).toBe(401);
    expect(await activeCashierId(till, 'shared')).toBeNull();
    expect(await choose('7305')).toBe(201);
    expect(await activeCashierId(till, 'shared')).toBe(cashierId);
  });

  it('keeps a cashier chosen before the PIN was recorded, until it is replaced', async () => {
    const manager = await signInAdmin(await account(Role.ADMIN, 'early_boss'));
    const host = await account(Role.STAFF, 'early_host');
    const till = await signInStaff(host, 'early');
    const cashier = await account(Role.STAFF, 'early_cashier');
    await prisma.cashierSelection.create({
      data: {
        deviceId: 'early',
        staffMemberId: cashier.staffMember!.id,
        selectedByUserId: host.id,
      },
    });
    expect(await activeCashierId(till, 'early')).toBe(cashier.staffMember!.id);

    await replaceCredentials(manager, cashier, { pin: '7305' });
    expect(await activeCashierId(till, 'early')).toBeNull();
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

  it('lets a till that has signed in before keep working through an attack, also after a restart', async () => {
    const user = await account(Role.STAFF, 'till');
    const shop = newVisitor();
    const pin = { staffId: user.id, pin: PIN, deviceId: 'till' };
    const till = {
      from: shop,
      headers: {
        cookie: cookieFrom(
          await send('/auth/staff/pin', pin, { from: shop }),
          'ucm_known_device',
        ),
      },
    };
    await app.close();
    await startApi();

    const wrong = { ...pin, pin: '0000' };
    for (let n = 0; n < 5; n += 1) {
      await send('/auth/staff/pin', wrong, { from: shop });
    }
    expect((await send('/auth/staff/pin', pin, { from: shop })).status).toBe(429);
    for (let n = 0; n < 45; n += 1) await send('/auth/staff/pin', wrong);
    expect((await send('/auth/staff/pin', pin)).status).toBe(429);

    expect((await send('/auth/staff/pin', pin, till)).status).toBe(201);

    // The marker helps only the account that signed in, and is not a session.
    const other = await account(Role.STAFF, 'other');
    const otherWrong = { ...wrong, staffId: other.id };
    for (let n = 0; n < 5; n += 1) {
      await send('/auth/staff/pin', otherWrong, { from: shop });
    }
    expect((await send('/auth/staff/pin', otherWrong, till)).status).toBe(429);
    const marker = till.headers.cookie.split('=')[1]!;
    expect(await sessionStatus(`ucm_admin_session=${marker}`)).toBe(401);
  }, 60_000);

  it('lets a person sign in at once after their PIN is replaced', async () => {
    const admin = await account(Role.ADMIN, 'manager');
    const user = await account(Role.STAFF, 'forgetful');
    const from = newVisitor();
    const tryPin = (pin: string, headers = {}) =>
      send(
        '/auth/staff/pin',
        { staffId: user.id, pin, deviceId: 'till' },
        { from, headers },
      );
    const oldMarker = {
      cookie: cookieFrom(await tryPin(PIN), 'ucm_known_device'),
    };
    for (let n = 0; n < 5; n += 1) await tryPin('0000');
    expect((await tryPin(PIN)).status).toBe(429);

    const cookie = cookieFrom(
      await send('/auth/login', { username: admin.username, password: PASSWORD }),
    );
    const replaced = await send(
      `/staff/${user.staffMember!.id}/account/credentials`,
      { pin: '7305' },
      { method: 'PATCH', headers: { cookie } },
    );
    expect(replaced.status).toBe(200);

    expect((await tryPin('7305')).status).toBe(201);

    // Browsers that knew the old PIN get no guesses of their own at the new one.
    for (let n = 0; n < 5; n += 1) await tryPin('0000');
    expect((await tryPin('0000', oldMarker)).status).toBe(429);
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
    const seed = await runScript('prisma/seed.ts', {
      env: {
        NODE_ENV: 'production',
        SEED_ADMIN_USERNAME: user.username,
        SEED_ADMIN_DISPLAY_NAME: 'Replaced',
        SEED_ADMIN_PASSWORD: 'replaced',
        SEED_STAFF_USERNAME: `seeded_${tag}`,
        SEED_STAFF_DISPLAY_NAME: `Seeded ${tag}`,
        SEED_STAFF_PASSWORD: 'replaced',
        SEED_STAFF_PIN: '1111',
      },
    });

    expect(seed.status).toBe(1);
    expect(seed.stderr).toContain('This database already has accounts');
    expect(
      await prisma.user.findUniqueOrThrow({ where: { id: user.id } }),
    ).toMatchObject({ displayName: user.displayName, passwordHash });
  }, 60_000);

  it('leaves nothing behind when seeding fails halfway', async () => {
    const seed = await runScript('prisma/seed.ts', {
      env: {
        SEED_ADMIN_USERNAME: `halfway_${tag}`,
        SEED_ADMIN_DISPLAY_NAME: 'Halfway',
        SEED_ADMIN_PASSWORD: PASSWORD,
        // Saved second, and too long for the index on usernames.
        SEED_STAFF_USERNAME: randomBytes(20_000).toString('base64'),
        SEED_STAFF_DISPLAY_NAME: `Halfway ${tag}`,
        SEED_STAFF_PASSWORD: PASSWORD,
        SEED_STAFF_PIN: '1111',
      },
    });

    expect(seed.status).toBe(1);
    expect(seed.stderr).toContain('index row');
    expect(
      await prisma.user.count({ where: { username: `halfway_${tag}` } }),
    ).toBe(0);
  }, 60_000);

  it('replaces a lost administrator password from the server', async () => {
    const admin = await account(Role.ADMIN, 'lost');
    const staff = await account(Role.STAFF, 'notadmin');
    const otherAdmin = await signInAdmin(await account(Role.ADMIN, 'untouched'));
    const reset = (username: string, password: string) =>
      runScript('src/reset-admin-password.ts', {
        args: [username],
        input: password,
      });
    const signIn = (password: string) =>
      send('/auth/login', { username: admin.username, password });

    const short = await reset(admin.username, 'too short');
    expect(short.status).toBe(1);
    expect(short.stderr).toContain('at least 12 characters');
    for (const username of [`nobody_${tag}`, staff.username]) {
      const unknown = await reset(username, 'a brand new password');
      expect(unknown.status).toBe(1);
      expect(unknown.stderr).toContain('There is no administrator');
    }
    const beforeReset = await signIn(PASSWORD);
    expect(beforeReset.status).toBe(201);

    const replaced = await reset(admin.username.toUpperCase(), 'a brand new password\n');
    expect(replaced.stderr).toBe('');
    expect(replaced.status).toBe(0);
    expect(replaced.stdout).not.toContain('a brand new password');

    expect(await sessionStatus(cookieFrom(beforeReset))).toBe(401);
    expect(await sessionStatus(otherAdmin)).toBe(200);
    expect((await signIn(PASSWORD)).status).toBe(401);
    expect((await signIn('a brand new password')).status).toBe(201);
    expect(
      await prisma.user.findUniqueOrThrow({ where: { id: staff.id } }),
    ).toMatchObject({ passwordHash });
  }, 60_000);
});
