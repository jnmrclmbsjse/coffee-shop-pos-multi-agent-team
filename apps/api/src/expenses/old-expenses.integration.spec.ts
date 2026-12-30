import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { DayType, Prisma, Role, TradingDayStatus } from '@prisma/client';
import {
  MOST_OLD_EXPENSE_CHOICES,
  type OldExpenseList,
  type OldExpenseWording,
} from '@coffee-shop/shared';
import * as argon2 from 'argon2';
import { AppModule } from '../app.module';
import { configureApp } from '../configure-app';
import { PrismaService } from '../prisma/prisma.service';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

const PASSWORD = 'correct horse battery staple';
/** Three closed days, then the open one. */
const DATES = ['2092-07-01', '2092-07-02', '2092-07-03', '2092-07-04'] as const;
const OPEN_DATE = DATES[3];
const ALL_DATES = `from=${DATES[0]}&to=${OPEN_DATE}`;
const MOVEMENTS = '/trading-day/cash-movements';
const PAY = 300_000;

interface Reply {
  status: number;
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}
type Row = Record<string, unknown> & { id: string };

const ADDED = [
  'expense_category_id',
  'expense_category_name_snapshot',
  'category_added_at',
  'category_added_by_user_id',
];

describeWithDatabase('Old expenses through the running API', () => {
  const originalEnvironment = { ...process.env };
  const tag = randomUUID().slice(0, 8);
  const userIds = {
    owner: randomUUID(),
    partner: randomUUID(),
    staff: randomUUID(),
  };
  const mayaId = randomUUID();
  const brunoId = randomUUID();
  const dayIds = DATES.map(() => randomUUID());
  const openDayId = dayIds[3]!;
  const iceId = randomUUID();
  const waterId = randomUUID();
  const hiddenId = randomUUID();
  const salaryId = randomUUID();
  const categoryIds = [iceId, waterId, hiddenId, salaryId];
  const name = (word: string) => `${word} ${tag}`;
  const words = (text: string) => `${text} ${tag}`;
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
      data: (['owner', 'partner', 'staff'] as const).map((role) => ({
        id: userIds[role],
        username: `sorting_${role}_${tag}`,
        displayName: `Sorting ${role} ${tag}`,
        passwordHash,
        role: role === 'staff' ? Role.STAFF : Role.ADMIN,
      })),
    });
    await prisma.staffMember.createMany({
      data: [
        { id: mayaId, displayName: words('Maya') },
        { id: brunoId, displayName: 'Bruno', userId: userIds.staff },
      ],
    });
    await prisma.expenseCategory.createMany({
      data: [
        { id: iceId, name: name('Ice'), sortWeight: 1_001 },
        { id: waterId, name: name('Water'), sortWeight: 1_002 },
        {
          id: hiddenId,
          name: name('Hidden'),
          sortWeight: 1_003,
          isHidden: true,
        },
        {
          id: salaryId,
          name: name('Salary'),
          sortWeight: 1_004,
          needsStaffName: true,
        },
      ],
    });
    for (const [index, date] of DATES.entries()) {
      const isOpen = date === OPEN_DATE;
      const midnight = new Date(`${date}T00:00:00.000Z`);
      await prisma.tradingDay.create({
        data: {
          id: dayIds[index]!,
          businessDate: midnight,
          status: isOpen ? TradingDayStatus.OPEN : TradingDayStatus.CLOSED,
          dayType: DayType.NORMAL,
          openedAt: midnight,
          openingFloatCents: 10_000,
          openedByStaffMemberId: mayaId,
          ...(isOpen
            ? {}
            : { closedAt: midnight, closedByStaffMemberId: mayaId }),
        },
      });
    }
    for (const role of ['owner', 'partner', 'staff'] as const) {
      const signedIn = await fetch(
        `${url}${role === 'staff' ? '/auth/staff/login' : '/auth/login'}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: `sorting_${role}_${tag}`,
            password: PASSWORD,
            ...(role === 'staff' ? { deviceId: `sorting-${tag}` } : {}),
          }),
        },
      );
      expect(signedIn.status).toBe(201);
      cookies[role] = signedIn.headers.getSetCookie()[0]!.split(';')[0]!;
    }
  });

  beforeEach(async () => {
    await prisma.staffCompensationEntry.create({
      data: {
        staffMemberId: mayaId,
        workDate: new Date(`${OPEN_DATE}T00:00:00.000Z`),
        salaryCents: PAY,
        commissionCents: 0,
        createdByUserId: userIds.owner,
        updatedByUserId: userIds.owner,
      },
    });
  });

  afterEach(async () => {
    const staff = { staffMemberId: { in: [mayaId, brunoId] } };
    await prisma.staffCompensationAdjustment.deleteMany({ where: staff });
    await prisma.staffCompensationEntry.deleteMany({ where: staff });
    const ours = { tradingDayId: { in: dayIds } };
    await prisma.dayClosing.deleteMany({ where: ours });
    await prisma.cashCount.deleteMany({ where: ours });
    // Corrections first, because they point at the entry they correct.
    for (;;) {
      const { count } = await prisma.cashMovement.deleteMany({
        where: { ...ours, amendedBy: { is: null } },
      });
      if (count === 0) break;
    }
    await prisma.expenseCategory.update({
      where: { id: iceId },
      data: { name: name('Ice'), isHidden: false },
    });
  });

  afterAll(async () => {
    await prisma.clientRequest.deleteMany({ where: { id: { in: usedIds } } });
    await prisma.tradingDay.deleteMany({ where: { id: { in: dayIds } } });
    await prisma.expenseCategory.deleteMany({
      where: { id: { in: categoryIds } },
    });
    const people = { in: [mayaId, brunoId] };
    await prisma.cashierSelection.deleteMany({
      where: { staffMemberId: people },
    });
    await prisma.staffMember.deleteMany({ where: { id: people } });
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
    role: 'owner' | 'partner' | 'staff' = 'owner',
  ): Promise<Reply> {
    const response = await fetch(`${url}${route}`, {
      method,
      headers: { 'Content-Type': 'application/json', cookie: cookies[role]! },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  }

  /** An entry as the app saved it before the expense buttons. */
  async function old(
    description: string,
    values: Partial<Prisma.CashMovementUncheckedCreateInput> = {},
  ): Promise<string> {
    const { id } = await prisma.cashMovement.create({
      data: {
        tradingDayId: dayIds[0]!,
        kind: 'EXPENSE',
        amountCents: 5_000,
        description,
        recordedByStaffMemberId: brunoId,
        recordedByNameSnapshot: 'Bruno',
        ...values,
      },
    });
    return id;
  }
  /** An entry that staff save with a button. */
  async function withButton(
    values: Record<string, unknown> = {},
    correctedId?: string,
  ): Promise<string> {
    const saved = await send(
      'POST',
      correctedId ? `${MOVEMENTS}/${correctedId}/amendments` : MOVEMENTS,
      {
        clientGeneratedId: randomUUID(),
        kind: 'EXPENSE',
        amountCents: 5_000,
        expenseCategoryId: iceId,
        ...values,
      },
      'staff',
    );
    expect(saved.status).toBe(201);
    return saved.body.id;
  }
  const salary = { expenseCategoryId: salaryId, salaryStaffMemberId: mayaId };
  async function confirm(id: string): Promise<void> {
    const clientGeneratedId = randomUUID();
    usedIds.push(clientGeneratedId);
    const reply = await send('POST', `/drawer-salaries/${id}/confirm`, {
      clientGeneratedId,
    });
    expect(reply.status).toBe(201);
  }

  async function list(): Promise<OldExpenseList> {
    const reply = await send('GET', '/old-expenses');
    expect(reply.status).toBe(200);
    return reply.body;
  }
  // A shared test database can hold entries of other tests.
  const ours = ({ wordings }: OldExpenseList) =>
    wordings.filter(({ description }) => description.endsWith(tag));
  const find = async (description: string): Promise<OldExpenseWording> => {
    const found = ours(await list()).find(
      (wording) => wording.description === words(description),
    );
    if (!found) throw new Error(`"${description}" is not in the list`);
    return found;
  };
  const choose = async (choices: Record<string, string>) => ({
    choices: await Promise.all(
      Object.entries(choices).map(async ([description, expenseCategoryId]) => ({
        wordingId: (await find(description)).id,
        expenseCategoryId,
      })),
    ),
  });
  const save = (body: unknown, role: 'owner' | 'partner' | 'staff' = 'owner') =>
    send('PUT', '/old-expenses/categories', body, role);

  /** Choices for words that no entry has. */
  const filler = (length: number) =>
    Array.from({ length }, (_, index) => ({
      wordingId: index.toString(16).padStart(32, '0'),
      expenseCategoryId: iceId,
    }));

  const rows = () =>
    prisma.$queryRaw<Row[]>`SELECT * FROM "cash_movements" ORDER BY "id"`;
  const withoutAdded = (list: Row[]) =>
    list.map((row) =>
      Object.fromEntries(
        Object.entries(row).filter(([column]) => !ADDED.includes(column)),
      ),
    );
  const changedIds = (before: Row[], after: Row[]) =>
    after
      .filter((row, index) =>
        ADDED.some((column) => String(row[column]) !== String(before[index]![column])),
      )
      .map(({ id }) => id)
      .sort();

  /** Everything of a day that must not move, for each of the four days. */
  async function figures() {
    const [expenses, sales, closings, counts, drawer, payslip] =
      await Promise.all([
        send('GET', `/reporting/expenses?${ALL_DATES}`),
        send('GET', `/reporting/report?${ALL_DATES}`),
        prisma.$queryRaw`SELECT * FROM "day_closings" ORDER BY "id"`,
        prisma.$queryRaw`SELECT * FROM "cash_counts" ORDER BY "id"`,
        send('GET', '/drawer-salaries'),
        send(
          'GET',
          `/compensation/payslip?${new URLSearchParams({
            staffMemberId: mayaId,
            from: '2092-07-01',
            to: '2092-07-15',
          })}`,
        ),
      ]);
    for (const reply of [expenses, sales, drawer, payslip]) {
      expect(reply.status).toBe(200);
    }
    return {
      total: expenses.body.totalCents,
      expenses: expenses.body.items.map(
        (item: Record<string, unknown>) => ({ ...item, category: 'any' }),
      ),
      days: DATES.map((date) => {
        const items = expenses.body.items.filter(
          (item: { businessDate: string }) => item.businessDate === date,
        );
        return {
          date,
          count: items.length,
          total: items.reduce(
            (sum: number, item: { amountCents: number }) =>
              sum + item.amountCents,
            0,
          ),
        };
      }),
      sales: sales.body,
      closings,
      counts,
      drawer: drawer.body,
      payslip: payslip.body,
    };
  }

  async function closeDay(index: number, cashExpensesCents: number) {
    const count = await prisma.cashCount.create({
      data: {
        tradingDayId: dayIds[index]!,
        countedCents: 0,
        countedByStaffMemberId: mayaId,
      },
    });
    await prisma.dayClosing.create({
      data: {
        tradingDayId: dayIds[index]!,
        cashCountId: count.id,
        openingFloatCents: 10_000,
        cashSalesCents: 0,
        onlineSalesCents: 0,
        cashTipsCents: 0,
        cashInCents: 0,
        cashOutCents: 0,
        cashExpensesCents,
        outstandingChangeCents: 0,
        expectedCashCents: 10_000 - cashExpensesCents,
        actualCashCents: 0,
        varianceCents: cashExpensesCents - 10_000,
        closedByStaffMemberId: mayaId,
        closedByNameSnapshot: 'Maya',
      },
    });
  }

  it('Backfill_OldExpenses_ChangesOnlyCategoryLink', async () => {
    const ice = [
      await old(words('Tube ice'), { amountCents: 1_100 }),
      await old(words('tube  ICE '), {
        tradingDayId: dayIds[1],
        amountCents: 1_300,
      }),
    ];
    const typed = await old(words('Tube ice'), {
      tradingDayId: dayIds[1],
      category: 'Cold things',
      amountCents: 700,
    });
    const pay = await old(words('Maya'), {
      tradingDayId: dayIds[2],
      category: ' Sweldo ',
      amountCents: 90_000,
    });
    const left = await old(words('Something else'), {
      tradingDayId: dayIds[2],
      amountCents: 250,
    });
    const first = await old(words('Mineral'), {
      tradingDayId: dayIds[2],
      amountCents: 400,
    });
    const corrected = await old(words('Mineral'), {
      tradingDayId: dayIds[2],
      amountCents: 450,
      amendsCashMovementId: first,
    });
    await old(words('Tube ice'), { kind: 'CASH_OUT', amountCents: 60 });
    const button = await withButton({
      description: words('Tube ice'),
      amountCents: 3_300,
    });
    await closeDay(0, 1_100);
    await closeDay(1, 2_000);
    await closeDay(2, 90_700);

    // Pay from the drawer: one that waits, one that is confirmed, and one that
    // staff corrected after that.
    const waiting = await withButton({ ...salary, amountCents: 11_000 });
    const confirmed = await withButton({ ...salary, amountCents: 12_000 });
    const changed = await withButton({ ...salary, amountCents: 13_000 });
    await confirm(confirmed);
    await confirm(changed);
    const correction = await withButton(
      { ...salary, amountCents: 14_000 },
      changed,
    );

    const before = { rows: await rows(), figures: await figures() };
    expect(
      before.figures.drawer
        .map(({ id }: { id: string }) => id)
        .filter((id: string) => [waiting, confirmed, correction].includes(id))
        .sort(),
    ).toEqual([waiting, correction].sort());
    expect(before.figures.payslip.netPayableCents).toBe(PAY - 25_000);

    const wordings = ours(await list());
    const plainIce = wordings.find(({ entryCount }) => entryCount === 2)!;
    const typedIce = wordings.find(
      ({ category }) => category === 'Cold things',
    )!;
    expect(plainIce).toMatchObject({
      // Both spellings were used once, so the newest shows.
      description: words('tube ICE'),
      category: null,
      totalCents: 2_400,
      firstDate: DATES[0],
      lastDate: DATES[1],
      savedCategoryId: null,
    });
    const request = {
      choices: [
        { wordingId: plainIce.id, expenseCategoryId: iceId },
        { wordingId: typedIce.id, expenseCategoryId: iceId },
        ...(await choose({ Maya: salaryId, Mineral: waterId })).choices,
      ],
    };
    const saved = await save(request);
    expect(saved.status).toBe(200);
    expect(saved.body).toEqual(await list());
    expect(
      ours(saved.body).filter(({ savedCategoryId }) => !savedCategoryId),
    ).toEqual([expect.objectContaining({ description: words('Something else') })]);

    const after = { rows: await rows(), figures: await figures() };
    expect(withoutAdded(after.rows)).toEqual(withoutAdded(before.rows));
    expect(after.figures).toEqual(before.figures);
    // Neither the corrected version, nor the button entry, nor cash out.
    expect(changedIds(before.rows, after.rows)).toEqual(
      [...ice, typed, pay, corrected].sort(),
    );
    const row = (id: string) => after.rows.find((one) => one.id === id)!;
    expect(row(pay)).toMatchObject({
      expense_category_id: salaryId,
      expense_category_name_snapshot: name('Salary'),
      category_added_at: expect.any(Date),
      category_added_by_user_id: userIds.owner,
      category: ' Sweldo ',
      salary_staff_member_id: null,
      salary_staff_name_snapshot: null,
    });
    for (const id of [left, first, button]) {
      expect(row(id)).toMatchObject({
        category_added_at: null,
        category_added_by_user_id: null,
      });
    }

    // The second save changes nothing, also not who sorted it and when.
    expect(await save(request, 'partner')).toEqual(saved);
    expect(await rows()).toEqual(after.rows);

    const report = await send('GET', `/reporting/expenses?${ALL_DATES}`);
    expect(report.body.byCategory).toEqual(
      expect.arrayContaining([
        { category: name('Ice'), entryCount: 4, totalCents: 6_400 },
        { category: name('Water'), entryCount: 1, totalCents: 450 },
        { category: null, entryCount: 1, totalCents: 250 },
      ]),
    );
  });

  it('DrawerSalary_CorrectedByAnOlderVersion_StaysListedAfterSorting', async () => {
    const confirmed = await withButton({ ...salary, amountCents: 13_000 });
    await confirm(confirmed);
    // After a rollback, a version from before the buttons saves no category.
    await old(words('Pay'), {
      tradingDayId: openDayId,
      amountCents: 13_000,
      amendsCashMovementId: confirmed,
    });
    const before = await figures();
    const ours = (entry: { businessDate: string }) =>
      entry.businessDate === OPEN_DATE;
    expect(before.drawer.filter(ours)).toEqual([
      expect.objectContaining({ category: null, staffMemberId: null }),
    ]);

    await save(await choose({ Pay: salaryId }));

    // Only its category has a name now. It still says that nobody is named.
    const after = await figures();
    expect(after.payslip).toEqual(before.payslip);
    expect(after.drawer).toEqual(
      before.drawer.map((entry: { businessDate: string }) =>
        ours(entry) ? { ...entry, category: name('Salary') } : entry,
      ),
    );
  });

  it('counts the expenses without a category, for all dates', async () => {
    const count = async () =>
      (await send('GET', '/reporting/expenses?from=2092-07-20&to=2092-07-20'))
        .body.withoutCategoryCount;
    const before = await count();
    await old(words('Tube ice'));
    await old(words('Tube ice'));
    await withButton();
    expect(await count()).toBe(before + 2);
    await save(await choose({ 'Tube ice': iceId }));
    expect(await count()).toBe(before);
  });

  it('sorts a wording again, and keeps who did it last', async () => {
    const id = await old(words('Tube ice'));
    await save(await choose({ 'Tube ice': waterId }));
    const again = await save(await choose({ 'Tube ice': iceId }), 'partner');
    expect(ours(again.body)).toEqual([
      expect.objectContaining({ savedCategoryId: iceId }),
    ]);
    expect(
      await prisma.cashMovement.findUniqueOrThrow({ where: { id } }),
    ).toMatchObject({
      expenseCategoryId: iceId,
      expenseCategoryNameSnapshot: name('Ice'),
      categoryAddedByUserId: userIds.partner,
    });
  });

  it('never lists or changes an entry that staff saved with a button', async () => {
    const id = await withButton({ description: words('Tube ice') });
    expect(ours(await list())).toEqual([]);

    // The same words on an old entry give the ID that would match both.
    await old(words('Tube ice'));
    const request = await choose({ 'Tube ice': waterId });
    await save(request);
    const button = await prisma.cashMovement.findUniqueOrThrow({
      where: { id },
    });
    expect(button).toMatchObject({
      expenseCategoryId: iceId,
      categoryAddedAt: null,
    });

    // The old entry is gone by the time of the save.
    await prisma.cashMovement.deleteMany({
      where: { id: { not: id }, tradingDayId: { in: dayIds } },
    });
    const before = await rows();
    expect((await save(request)).status).toBe(200);
    expect(await rows()).toEqual(before);
  });

  it('gives a correction of a sorted entry its button, and leaves it alone', async () => {
    const id = await old(words('Tube ice'), { tradingDayId: openDayId });
    await save(await choose({ 'Tube ice': iceId }));
    const correction = await send(
      'POST',
      `${MOVEMENTS}/${id}/amendments`,
      {
        clientGeneratedId: randomUUID(),
        kind: 'EXPENSE',
        amountCents: 100,
        description: words('Tube ice'),
        expenseCategoryId: iceId,
      },
      'staff',
    );
    expect(correction).toMatchObject({
      status: 201,
      body: { category: name('Ice'), expenseCategoryId: iceId },
    });
    expect(ours(await list())).toEqual([]);
  });

  it('answers a repeat of an old save, also after the entry was sorted', async () => {
    const clientGeneratedId = randomUUID();
    await old(words('Tube ice'), {
      id: clientGeneratedId,
      tradingDayId: openDayId,
      category: 'Cold things',
    });
    const repeat = {
      clientGeneratedId,
      kind: 'EXPENSE',
      amountCents: 5_000,
      description: words('Tube ice'),
      category: 'Cold things',
      recordedByStaffMemberId: brunoId,
    };
    expect((await send('POST', MOVEMENTS, repeat, 'staff')).status).toBe(201);
    await save(await choose({ 'Tube ice': iceId }));
    expect(await send('POST', MOVEMENTS, repeat, 'staff')).toMatchObject({
      status: 201,
      body: { id: clientGeneratedId, category: name('Ice') },
    });
    expect(
      (await send('POST', MOVEMENTS, { ...repeat, amountCents: 1 }, 'staff'))
        .status,
    ).toBe(409);
  });

  it('keeps every entry whole when two owners save at once', async () => {
    const ids: string[] = [];
    for (let entry = 0; entry < 40; entry += 1) {
      ids.push(await old(words(`Item ${(entry % 2) + 1}`)));
    }
    const both = { id: { in: ids } };
    // Each save changes the two items in its own order, so without the lock
    // each one can wait for the other.
    const saves = [
      await choose({ 'Item 1': iceId, 'Item 2': waterId }),
      await choose({ 'Item 2': iceId, 'Item 1': waterId }),
    ] as const;
    for (let round = 0; round < 15; round += 1) {
      await prisma.cashMovement.updateMany({
        where: both,
        data: {
          expenseCategoryId: null,
          expenseCategoryNameSnapshot: null,
          categoryAddedAt: null,
          categoryAddedByUserId: null,
        },
      });
      const replies = await Promise.all([
        save(saves[0]),
        save(saves[1], 'partner'),
      ]);
      expect(replies.map(({ status }) => status)).toEqual([200, 200]);

      const saved = await prisma.cashMovement.findMany({ where: both });
      const results = new Set(
        saved.map((entry) =>
          [
            entry.description,
            entry.expenseCategoryNameSnapshot,
            entry.categoryAddedByUserId,
          ].join(),
        ),
      );
      const whole = (first: string, second: string, userId: string) => [
        [words('Item 1'), name(first), userId].join(),
        [words('Item 2'), name(second), userId].join(),
      ];
      expect([
        whole('Ice', 'Water', userIds.owner),
        whole('Water', 'Ice', userIds.partner),
      ]).toContainEqual([...results].sort());
    }
  }, 30_000);

  it('suggests a starting category from the words', async () => {
    const ice = await prisma.expenseCategory.findFirst({
      where: { name: 'Ice', isHidden: false },
    });
    await old(words('Tube ice'));
    await old(words('Ice and transpo'));
    expect((await find('Tube ice')).suggestedCategoryId).toBe(ice?.id);
    expect((await find('Ice and transpo')).suggestedCategoryId).toBeNull();
  });

  it('refuses a request that cannot be right, and saves none of it', async () => {
    await old(words('Tube ice'));
    await old(words('Mineral'));
    const { choices } = await choose({ 'Tube ice': iceId, Mineral: waterId });
    const [ice, mineral] = choices;
    const before = await rows();
    for (const [body, message] of [
      [
        { choices: [ice, { ...mineral, expenseCategoryId: hiddenId }] },
        `The category "${name('Hidden')}" is hidden. Choose another one.`,
      ],
      [
        { choices: [ice, { ...mineral, expenseCategoryId: randomUUID() }] },
        'One of the categories does not exist any more. Choose another one.',
      ],
      [{ choices: [ice, { ...ice, expenseCategoryId: waterId }] }],
      [{ choices: [] }],
      [{}],
      [{ choices: [null] }],
      [{ choices: [{ ...ice, wordingId: words('Tube ice') }] }],
      [{ choices: [{ ...ice, expenseCategoryId: 'ice' }] }],
      [{ choices: [{ ...ice, amountCents: 1 }] }],
      [{ choices: filler(MOST_OLD_EXPENSE_CHOICES + 1) }],
    ] as [unknown, string?][]) {
      const reply = await save(body);
      expect(reply.status).toBe(400);
      if (message) {
        expect(reply.body).toMatchObject({
          message,
          reason: 'EXPENSE_CATEGORY_NOT_AVAILABLE',
        });
      }
    }
    expect(await rows()).toEqual(before);
  });

  it('takes the largest request', async () => {
    await old(words('Tube ice'));
    const { choices } = await choose({ 'Tube ice': iceId });
    expect(
      (await save({ choices: [...choices, ...filler(MOST_OLD_EXPENSE_CHOICES - 1)] })).status,
    ).toBe(200);
    expect((await find('Tube ice')).savedCategoryId).toBe(iceId);
  });

  it('is closed to staff', async () => {
    await old(words('Tube ice'));
    const request = await choose({ 'Tube ice': iceId });
    const before = await rows();
    expect((await send('GET', '/old-expenses', undefined, 'staff')).status).toBe(
      403,
    );
    expect((await save(request, 'staff')).status).toBe(403);
    expect(await rows()).toEqual(before);
  });

  it('Database_RefusesHalfOrWrongSorting', async () => {
    const link = {
      expenseCategoryId: iceId,
      expenseCategoryNameSnapshot: name('Ice'),
    };
    const sorted = {
      categoryAddedAt: new Date(),
      categoryAddedByUserId: userIds.owner,
    };
    for (const values of [
      { ...link, categoryAddedAt: new Date() },
      { ...link, categoryAddedByUserId: userIds.owner },
      sorted,
      {
        ...link,
        ...sorted,
        salaryStaffMemberId: mayaId,
        salaryStaffNameSnapshot: 'Maya',
      },
    ]) {
      await expect(old('Refused', values)).rejects.toThrow(
        /cash_movements_category_added_check/,
      );
    }
    await expect(
      old('Refused', { ...link, ...sorted, categoryAddedByUserId: randomUUID() }),
    ).rejects.toThrow(/category_added_by_user_id/);
    await old('Taken', { ...link, ...sorted });
    await expect(
      prisma.user.delete({ where: { id: userIds.owner } }),
    ).rejects.toThrow(/Foreign key|foreign key/);
  });
});
