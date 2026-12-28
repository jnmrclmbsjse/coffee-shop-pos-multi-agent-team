import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import type { SaveScheduleWeekDto } from './scheduling.dto';
import { SchedulingService } from './scheduling.service';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

const WEEK = '2096-06-03';
const NEXT_WEEK = '2096-06-10';
const [SUNDAY, MONDAY, TUESDAY, WEDNESDAY, THURSDAY] = [3, 4, 5, 6, 7].map(
  (day) => `2096-06-0${day}`,
) as [string, string, string, string, string];
// Half past midnight on Wednesday in Manila. In UTC it is still Tuesday.
const NOW = new Date('2096-06-05T16:30:00.000Z');

type Shift = [staffMemberId: string, startMinute: number, endMinute: number];

describeWithDatabase('Saving the schedule of a week', () => {
  const adminId = randomUUID();
  const anna = randomUUID();
  const ben = randomUUID();
  let prisma: PrismaService;
  let service: SchedulingService;

  beforeAll(async () => {
    prisma = new PrismaService({
      datasources: { db: { url: testDatabaseUrl } },
    });
    service = new SchedulingService(prisma);
    await prisma.user.create({
      data: {
        id: adminId,
        username: `schedule_${adminId}`,
        displayName: 'Schedule',
        passwordHash: 'not-used',
        role: 'ADMIN',
      },
    });
    await prisma.staffMember.createMany({
      data: [
        { id: anna, displayName: 'Anna' },
        { id: ben, displayName: 'Ben' },
      ],
    });
  });

  beforeEach(async () => {
    // Only the clock: the database client needs the real timers.
    jest
      .useFakeTimers({
        doNotFake: [
          'hrtime',
          'nextTick',
          'performance',
          'queueMicrotask',
          'setImmediate',
          'clearImmediate',
          'setInterval',
          'clearInterval',
          'setTimeout',
          'clearTimeout',
        ],
      })
      .setSystemTime(NOW);
    await setActive(ben, true);
  });

  afterEach(async () => {
    jest.useRealTimers();
    await prisma.scheduleWeek.deleteMany({
      where: { updatedByUserId: adminId },
    });
  });

  afterAll(async () => {
    await prisma.staffMember.deleteMany({ where: { id: { in: [anna, ben] } } });
    await prisma.user.deleteMany({ where: { id: adminId } });
    await prisma.$disconnect();
  });

  const setActive = (id: string, isActive: boolean) =>
    prisma.staffMember.update({ where: { id }, data: { isActive } });

  const week = (days: Record<string, Shift[]>): SaveScheduleWeekDto => ({
    days: Object.entries(days).map(([date, shifts]) => ({
      date,
      eventNote: null,
      shifts: shifts.map(([staffMemberId, startMinute, endMinute]) => ({
        staffMemberId,
        startMinute,
        endMinute,
      })),
    })),
  });

  const save = (days: Record<string, Shift[]>, weekStart = WEEK) =>
    service.saveWeek(weekStart, week(days), adminId);

  /** What the database holds, as `day of the month, name, start-end`. */
  const stored = async () =>
    (
      await prisma.scheduleShift.findMany({
        where: { week: { updatedByUserId: adminId } },
        include: { staffMember: true },
        orderBy: [{ shiftDate: 'asc' }, { staffMember: { displayName: 'asc' } }],
      })
    ).map(
      ({ shiftDate, staffMember, startMinute, endMinute }) =>
        `${shiftDate.getUTCDate()} ${staffMember.displayName} ${startMinute}-${endMinute}`,
    );

  const shown = async (weekStart = WEEK) =>
    (await service.getWeek(weekStart)).days.flatMap((day) =>
      day.shifts.map(
        (shift) =>
          `${Number(day.date.slice(-2))} ${shift.displayName}${shift.isActive ? '' : ' (inactive)'}`,
      ),
    );

  describe('after someone becomes inactive in the middle of the week', () => {
    beforeEach(async () => {
      await save({
        [SUNDAY]: [
          [anna, 420, 900],
          [ben, 480, 960],
        ],
        [TUESDAY]: [[ben, 480, 960]],
        [WEDNESDAY]: [[ben, 480, 960]],
        [THURSDAY]: [
          [anna, 420, 900],
          [ben, 480, 960],
        ],
      });
      await setActive(ben, false);
    });

    /** What the page shows, and so what a page opened now sends back. */
    const asShown: Record<string, Shift[]> = {
      [SUNDAY]: [
        [anna, 420, 900],
        [ben, 480, 960],
      ],
      [TUESDAY]: [[ben, 480, 960]],
      [WEDNESDAY]: [[ben, 480, 960]],
      [THURSDAY]: [[anna, 600, 900]],
    };

    it('shows their shifts up to today and does not offer them again', async () => {
      expect(await shown()).toEqual([
        '3 Anna',
        '3 Ben (inactive)',
        '5 Ben (inactive)',
        '6 Ben (inactive)',
        '7 Anna',
      ]);
      const { days } = await service.getWeek(WEEK);
      expect(days.flatMap((day) => day.dayOff)).not.toContainEqual(
        expect.objectContaining({ staffMemberId: ben }),
      );
    });

    it('saves the week as the page shows it', async () => {
      await save(asShown);

      expect(await stored()).toEqual([
        '3 Anna 420-900',
        '3 Ben 480-960',
        '5 Ben 480-960',
        '6 Ben 480-960',
        '7 Anna 600-900',
      ]);
    });

    it('keeps the worked shifts that an older page does not send', async () => {
      const saved = await save({
        [SUNDAY]: [[anna, 420, 900]],
        [TUESDAY]: [[anna, 420, 900]],
        [THURSDAY]: [[anna, 600, 900]],
      });

      expect(await stored()).toEqual([
        '3 Anna 420-900',
        '3 Ben 480-960',
        '5 Anna 420-900',
        '5 Ben 480-960',
        '6 Ben 480-960',
        '7 Anna 600-900',
      ]);
      expect(saved.days[2]?.shifts.map(({ displayName }) => displayName)).toEqual(
        ['Anna', 'Ben'],
      );
    });

    it('removes only the worked shifts that the page took out', async () => {
      const { version } = await service.getWeek(WEEK);
      const removed = [SUNDAY, WEDNESDAY];
      const days = Object.fromEntries(
        Object.entries(asShown).map(([date, shifts]) => [
          date,
          removed.includes(date) ? shifts.filter(([id]) => id !== ben) : shifts,
        ]),
      );
      await service.saveWeek(
        WEEK,
        {
          ...week(days),
          version,
          removedShifts: removed.map((date) => ({ date, staffMemberId: ben })),
        },
        adminId,
      );

      expect(await stored()).toEqual([
        '3 Anna 420-900',
        '5 Ben 480-960',
        '7 Anna 600-900',
      ]);
    });

    it('still removes the past shift of someone who works here', async () => {
      await save({ [MONDAY]: [[anna, 420, 900]] });

      expect(await stored()).toEqual([
        '3 Ben 480-960',
        '4 Anna 420-900',
        '5 Ben 480-960',
        '6 Ben 480-960',
      ]);
    });

    it('refuses them after today and changes nothing', async () => {
      const before = await stored();
      await expect(
        save({ ...asShown, [THURSDAY]: [[ben, 480, 960]] }),
      ).rejects.toMatchObject({
        status: 400,
        message:
          'Ben is no longer active. Set their days after today to Off, then save again.',
      });
      expect(await stored()).toEqual(before);
    });

    it('refuses a new shift for today', async () => {
      await prisma.scheduleShift.deleteMany({
        where: { staffMemberId: ben, shiftDate: new Date(WEDNESDAY) },
      });
      await expect(save(asShown)).rejects.toMatchObject({
        status: 400,
        message:
          'Ben is no longer active. Set their days from today on to Off, then save again.',
      });
    });

    it('leaves them out of the next week, which repeats this one', async () => {
      expect(await shown(NEXT_WEEK)).toEqual(['10 Anna', '14 Anna']);
    });
  });

  describe('when two people change the same week', () => {
    const changed = {
      status: 409,
      response: {
        reason: 'SCHEDULE_WEEK_CHANGED',
        message:
          'This week was saved again after you opened it. Load the saved schedule, then make your changes again.',
      },
    };
    const saveOn = (
      version: string | null | undefined,
      days: Record<string, Shift[]>,
    ) => service.saveWeek(WEEK, { ...week(days), version }, adminId);

    it('refuses the second save and keeps the first', async () => {
      await save({ [THURSDAY]: [[anna, 420, 900]] });
      const opened = await service.getWeek(WEEK);
      jest.setSystemTime(NOW.getTime() + 60_000);

      await saveOn(opened.version, { [THURSDAY]: [[anna, 480, 960]] });
      await expect(
        saveOn(opened.version, { [THURSDAY]: [[ben, 600, 900]] }),
      ).rejects.toMatchObject(changed);

      expect(await stored()).toEqual(['7 Anna 480-960']);
    });

    it('refuses the second first save of a week', async () => {
      expect((await service.getWeek(WEEK)).version).toBeNull();
      await saveOn(null, { [THURSDAY]: [[anna, 480, 960]] });
      await expect(
        saveOn(null, { [THURSDAY]: [[ben, 600, 900]] }),
      ).rejects.toMatchObject(changed);
      expect(await stored()).toEqual(['7 Anna 480-960']);
    });

    /** Until this many saves wait for a lock on a week. */
    const untilWaiting = async (count: number) => {
      for (let tries = 0; tries < 300; tries += 1) {
        const waiting = await prisma.$queryRaw<unknown[]>`
          SELECT pid FROM pg_stat_activity
          WHERE datname = current_database()
            AND wait_event_type = 'Lock'
            AND query ILIKE '%schedule_weeks%'
        `;
        if (waiting.length === count) return;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      throw new Error(`There were never ${count} saves waiting`);
    };
    const saveBothAtOnce = (version: string | null | undefined) => {
      jest.setSystemTime(NOW.getTime() + 60_000);
      return Promise.allSettled([
        saveOn(version, { [THURSDAY]: [[anna, 480, 960]] }),
        saveOn(version, { [THURSDAY]: [[ben, 600, 900]] }),
      ]);
    };
    const expectOneWinner = async (
      results: PromiseSettledResult<unknown>[],
    ) => {
      const refused = results.filter((result) => result.status === 'rejected');
      expect(refused).toHaveLength(1);
      expect(refused[0]).toMatchObject({ reason: changed });
      expect(await stored()).toHaveLength(1);
    };

    it('lets one of two saves win that wait for the same week', async () => {
      await save({ [THURSDAY]: [[anna, 420, 900]] });
      const { version } = await service.getWeek(WEEK);

      // Someone else holds the week, so both saves are under way before either
      // of them can finish.
      const results = await prisma.$transaction(async (holder) => {
        await holder.$queryRaw`
          SELECT id FROM schedule_weeks
          WHERE week_start_date = ${WEEK}::date
          FOR UPDATE
        `;
        const saves = saveBothAtOnce(version);
        await untilWaiting(2);
        return { saves };
      });
      await expectOneWinner(await results.saves);
    });

    it('lets one of two first saves of a week win', async () => {
      await expectOneWinner(await saveBothAtOnce(null));
    });

    it('answers with its own version when another save follows at once', async () => {
      const first = await saveOn(null, { [THURSDAY]: [[anna, 480, 960]] });
      // The other save comes right after this one is stored.
      const followed = new SchedulingService(
        new Proxy(prisma, {
          get: (target, key) =>
            key === '$transaction'
              ? async (work: never) => {
                  const answer = await target.$transaction(work);
                  jest.setSystemTime(NOW.getTime() + 120_000);
                  await saveOn(undefined, { [THURSDAY]: [[ben, 600, 900]] });
                  return answer;
                }
              : Reflect.get(target, key, target),
        }),
      );
      jest.setSystemTime(NOW.getTime() + 60_000);
      const mine = await followed.saveWeek(
        WEEK,
        { ...week({ [THURSDAY]: [[anna, 540, 960]] }), version: first.version },
        adminId,
      );

      expect(mine.days[4]?.shifts).toMatchObject([{ displayName: 'Anna' }]);
      await expect(
        saveOn(mine.version, { [THURSDAY]: [[anna, 600, 960]] }),
      ).rejects.toMatchObject(changed);
      expect(await stored()).toEqual(['7 Ben 600-900']);
    });

    it('saves again on the version that the last save gave', async () => {
      const first = await saveOn(null, { [THURSDAY]: [[anna, 480, 960]] });
      jest.setSystemTime(NOW.getTime() + 60_000);
      const second = await saveOn(first.version, {
        [THURSDAY]: [[anna, 540, 960]],
      });
      expect(second.version).not.toBe(first.version);
      expect(await stored()).toEqual(['7 Anna 540-960']);
    });

    it('accepts the same save again, because its answer can get lost', async () => {
      const days: Record<string, Shift[]> = { [THURSDAY]: [[anna, 480, 960]] };
      const first = await saveOn(null, days);
      jest.setSystemTime(NOW.getTime() + 60_000);
      expect((await saveOn(null, days)).version).toBe(first.version);
    });

    it('still replaces the week for a page that sends no version', async () => {
      await saveOn(null, { [THURSDAY]: [[anna, 480, 960]] });
      await saveOn(undefined, { [THURSDAY]: [[ben, 600, 900]] });
      expect(await stored()).toEqual(['7 Ben 600-900']);
    });
  });
});
