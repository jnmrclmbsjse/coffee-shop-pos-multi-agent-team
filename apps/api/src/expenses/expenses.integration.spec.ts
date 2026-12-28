import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { DayType, Role, TradingDayStatus } from '@prisma/client';
import * as argon2 from 'argon2';
import { AppModule } from '../app.module';
import { configureApp } from '../configure-app';
import { PrismaService } from '../prisma/prisma.service';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

const PASSWORD = 'correct horse battery staple';
const DATE = '2095-05-02';
const MOVEMENTS = '/trading-day/cash-movements';

interface Reply {
  status: number;
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}

describeWithDatabase('Expense categories through the running API', () => {
  const originalEnvironment = { ...process.env };
  const tag = randomUUID().slice(0, 8);
  const userIds = { owner: randomUUID(), staff: randomUUID() };
  const mayaId = randomUUID();
  const brunoId = randomUUID();
  const dayId = randomUUID();
  const plainId = randomUUID();
  const hiddenId = randomUUID();
  const otherId = randomUUID();
  const salaryId = randomUUID();
  const name = (word: string) => `${word} ${tag}`;
  const cookies: Record<string, string> = {};
  const usedIds: string[] = [];
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let url: string;

  beforeAll(async () => {
    process.env.JWT_SECRET = 'test-jwt-secret-with-at-least-32-characters';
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
    url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;

    const passwordHash = await argon2.hash(PASSWORD);
    await prisma.user.createMany({
      data: [
        {
          id: userIds.owner,
          username: `expense_owner_${tag}`,
          displayName: `Expense owner ${tag}`,
          passwordHash,
          role: Role.ADMIN,
        },
        {
          id: userIds.staff,
          username: `expense_staff_${tag}`,
          displayName: `Expense staff ${tag}`,
          passwordHash,
          role: Role.STAFF,
        },
      ],
    });
    await prisma.staffMember.createMany({
      data: [
        { id: mayaId, displayName: 'Maya' },
        { id: brunoId, displayName: 'Bruno', userId: userIds.staff },
      ],
    });
    await prisma.tradingDay.create({
      data: {
        id: dayId,
        businessDate: new Date(`${DATE}T00:00:00.000Z`),
        status: TradingDayStatus.OPEN,
        dayType: DayType.NORMAL,
        // The newest open day is the current one.
        openedAt: new Date(`${DATE}T00:00:00.000Z`),
        openingFloatCents: 0,
        openedByStaffMemberId: mayaId,
      },
    });
    for (const [role, login] of [
      ['owner', '/auth/login'],
      ['staff', '/auth/staff/login'],
    ] as const) {
      const signedIn = await fetch(`${url}${login}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: `expense_${role}_${tag}`,
          password: PASSWORD,
          ...(role === 'staff' ? { deviceId: `expense-${tag}` } : {}),
        }),
      });
      expect(signedIn.status).toBe(201);
      cookies[role] = signedIn.headers.getSetCookie()[0]!.split(';')[0]!;
    }
  });

  beforeEach(async () => {
    await prisma.expenseCategory.createMany({
      data: [
        { id: plainId, name: name('Plain'), sortWeight: 1_001 },
        {
          id: hiddenId,
          name: name('Hidden'),
          sortWeight: 1_002,
          isHidden: true,
        },
        {
          id: otherId,
          name: name('Other'),
          sortWeight: 1_003,
          needsDescription: true,
        },
        {
          id: salaryId,
          name: name('Salary'),
          sortWeight: 1_004,
          needsStaffName: true,
        },
      ],
    });
  });

  afterEach(async () => {
    // Corrections first, because they point at the entry they correct.
    for (;;) {
      const { count } = await prisma.cashMovement.deleteMany({
        where: { tradingDayId: dayId, amendedBy: { is: null } },
      });
      if (count === 0) break;
    }
    const ours = { name: { endsWith: tag } };
    await prisma.expenseReadyAmount.deleteMany({
      where: { expenseCategory: ours },
    });
    await prisma.expenseCategory.deleteMany({ where: ours });
    await prisma.staffMember.update({
      where: { id: mayaId },
      data: { isActive: true, displayName: 'Maya' },
    });
  });

  afterAll(async () => {
    await prisma.clientRequest.deleteMany({ where: { id: { in: usedIds } } });
    await prisma.tradingDay.deleteMany({ where: { id: dayId } });
    await prisma.cashierSelection.deleteMany({
      where: { staffMemberId: { in: [mayaId, brunoId] } },
    });
    await prisma.staffMember.deleteMany({
      where: { id: { in: [mayaId, brunoId] } },
    });
    await prisma.user.deleteMany({
      where: { id: { in: Object.values(userIds) } },
    });
    await app.close();
    process.env = originalEnvironment;
  });

  async function send(
    method: string,
    route: string,
    body?: unknown,
    role: 'owner' | 'staff' = 'owner',
  ): Promise<Reply> {
    const response = await fetch(`${url}${route}`, {
      method,
      headers: { 'Content-Type': 'application/json', cookie: cookies[role]! },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  }

  const expense = (values: Record<string, unknown>) => ({
    clientGeneratedId: randomUUID(),
    kind: 'EXPENSE',
    amountCents: 5_000,
    expenseCategoryId: plainId,
    ...values,
  });
  const record = (values: Record<string, unknown>) =>
    send('POST', MOVEMENTS, expense(values), 'staff');
  const correct = (id: string, values: Record<string, unknown>) =>
    send('POST', `${MOVEMENTS}/${id}/amendments`, expense(values), 'staff');
  const savedCount = () =>
    prisma.cashMovement.count({ where: { tradingDayId: dayId } });
  const refusal = (reason: string) => ({
    status: 400,
    body: expect.objectContaining({
      reason,
      message: expect.stringMatching(/^Not saved\. /),
    }),
  });
  const newId = () => {
    const id = randomUUID();
    usedIds.push(id);
    return id;
  };

  it('Expense_AfterMigration_HasTheStartingButtonsAndNoAmounts', async () => {
    // From the file, because a shared test database can hold later changes.
    const migration = readFileSync(
      path.join(
        __dirname,
        '../../prisma/migrations/20261228060000_add_expense_categories/migration.sql',
      ),
      'utf8',
    );
    const rows = [
      ...migration.matchAll(
        /\(gen_random_uuid\(\), '([^']+)', (\d+), (true|false), (true|false)/g,
      ),
    ].map(([, label, order, person, words]) => [label, order, person, words]);
    expect(rows).toEqual([
      ['Ice', '1', 'false', 'false'],
      ['Helper pay', '2', 'false', 'false'],
      ['Yakult', '3', 'false', 'false'],
      ['Water', '4', 'false', 'false'],
      ['Transport', '5', 'false', 'false'],
      ['Supplies', '6', 'false', 'false'],
      ['Utilities', '7', 'false', 'false'],
      ['Rent', '8', 'false', 'false'],
      ['Salary', '9', 'true', 'false'],
      ['Other', '10', 'false', 'true'],
    ]);
    expect(migration).not.toMatch(/INSERT INTO "expense_ready_amounts"/);
    const stored = await prisma.expenseCategory.findMany({
      where: { name: { in: rows.map(([label]) => label!) } },
    });
    expect(stored).toHaveLength(10);
  });

  describe('Expense_WithoutCategory_IsRefused', () => {
    it('for a new expense, in words that a page from before the release can show', async () => {
      for (const typed of [undefined, null, 'Supplies']) {
        const reply = await record({
          expenseCategoryId: undefined,
          description: 'Ice',
          ...(typed === undefined ? {} : { category: typed }),
        });
        expect(reply).toEqual(refusal('EXPENSE_CATEGORY_REQUIRED'));
        // That page puts a message beside a field by the words in it.
        expect(reply.body.message).toContain('category');
        expect(reply.body.message).toMatch(/Reload the page/);
        expect(reply.body.message).not.toMatch(/description|amountCents/);
      }
      expect(await savedCount()).toBe(0);
    });

    it('for a corrected expense, also when the entry had a category', async () => {
      const saved = await record({});
      expect(
        await correct(saved.body.id, {
          expenseCategoryId: null,
          description: 'Ice',
        }),
      ).toEqual(refusal('EXPENSE_CATEGORY_REQUIRED'));
      const drawer = await send(
        'POST',
        MOVEMENTS,
        {
          clientGeneratedId: randomUUID(),
          kind: 'CASH_OUT',
          amountCents: 100,
          description: 'Typed as cash out',
        },
        'staff',
      );
      expect(
        await correct(drawer.body.id, {
          expenseCategoryId: undefined,
          description: 'Ice',
        }),
      ).toEqual(refusal('EXPENSE_CATEGORY_REQUIRED'));
      expect(await savedCount()).toBe(2);
    });

    it('for a hidden or unknown category', async () => {
      for (const expenseCategoryId of [hiddenId, randomUUID()]) {
        expect(await record({ expenseCategoryId })).toEqual(
          refusal('EXPENSE_CATEGORY_NOT_AVAILABLE'),
        );
      }
      const saved = await record({});
      expect(
        await correct(saved.body.id, { expenseCategoryId: hiddenId }),
      ).toEqual(refusal('EXPENSE_CATEGORY_NOT_AVAILABLE'));
      expect(await savedCount()).toBe(1);
    });

    it('for "Other" without words', async () => {
      for (const description of [undefined, null, '', '   ']) {
        expect(
          await record({ expenseCategoryId: otherId, description }),
        ).toEqual(
          description === undefined || description === null
            ? refusal('EXPENSE_DESCRIPTION_REQUIRED')
            : expect.objectContaining({ status: 400 }),
        );
      }
      expect(await savedCount()).toBe(0);
      const saved = await record({
        expenseCategoryId: otherId,
        description: ' Light bulb ',
      });
      expect(saved).toMatchObject({
        status: 201,
        body: { category: name('Other'), description: 'Light bulb' },
      });
      expect(
        await correct(saved.body.id, { expenseCategoryId: otherId }),
      ).toEqual(refusal('EXPENSE_DESCRIPTION_REQUIRED'));
    });
  });

  it('Expense_OldPageRepeatsSavedEntry_GetsThatEntryBack', async () => {
    const id = randomUUID();
    await prisma.cashMovement.create({
      data: {
        id,
        tradingDayId: dayId,
        kind: 'EXPENSE',
        amountCents: 700,
        description: 'Ice',
        category: 'Supplies',
      },
    });
    expect(
      await record({
        clientGeneratedId: id,
        expenseCategoryId: undefined,
        amountCents: 700,
        description: 'Ice',
        category: 'Supplies',
      }),
    ).toMatchObject({ status: 201, body: { id, category: 'Supplies' } });
    expect(await savedCount()).toBe(1);
  });

  it('Expense_Salary_NeedsAnActiveStaffMemberAndKeepsTheName', async () => {
    const salary = { expenseCategoryId: salaryId };
    expect(await record(salary)).toEqual(refusal('EXPENSE_STAFF_REQUIRED'));
    expect(await record({ salaryStaffMemberId: mayaId })).toEqual(
      refusal('EXPENSE_STAFF_NOT_ALLOWED'),
    );
    const request = {
      ...salary,
      clientGeneratedId: randomUUID(),
      salaryStaffMemberId: mayaId,
    };
    const saved = await record(request);
    expect(saved).toMatchObject({
      status: 201,
      body: { salaryStaffMemberId: mayaId, salaryStaffName: 'Maya' },
    });

    await prisma.staffMember.update({
      where: { id: mayaId },
      data: { isActive: false, displayName: 'Maya Renamed' },
    });
    expect(await record(request)).toEqual(saved);
    expect(await record({ ...salary, salaryStaffMemberId: mayaId })).toEqual(
      refusal('EXPENSE_STAFF_NOT_AVAILABLE'),
    );

    // Only the amount was wrong. She left, and the correction still names her.
    expect(await correct(saved.body.id, salary)).toEqual(
      refusal('EXPENSE_STAFF_REQUIRED'),
    );
    expect(
      await correct(saved.body.id, {
        ...salary,
        amountCents: 4_000,
        salaryStaffMemberId: mayaId,
      }),
    ).toMatchObject({
      status: 201,
      body: {
        amountCents: 4_000,
        expenseCategoryId: salaryId,
        salaryStaffMemberId: mayaId,
        salaryStaffName: 'Maya',
      },
    });
    const pay = { where: { staffMemberId: mayaId } };
    expect(await prisma.staffCompensationAdjustment.count(pay)).toBe(0);
    expect(await prisma.staffCompensationEntry.count(pay)).toBe(0);
  });

  it('Expense_CategoryHiddenAndRenamed_CorrectionStillKeepsIt', async () => {
    const saved = await record({});
    await send('PATCH', `/expense-categories/${plainId}`, {
      name: name('Renamed'),
      isHidden: true,
    });
    const correction = await correct(saved.body.id, { amountCents: 100 });
    expect(correction).toMatchObject({
      status: 201,
      body: { expenseCategoryId: plainId, category: name('Plain') },
    });
    expect(await correct(correction.body.id, { amountCents: 200 })).toMatchObject(
      { status: 201, body: { category: name('Plain') } },
    );
  });

  it('Expense_CorrectedToCashOut_LosesCategoryAndPerson', async () => {
    const saved = await record({
      expenseCategoryId: salaryId,
      salaryStaffMemberId: mayaId,
    });
    const cashOut = {
      kind: 'CASH_OUT',
      description: 'Bank run',
      expenseCategoryId: null,
    };
    for (const extra of [
      { expenseCategoryId: plainId },
      { salaryStaffMemberId: mayaId },
    ]) {
      expect(
        (await correct(saved.body.id, { ...cashOut, ...extra })).status,
      ).toBe(400);
    }
    expect(await correct(saved.body.id, cashOut)).toMatchObject({
      status: 201,
      body: {
        category: null,
        expenseCategoryId: null,
        salaryStaffMemberId: null,
        salaryStaffName: null,
      },
    });
  });

  it('Report_AfterRename_ShowsEachEntryUnderItsNameWhenSaved', async () => {
    await prisma.cashMovement.createMany({
      data: ['Typed long ago', null].map((category) => ({
        tradingDayId: dayId,
        kind: 'EXPENSE' as const,
        amountCents: 100,
        description: 'Before the buttons',
        category,
      })),
    });
    await record({ amountCents: 200 });
    await record({
      amountCents: 1_000,
      expenseCategoryId: salaryId,
      salaryStaffMemberId: mayaId,
    });
    await send('PATCH', `/expense-categories/${plainId}`, {
      name: name('Renamed'),
    });
    await record({ amountCents: 300 });

    const report = await send(
      'GET',
      `/reporting/expenses?from=${DATE}&to=${DATE}`,
    );
    expect(report.body.byCategory).toEqual([
      { category: name('Salary'), entryCount: 1, totalCents: 1_000 },
      { category: name('Renamed'), entryCount: 1, totalCents: 300 },
      { category: name('Plain'), entryCount: 1, totalCents: 200 },
      { category: 'Typed long ago', entryCount: 1, totalCents: 100 },
      { category: null, entryCount: 1, totalCents: 100 },
    ]);
    expect(report.body.totalCents).toBe(1_700);
    expect(
      report.body.items.map(
        (item: { salaryStaffName: string | null }) => item.salaryStaffName,
      ),
    ).toEqual(expect.arrayContaining(['Maya', null]));
  });

  describe('the owner edits the buttons', () => {
    const all = async (): Promise<
      Array<{ id: string; name: string; isHidden: boolean }>
    > => (await send('GET', '/expense-categories/all')).body;

    it('adds a button once, at the end, with its ready amounts', async () => {
      const request = {
        clientGeneratedId: newId(),
        name: `  ${name('Gas')}  `,
        readyAmounts: [
          { label: ' One tank ', amountCents: 9_000 },
          { label: '', amountCents: 4_500 },
        ],
      };
      const [first, second] = await Promise.all([
        send('POST', '/expense-categories', request),
        send('POST', '/expense-categories', request),
      ]);
      expect(first).toMatchObject({
        status: 201,
        body: {
          name: name('Gas'),
          isHidden: false,
          needsStaffName: false,
          needsDescription: false,
          readyAmounts: [
            { label: 'One tank', amountCents: 9_000 },
            { label: null, amountCents: 4_500 },
          ],
        },
      });
      expect(second).toEqual(first);
      expect((await all()).at(-1)!.id).toBe(first!.body.id);
      const { body } = await send('GET', '/expense-categories', undefined, 'staff');
      expect(body.at(-1).readyAmounts).toEqual(first!.body.readyAmounts);

      expect(
        await send('POST', '/expense-categories', {
          ...request,
          name: name('Fuel'),
        }),
      ).toMatchObject({
        status: 409,
        body: { reason: 'ALREADY_SAVED_DIFFERENTLY' },
      });
    });

    it('refuses a used name, in any letter case and for a hidden button', async () => {
      const taken = {
        status: 409,
        body: { reason: 'EXPENSE_CATEGORY_NAME_TAKEN' },
      };
      expect(
        await send('POST', '/expense-categories', {
          clientGeneratedId: newId(),
          name: name('hIDDEN'),
          readyAmounts: [],
        }),
      ).toMatchObject(taken);
      expect(
        await send('PATCH', `/expense-categories/${plainId}`, {
          name: name('HIDDEN'),
        }),
      ).toMatchObject(taken);
      expect(
        await send('PATCH', `/expense-categories/${plainId}`, {
          name: name('PLAIN'),
        }),
      ).toMatchObject({ status: 200, body: { name: name('PLAIN') } });
    });

    it('hides a used button from staff and shows it again', async () => {
      await record({});
      const staffSees = async () =>
        (
          await send('GET', '/expense-categories', undefined, 'staff')
        ).body.some(({ id }: { id: string }) => id === plainId);
      expect(await staffSees()).toBe(true);
      await send('PATCH', `/expense-categories/${plainId}`, { isHidden: true });
      expect(await staffSees()).toBe(false);
      expect((await all()).find(({ id }) => id === plainId)!.isHidden).toBe(
        true,
      );
      await send('PATCH', `/expense-categories/${plainId}`, { isHidden: false });
      expect(await staffSees()).toBe(true);
    });

    it('changes only what was sent, and replaces the whole list of amounts', async () => {
      const patch = (body: unknown) =>
        send('PATCH', `/expense-categories/${plainId}`, body);
      const first = await patch({
        readyAmounts: [
          { label: 'Morning', amountCents: 100 },
          { label: 'Both', amountCents: 200 },
        ],
      });
      expect(first).toMatchObject({
        status: 200,
        body: { readyAmounts: [{ label: 'Morning' }, { label: 'Both' }] },
      });
      expect((await patch({ isHidden: true })).body).toMatchObject({
        name: name('Plain'),
        readyAmounts: [{ amountCents: 100 }, { amountCents: 200 }],
      });
      expect(
        (await patch({ readyAmounts: [{ label: null, amountCents: 300 }] })).body,
      ).toMatchObject({
        isHidden: true,
        readyAmounts: [{ label: null, amountCents: 300 }],
      });
      for (const wrong of [
        { readyAmounts: [{ label: null, amountCents: 0 }] },
        { readyAmounts: [{ label: null, amountCents: 1.5 }] },
        { readyAmounts: Array(7).fill({ label: null, amountCents: 1 }) },
        { name: '  ' },
        { name: null },
        { name: 'x'.repeat(41) },
        { isHidden: null },
        { needsStaffName: true },
      ]) {
        expect((await patch(wrong)).status).toBe(400);
      }
      expect(
        (
          await send('PATCH', `/expense-categories/${randomUUID()}`, {
            isHidden: true,
          })
        ).status,
      ).toBe(404);
    });

    it('saves a new order, and refuses a list that is not complete', async () => {
      const before = (await all()).map(({ id }) => id);
      const turned = [...before].reverse();
      const reply = await send('PUT', '/expense-categories/order', {
        ids: turned,
      });
      expect(reply.status).toBe(200);
      expect(reply.body.map(({ id }: { id: string }) => id)).toEqual(turned);
      expect(
        await send('PUT', '/expense-categories/order', {
          ids: before.slice(1),
        }),
      ).toMatchObject({
        status: 409,
        body: { reason: 'EXPENSE_CATEGORIES_CHANGED' },
      });
      expect((await all()).map(({ id }) => id)).toEqual(turned);
      await send('PUT', '/expense-categories/order', { ids: before });
    });

    it('keeps one complete order when opposite orders arrive at once', async () => {
      const before = (await all()).map(({ id }) => id);
      const turned = [...before].reverse();
      const replies = await Promise.all(
        Array.from({ length: 4 }, (_, index) =>
          send('PUT', '/expense-categories/order', {
            ids: index % 2 ? before : turned,
          }),
        ),
      );
      expect(replies.map(({ status }) => status)).toEqual(Array(4).fill(200));
      expect([before, turned]).toContainEqual(
        (await all()).map(({ id }) => id),
      );
      await send('PUT', '/expense-categories/order', { ids: before });
    });

    it('refuses a character that the database cannot store', async () => {
      const readyAmounts = [{ label: 'a\0b', amountCents: 100 }];
      for (const body of [{ name: 'a\0b' }, { readyAmounts }]) {
        expect(
          (await send('PATCH', `/expense-categories/${plainId}`, body)).status,
        ).toBe(400);
      }
    });

    it('Access_StaffRole_IsRefusedOnEveryOwnerRoute', async () => {
      for (const [method, route, body] of [
        ['GET', '/expense-categories/all', undefined],
        ['POST', '/expense-categories', {}],
        ['PUT', '/expense-categories/order', {}],
        ['PATCH', `/expense-categories/${plainId}`, {}],
      ] as const) {
        expect((await send(method, route, body, 'staff')).status).toBe(403);
      }
      expect(
        (await send('DELETE', `/expense-categories/${plainId}`)).status,
      ).toBe(404);
    });
  });

  describe('Constraint_InvalidRow_IsRefusedByDatabase', () => {
    const row = {
      tradingDayId: dayId,
      kind: 'EXPENSE' as const,
      amountCents: 100,
      description: '',
    };
    it.each([
      [
        'a category on cash that is not an expense',
        {
          kind: 'CASH_OUT' as const,
          expenseCategoryId: plainId,
          expenseCategoryNameSnapshot: 'Ice',
        },
      ],
      ['a category without its name', { expenseCategoryId: plainId }],
      ['a category name without its link', { expenseCategoryNameSnapshot: 'Ice' }],
      [
        'a person without a category',
        { salaryStaffMemberId: mayaId, salaryStaffNameSnapshot: 'Maya' },
      ],
      [
        'a person without a name',
        {
          expenseCategoryId: plainId,
          expenseCategoryNameSnapshot: 'Ice',
          salaryStaffMemberId: mayaId,
        },
      ],
    ])('%s', async (_name, values) => {
      await expect(
        prisma.cashMovement.create({ data: { ...row, ...values } }),
      ).rejects.toThrow(/cash_movements_(expense_category|salary_staff)_check/);
    });

    it('a ready amount of zero, and a button name of spaces', async () => {
      await expect(
        prisma.expenseReadyAmount.create({
          data: { expenseCategoryId: plainId, amountCents: 0, sortWeight: 1 },
        }),
      ).rejects.toThrow(/expense_ready_amounts_amount_cents_check/);
      await expect(
        prisma.expenseCategory.create({ data: { name: ' ', sortWeight: 1 } }),
      ).rejects.toThrow(/expense_categories_name_check/);
    });

    it('deleting a used category', async () => {
      await record({});
      await expect(
        prisma.expenseCategory.delete({ where: { id: plainId } }),
      ).rejects.toMatchObject({ code: 'P2003' });
    });
  });
});
