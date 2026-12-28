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

    it('shows their shifts before today and does not offer them again', async () => {
      expect(await shown()).toEqual([
        '3 Anna',
        '3 Ben (inactive)',
        '5 Ben (inactive)',
        '7 Anna',
      ]);
      const { days } = await service.getWeek(WEEK);
      expect(days.flatMap((day) => day.dayOff)).not.toContainEqual(
        expect.objectContaining({ staffMemberId: ben }),
      );
    });

    it('saves the week as the page shows it', async () => {
      await save({
        [SUNDAY]: [
          [anna, 420, 900],
          [ben, 480, 960],
        ],
        [TUESDAY]: [[ben, 480, 960]],
        [THURSDAY]: [[anna, 600, 900]],
      });

      expect(await stored()).toEqual([
        '3 Anna 420-900',
        '3 Ben 480-960',
        '5 Ben 480-960',
        '7 Anna 600-900',
      ]);
    });

    it('keeps the past shifts that an older page does not send', async () => {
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
        '7 Anna 600-900',
      ]);
      expect(saved.days[2]?.shifts.map(({ displayName }) => displayName)).toEqual(
        ['Anna', 'Ben'],
      );
    });

    it('still removes the past shift of someone who works here', async () => {
      await save({ [MONDAY]: [[anna, 420, 900]] });

      expect(await stored()).toEqual([
        '3 Ben 480-960',
        '4 Anna 420-900',
        '5 Ben 480-960',
      ]);
    });

    it('refuses them from today on and changes nothing', async () => {
      const before = await stored();
      await expect(
        save({ [SUNDAY]: [], [WEDNESDAY]: [[ben, 480, 960]] }),
      ).rejects.toMatchObject({
        status: 400,
        message:
          'Ben is no longer active. Set their days from today on to Off, then save again.',
      });
      expect(await stored()).toEqual(before);
    });

    it('leaves them out of the next week, which repeats this one', async () => {
      expect(await shown(NEXT_WEEK)).toEqual(['10 Anna', '14 Anna']);
    });
  });
});
