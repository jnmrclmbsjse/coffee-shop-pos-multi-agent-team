import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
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
const DATE = '2094-05-20';
const PERIOD = { from: '2094-05-16', to: '2094-05-31' };
const MOVEMENTS = '/trading-day/cash-movements';
const PAY = 300_000;

interface Reply {
  status: number;
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}

describeWithDatabase('Salary from the drawer through the running API', () => {
  const originalEnvironment = { ...process.env };
  const tag = randomUUID().slice(0, 8);
  const userIds = { owner: randomUUID(), staff: randomUUID() };
  const mayaId = randomUUID();
  const brunoId = randomUUID();
  const dayId = randomUUID();
  const salaryId = randomUUID();
  const rentId = randomUUID();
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
          username: `drawer_owner_${tag}`,
          displayName: `Drawer owner ${tag}`,
          passwordHash,
          role: Role.ADMIN,
        },
        {
          id: userIds.staff,
          username: `drawer_staff_${tag}`,
          displayName: `Drawer staff ${tag}`,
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
    await prisma.expenseCategory.createMany({
      data: [
        {
          id: salaryId,
          name: `Salary ${tag}`,
          sortWeight: 1_001,
          needsStaffName: true,
        },
        { id: rentId, name: `Rent ${tag}`, sortWeight: 1_002 },
      ],
    });
    await prisma.tradingDay.create({
      data: {
        id: dayId,
        businessDate: new Date(`${DATE}T00:00:00.000Z`),
        status: TradingDayStatus.OPEN,
        dayType: DayType.NORMAL,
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
          username: `drawer_${role}_${tag}`,
          password: PASSWORD,
          ...(role === 'staff' ? { deviceId: `drawer-${tag}` } : {}),
        }),
      });
      expect(signedIn.status).toBe(201);
      cookies[role] = signedIn.headers.getSetCookie()[0]!.split(';')[0]!;
    }
  });

  beforeEach(async () => {
    await prisma.staffCompensationEntry.createMany({
      data: [mayaId, brunoId].map((staffMemberId) => ({
        staffMemberId,
        workDate: new Date(`${DATE}T00:00:00.000Z`),
        salaryCents: PAY,
        commissionCents: 0,
        createdByUserId: userIds.owner,
        updatedByUserId: userIds.owner,
      })),
    });
  });

  afterEach(async () => {
    const staff = { staffMemberId: { in: [mayaId, brunoId] } };
    await prisma.staffCompensationAdjustment.deleteMany({ where: staff });
    await prisma.staffCompensationEntry.deleteMany({ where: staff });
    await prisma.drawerSalaryAnswerRecord.deleteMany({
      where: { cashMovement: { tradingDayId: dayId } },
    });
    // Corrections first, because they point at the entry they correct.
    for (;;) {
      const { count } = await prisma.cashMovement.deleteMany({
        where: { tradingDayId: dayId, amendedBy: { is: null } },
      });
      if (count === 0) break;
    }
    await prisma.staffMember.updateMany({
      where: { id: { in: [mayaId, brunoId] } },
      data: { isActive: true },
    });
    await prisma.tradingDay.update({
      where: { id: dayId },
      data: { status: TradingDayStatus.OPEN },
    });
  });

  afterAll(async () => {
    await prisma.clientRequest.deleteMany({ where: { id: { in: usedIds } } });
    await prisma.tradingDay.deleteMany({ where: { id: dayId } });
    await prisma.expenseCategory.deleteMany({
      where: { id: { in: [salaryId, rentId] } },
    });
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

  const newId = () => {
    const id = randomUUID();
    usedIds.push(id);
    return id;
  };
  const values = (changes: Record<string, unknown>) => ({
    clientGeneratedId: randomUUID(),
    kind: 'EXPENSE',
    amountCents: 50_000,
    expenseCategoryId: salaryId,
    salaryStaffMemberId: mayaId,
    recordedByStaffMemberId: brunoId,
    ...changes,
  });
  const rent = { expenseCategoryId: rentId, salaryStaffMemberId: null };
  async function take(changes: Record<string, unknown> = {}): Promise<string> {
    const saved = await send('POST', MOVEMENTS, values(changes), 'staff');
    expect(saved.status).toBe(201);
    return saved.body.id;
  }
  async function correct(
    id: string,
    changes: Record<string, unknown>,
  ): Promise<string> {
    const saved = await send(
      'POST',
      `${MOVEMENTS}/${id}/amendments`,
      values(changes),
      'staff',
    );
    expect(saved.status).toBe(201);
    return saved.body.id;
  }
  const confirm = (id: string, clientGeneratedId = newId()) =>
    send('POST', `/drawer-salaries/${id}/confirm`, { clientGeneratedId });
  const answer = (id: string, value: 'NOT_SALARY' | 'KEEP_ADVANCE') =>
    send('PUT', `/drawer-salaries/${id}/answer`, { answer: value });
  async function list() {
    const reply = await send('GET', '/drawer-salaries');
    expect(reply.status).toBe(200);
    // A shared test database can hold entries of other tests.
    return (reply.body as Reply['body'][]).filter(
      (entry) => entry.businessDate === DATE,
    );
  }
  async function payslip(staffMemberId = mayaId) {
    const query = new URLSearchParams({ staffMemberId, ...PERIOD });
    const reply = await send('GET', `/compensation/payslip?${query}`);
    expect(reply.status).toBe(200);
    return reply.body;
  }
  const edit = (advanceId: string, amountCents: number) =>
    send('PATCH', `/compensation/adjustments/${advanceId}`, {
      effectiveDate: DATE,
      amountCents,
      description: 'From the drawer, 20 May',
    });
  const cancel = (advanceId: string) =>
    send('DELETE', `/compensation/adjustments/${advanceId}`);
  const netPay = async (staffMemberId = mayaId) =>
    (await payslip(staffMemberId)).netPayableCents;
  const advances = () =>
    prisma.staffCompensationAdjustment.findMany({
      where: { staffMemberId: { in: [mayaId, brunoId] } },
    });
  const refusal = (reason: string) => ({
    status: 409,
    body: expect.objectContaining({ reason, message: expect.any(String) }),
  });

  describe('Before the owner answers', () => {
    it('DrawerSalary_NotConfirmed_IsListedAndDoesNotChangePay', async () => {
      const id = await take();

      expect(await list()).toEqual([
        {
          status: 'UNCONFIRMED',
          id,
          businessDate: DATE,
          dayIsOpen: true,
          amountCents: 50_000,
          description: '',
          recordedByName: 'Bruno',
          staffMemberId: mayaId,
          staffMemberName: 'Maya',
          staffMemberIsActive: true,
          nearbyAdvances: [],
        },
      ]);
      expect(await payslip()).toMatchObject({
        netPayableCents: PAY,
        advanceTotalCents: 0,
        adjustments: [],
      });
    });

    it('DrawerSalary_OtherEntries_AreNotListed', async () => {
      await take(rent);
      await take({ kind: 'CASH_OUT', description: 'Change', expenseCategoryId: null, salaryStaffMemberId: null });
      await prisma.cashMovement.create({
        data: {
          tradingDayId: dayId,
          kind: 'EXPENSE',
          amountCents: 1_000,
          description: 'Maya',
          category: 'salary',
        },
      });

      expect(await list()).toEqual([]);
    });

    it('DrawerSalary_CorrectedBeforeConfirm_ListsOnlyTheNewestVersion', async () => {
      const first = await take();
      const second = await correct(first, { amountCents: 40_000 });

      expect(await list()).toEqual([
        expect.objectContaining({ id: second, amountCents: 40_000 }),
      ]);
      expect(await confirm(first)).toEqual(refusal('DRAWER_ENTRY_CHANGED'));
      expect(await advances()).toEqual([]);
    });

    it('DrawerSalary_ClosedDayAndFormerStaff_CanStillBeConfirmed', async () => {
      const id = await take();
      await prisma.tradingDay.update({
        where: { id: dayId },
        data: { status: TradingDayStatus.CLOSED },
      });
      await prisma.staffMember.update({
        where: { id: mayaId },
        data: { isActive: false },
      });

      expect(await list()).toEqual([
        expect.objectContaining({ dayIsOpen: false, staffMemberIsActive: false }),
      ]);
      expect((await confirm(id)).status).toBe(201);
      expect(await netPay()).toBe(PAY - 50_000);
    });

    it('DrawerSalary_AdvanceNearThatDate_IsNamed', async () => {
      const add = (effectiveDate: string, staffMemberId = mayaId) =>
        send('POST', '/compensation/adjustments', {
          staffMemberId,
          kind: 'ADVANCE',
          effectiveDate,
          amountCents: 50_000,
          description: `By hand ${effectiveDate}`,
        });
      await add('2094-05-16');
      await add('2094-05-17');
      await add('2094-05-23');
      await add('2094-05-24');
      await add(DATE, brunoId);
      await take();

      expect((await list())[0].nearbyAdvances).toEqual([
        {
          id: expect.any(String),
          effectiveDate: '2094-05-17',
          amountCents: 50_000,
          description: 'By hand 2094-05-17',
          fromDrawer: false,
        },
        expect.objectContaining({ effectiveDate: '2094-05-23' }),
      ]);
    });

    it('DrawerSalary_NearbyAdvanceFromTheDrawer_IsMarkedAsSuch', async () => {
      await confirm(await take());
      await take();

      expect((await list())[0].nearbyAdvances).toEqual([
        expect.objectContaining({ amountCents: 50_000, fromDrawer: true }),
      ]);
    });
  });

  describe('Confirm', () => {
    it('DrawerSalary_Confirmed_LowersPayByExactlyTheAmount', async () => {
      const id = await take({ amountCents: 50_025 });

      const saved = await confirm(id);

      expect(saved).toEqual({
        status: 201,
        body: {
          id: expect.any(String),
          staffMemberId: mayaId,
          staffMemberName: 'Maya',
          amountCents: 50_025,
          effectiveDate: DATE,
          description: 'From the drawer, 20 May',
        },
      });
      const after = await payslip();
      expect(after).toMatchObject({
        earningsTotalCents: PAY,
        advanceTotalCents: 50_025,
        netPayableCents: PAY - 50_025,
      });
      expect(after.adjustments).toEqual([
        expect.objectContaining({
          id: saved.body.id,
          kind: 'ADVANCE',
          effectiveDate: DATE,
          amountCents: 50_025,
        }),
      ]);
      expect(await netPay(brunoId)).toBe(PAY);
      expect(await list()).toEqual([]);
    });

    it('DrawerSalary_TwoConfirmsAtOnce_AddsOneAdvance', async () => {
      const id = await take();

      const replies = await Promise.all([confirm(id), confirm(id), confirm(id)]);

      expect(replies.map(({ status }) => status).sort()).toEqual([201, 409, 409]);
      for (const reply of replies.filter(({ status }) => status === 409)) {
        expect(reply).toEqual(refusal('DRAWER_SALARY_ALREADY_CONFIRMED'));
      }
      expect(await advances()).toHaveLength(1);
      expect(await netPay()).toBe(PAY - 50_000);
    });

    it('DrawerSalary_SameRequestTwiceAtOnce_AnswersBothWithOneAdvance', async () => {
      const id = await take();
      const requestId = newId();

      const replies = await Promise.all([
        confirm(id, requestId),
        confirm(id, requestId),
      ]);

      expect(replies.map(({ status }) => status)).toEqual([201, 201]);
      expect(replies[0]!.body).toEqual(replies[1]!.body);
      expect(await advances()).toHaveLength(1);
    });

    it('DrawerSalary_RetryAfterALostAnswer_ReturnsTheSameAdvance', async () => {
      const id = await take();
      const requestId = newId();
      const first = await confirm(id, requestId);
      // Everything that would refuse a new Confirm.
      await correct(id, { amountCents: 40_000 });
      await prisma.tradingDay.update({
        where: { id: dayId },
        data: { status: TradingDayStatus.CLOSED },
      });

      expect(await confirm(id, requestId)).toEqual(first);
      expect(await advances()).toHaveLength(1);
    });

    it('DrawerSalary_RetryAfterTheAdvanceWasCancelled_DoesNotMakeItAgain', async () => {
      const id = await take();
      const requestId = newId();
      const { body } = await confirm(id, requestId);
      await cancel(body.id);

      expect(await confirm(id, requestId)).toEqual(
        refusal('SAVED_ENTRY_REMOVED'),
      );
      expect(await advances()).toEqual([]);
      expect(await list()).toEqual([expect.objectContaining({ id })]);
      expect((await confirm(id)).status).toBe(201);
    });

    it('DrawerSalary_RequestIdOfAnotherEntry_IsRefused', async () => {
      const requestId = newId();
      await confirm(await take(), requestId);

      expect(await confirm(await take(), requestId)).toEqual(
        refusal('ALREADY_SAVED_DIFFERENTLY'),
      );
      expect(await advances()).toHaveLength(1);
    });

    it('DrawerSalary_ConfirmWhileStaffCorrect_NeverHidesTheChange', async () => {
      const id = await take();

      const [confirmed] = await Promise.all([
        confirm(id),
        correct(id, { amountCents: 40_000 }),
      ]);

      const saved = confirmed.status === 201;
      expect(await list()).toEqual([
        expect.objectContaining({
          status: saved ? 'CHANGED' : 'UNCONFIRMED',
          amountCents: 40_000,
        }),
      ]);
      expect(await netPay()).toBe(saved ? PAY - 50_000 : PAY);
    });

    it.each([
      ['an unknown entry', () => Promise.resolve(randomUUID()), 404],
      ['an expense that is not salary', () => take(rent), 409],
    ])('DrawerSalary_ConfirmOf %s_IsRefused', async (_, make, status) => {
      expect((await confirm(await make())).status).toBe(status);
      expect(await advances()).toEqual([]);
    });

    it('DrawerSalary_ConfirmWithoutARequestId_IsRefused', async () => {
      const id = await take();
      const reply = await send('POST', `/drawer-salaries/${id}/confirm`, {});
      expect(reply.status).toBe(400);
      expect(await advances()).toEqual([]);
    });
  });

  describe('What the database refuses by itself', () => {
    const advance = (drawerEntryId: string, changes = {}) =>
      prisma.staffCompensationAdjustment.create({
        data: {
          staffMemberId: mayaId,
          kind: 'ADVANCE',
          effectiveDate: new Date(`${DATE}T00:00:00.000Z`),
          amountCents: 50_000,
          description: 'Second',
          createdByUserId: userIds.owner,
          updatedByUserId: userIds.owner,
          drawerEntryId,
          drawerConfirmedEntryId: drawerEntryId,
          ...changes,
        },
      });

    it('DrawerSalary_SecondAdvanceForOneEntry_IsRefusedByTheDatabase', async () => {
      const first = await take();
      await confirm(first);
      const second = await correct(first, { amountCents: 40_000 });

      await expect(advance(first)).rejects.toThrow(/drawer_entry_id/);
      await expect(advance(second)).rejects.toThrow(/must be the first entry/);
      expect(await advances()).toHaveLength(1);
    });

    it('DrawerSalary_FirstEntryCheck_DoesNotNeedASearchPath', async () => {
      const id = await take();
      const [saved] = (
        await prisma.$transaction([
          prisma.$executeRaw`SET LOCAL search_path TO pg_catalog`,
          advance(id),
        ])
      ).slice(1);
      expect(saved).toMatchObject({ drawerEntryId: id });
    });

    it('DrawerSalary_LinkOnAnotherKindOfPay_IsRefusedByTheDatabase', async () => {
      await expect(advance(await take(), { kind: 'BONUS' })).rejects.toThrow(
        /drawer_entry_check/,
      );
    });
  });

  describe('A confirmed entry that is corrected', () => {
    it('DrawerSalary_OtherAmount_ShowsBothAndKeepsTheAdvance', async () => {
      const first = await take();
      const { body: saved } = await confirm(first);
      const second = await correct(first, { amountCents: 40_000 });

      expect(await list()).toEqual([
        {
          status: 'CHANGED',
          id: second,
          businessDate: DATE,
          dayIsOpen: true,
          amountCents: 40_000,
          description: '',
          recordedByName: 'Bruno',
          staffMemberId: mayaId,
          staffMemberName: 'Maya',
          category: `Salary ${tag}`,
          confirmed: { amountCents: 50_000, staffMemberName: 'Maya' },
          advance: {
            id: saved.id,
            amountCents: 50_000,
            staffMemberId: mayaId,
            effectiveDate: DATE,
          },
        },
      ]);
      expect(await netPay()).toBe(PAY - 50_000);
      expect(await confirm(second)).toEqual(
        refusal('DRAWER_SALARY_ALREADY_CONFIRMED'),
      );
      expect(await answer(second, 'NOT_SALARY')).toEqual(
        refusal('DRAWER_SALARY_ALREADY_CONFIRMED'),
      );
      expect(await advances()).toHaveLength(1);
    });

    it.each([
      ['another person', { salaryStaffMemberId: 'bruno' }, { staffMemberName: 'Bruno' }],
      ['rent', rent, { staffMemberName: null, category: `Rent ${tag}` }],
      [
        'cash out',
        {
          kind: 'CASH_OUT',
          description: 'Change',
          expenseCategoryId: null,
          salaryStaffMemberId: null,
        },
        { staffMemberName: null, category: null },
      ],
    ])('DrawerSalary_CorrectedTo %s_IsReported', async (_, changes, shown) => {
      const first = await take();
      await confirm(first);
      await correct(first, {
        ...changes,
        ...('salaryStaffMemberId' in changes && changes.salaryStaffMemberId
          ? { salaryStaffMemberId: brunoId }
          : {}),
      });

      expect(await list()).toEqual([
        expect.objectContaining({
          status: 'CHANGED',
          confirmed: { amountCents: 50_000, staffMemberName: 'Maya' },
          ...shown,
        }),
      ]);
      expect([await netPay(), await netPay(brunoId)]).toEqual([
        PAY - 50_000,
        PAY,
      ]);
    });

    it('DrawerSalary_CorrectionOfWordsOnly_IsNotReported', async () => {
      const first = await take();
      await confirm(first);
      await correct(first, { description: 'Half day' });

      expect(await list()).toEqual([]);
    });

    it('DrawerSalary_WordsCorrectedAfterTheAdvanceWasEdited_IsNotReported', async () => {
      // An earlier version with another amount is not a change after Confirm.
      const first = await take({ amountCents: 30_000 });
      const second = await correct(first, {});
      const { body: saved } = await confirm(second);
      await edit(saved.id, 45_000);
      await correct(second, { description: 'Half day' });

      expect(await list()).toEqual([]);
    });

    it('DrawerSalary_CorrectedBackAfterTheAdvanceFollowed_IsReported', async () => {
      const first = await take();
      const { body: saved } = await confirm(first);
      const second = await correct(first, { amountCents: 40_000 });
      await edit(saved.id, 40_000);
      const third = await correct(second, { amountCents: 50_000 });

      expect(await list()).toEqual([
        expect.objectContaining({
          status: 'CHANGED',
          id: third,
          amountCents: 50_000,
          confirmed: { amountCents: 50_000, staffMemberName: 'Maya' },
          advance: expect.objectContaining({ amountCents: 40_000 }),
        }),
      ]);
    });

    it('DrawerSalary_KeepRepeatedAfterTheAdvanceWasCancelled_IsRefused', async () => {
      const first = await take();
      const { body: saved } = await confirm(first);
      const second = await correct(first, { amountCents: 40_000 });
      await answer(second, 'KEEP_ADVANCE');
      await cancel(saved.id);

      expect(await answer(second, 'KEEP_ADVANCE')).toEqual(
        refusal('DRAWER_SALARY_NOT_CONFIRMED'),
      );
    });

    it.each([
      ['the first time', false],
      ['again', true],
    ])('DrawerSalary_KeepFromAnOldPageAfterANewConfirm, %s, IsRefused', async (_, keptBefore) => {
      const first = await take();
      const { body: saved } = await confirm(first);
      const second = await correct(first, { amountCents: 40_000 });
      if (keptBefore) await answer(second, 'KEEP_ADVANCE');
      await cancel(saved.id);
      const { body: newer } = await confirm(second);

      // The old page would say that the Advance of 500 stays.
      expect(await answer(second, 'KEEP_ADVANCE')).toEqual(
        refusal('DRAWER_SALARY_ALREADY_CONFIRMED'),
      );

      const third = await correct(second, { amountCents: 30_000 });
      expect(await answer(second, 'KEEP_ADVANCE')).toEqual(
        refusal('DRAWER_ENTRY_CHANGED'),
      );
      await cancel(newer.id);
      await confirm(third);
      expect(await answer(second, 'KEEP_ADVANCE')).toEqual(
        refusal('DRAWER_ENTRY_CHANGED'),
      );
    });

    it('DrawerSalary_ListWhileAnAdvanceIsCancelled_NeverFails', async () => {
      const failed: number[] = [];
      for (let round = 0; round < 40; round += 1) {
        const first = await take();
        const { body: saved } = await confirm(first);
        await correct(first, rent);
        const read = () => send('GET', '/drawer-salaries');
        const replies = await Promise.all([
          read(),
          read(),
          cancel(saved.id),
          read(),
          read(),
        ]);
        failed.push(
          ...replies.map(({ status }) => status).filter((status) => status >= 400),
        );
      }
      expect(failed).toEqual([]);
    }, 60_000);

    it('DrawerSalary_AdvanceCancelled_ComesBackWithTheNewAmount', async () => {
      const first = await take();
      const { body: saved } = await confirm(first);
      const second = await correct(first, { amountCents: 40_000 });
      await cancel(saved.id);

      expect(await netPay()).toBe(PAY);
      expect(await list()).toEqual([
        expect.objectContaining({ status: 'UNCONFIRMED', id: second }),
      ]);
      expect((await confirm(second)).status).toBe(201);
      expect(await netPay()).toBe(PAY - 40_000);
      expect(await list()).toEqual([]);
    });

    it('DrawerSalary_AdvanceCancelledAfterCorrectionToRent_IsFinished', async () => {
      const first = await take();
      const { body: saved } = await confirm(first);
      await correct(first, rent);
      await cancel(saved.id);

      expect(await list()).toEqual([]);
      expect(await netPay()).toBe(PAY);
    });

    it('DrawerSalary_AdvanceEditedToTheNewAmount_IsFinished', async () => {
      const first = await take();
      const { body: saved } = await confirm(first);
      await correct(first, { amountCents: 40_000 });
      await edit(saved.id, 40_000);

      expect(await list()).toEqual([]);
      expect(await netPay()).toBe(PAY - 40_000);
    });

    it('DrawerSalary_AdvanceKept_AsksAgainOnlyAfterTheNextCorrection', async () => {
      const first = await take();
      await confirm(first);
      const second = await correct(first, { amountCents: 40_000 });

      expect((await answer(second, 'KEEP_ADVANCE')).status).toBe(204);
      expect((await answer(second, 'KEEP_ADVANCE')).status).toBe(204);
      expect(await list()).toEqual([]);
      expect(await netPay()).toBe(PAY - 50_000);

      const third = await correct(second, { amountCents: 30_000 });
      expect(await list()).toEqual([
        expect.objectContaining({ status: 'CHANGED', id: third }),
      ]);
      expect(await answer(first, 'KEEP_ADVANCE')).toEqual(
        refusal('DRAWER_ENTRY_CHANGED'),
      );
    });

    it('DrawerSalary_KeptThenCancelled_ComesBack', async () => {
      const first = await take();
      const { body: saved } = await confirm(first);
      const second = await correct(first, { amountCents: 40_000 });
      await answer(second, 'KEEP_ADVANCE');
      await cancel(saved.id);

      expect(await list()).toEqual([
        expect.objectContaining({ status: 'UNCONFIRMED', id: second }),
      ]);
    });
  });

  describe('Not salary', () => {
    it('DrawerSalary_NotSalary_LeavesTheListAndChangesNothingElse', async () => {
      const id = await take();
      const before = await prisma.cashMovement.findUnique({ where: { id } });

      expect(await answer(id, 'NOT_SALARY')).toEqual({ status: 204, body: null });
      expect((await answer(id, 'NOT_SALARY')).status).toBe(204);

      expect(await list()).toEqual([]);
      expect(await netPay()).toBe(PAY);
      expect(await prisma.cashMovement.findUnique({ where: { id } })).toEqual(
        before,
      );
      expect(await confirm(id)).toEqual(refusal('DRAWER_ENTRY_NOT_SALARY'));
      expect(await advances()).toEqual([]);
    });

    it('DrawerSalary_NotSalaryThenCorrected_AsksAboutTheNewVersion', async () => {
      const first = await take();
      await answer(first, 'NOT_SALARY');
      const second = await correct(first, { salaryStaffMemberId: brunoId });

      expect(await list()).toEqual([
        expect.objectContaining({ id: second, staffMemberName: 'Bruno' }),
      ]);
      // A late repeat of the first answer is still answered.
      expect((await answer(first, 'NOT_SALARY')).status).toBe(204);
      // Not after a Confirm: the page would say that pay did not change.
      await confirm(second);
      expect(await answer(first, 'NOT_SALARY')).toEqual(
        refusal('DRAWER_SALARY_ALREADY_CONFIRMED'),
      );
    });

    it('DrawerSalary_ConfirmAndNotSalaryAtOnce_OnlyOneWins', async () => {
      const id = await take();

      const [confirmed, dismissed] = await Promise.all([
        confirm(id),
        answer(id, 'NOT_SALARY'),
      ]);

      expect([confirmed.status, dismissed.status]).toEqual(
        confirmed.status === 201 ? [201, 409] : [409, 204],
      );
      expect(await list()).toEqual([]);
      expect(await advances()).toHaveLength(confirmed.status === 201 ? 1 : 0);
    });

    it('DrawerSalary_KeepWithoutAnAdvance_IsRefused', async () => {
      const id = await take();
      expect(await answer(id, 'KEEP_ADVANCE')).toEqual(
        refusal('DRAWER_SALARY_NOT_CONFIRMED'),
      );
      expect(await list()).toHaveLength(1);
    });

    it('DrawerSalary_UnknownAnswer_IsRefused', async () => {
      const id = await take();
      const reply = await send('PUT', `/drawer-salaries/${id}/answer`, {
        answer: 'MAYBE',
      });
      expect(reply.status).toBe(400);
    });
  });

  it('DrawerSalary_Staff_AreRefusedOnEveryRouteAndSeeNoPay', async () => {
    const id = await take();
    const asStaff = (method: string, route: string, body?: unknown) =>
      send(method, route, body, 'staff');

    expect((await asStaff('GET', '/drawer-salaries')).status).toBe(403);
    expect(
      (
        await asStaff('POST', `/drawer-salaries/${id}/confirm`, {
          clientGeneratedId: newId(),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await asStaff('PUT', `/drawer-salaries/${id}/answer`, {
          answer: 'NOT_SALARY',
        })
      ).status,
    ).toBe(403);
    expect(await advances()).toEqual([]);
    expect(await list()).toHaveLength(1);

    const before = await asStaff('GET', '/trading-day/current/cash-movements');
    await confirm(id);
    const after = await asStaff('GET', '/trading-day/current/cash-movements');
    expect(before.body.movements).toEqual([
      expect.objectContaining({ id, amountCents: 50_000 }),
    ]);
    expect(after.body).toEqual(before.body);
  });
});
