import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { weekStartFor, type ScheduleWeekView } from '@coffee-shop/shared';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { SaveScheduleWeekDto } from './scheduling.dto';

export interface ScheduledStaff {
  staffMemberId: string;
  displayName: string;
  isActive: boolean;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
@Injectable()
export class SchedulingService {
  constructor(private readonly prisma: PrismaService) {}
  async getWeek(weekStart: string): Promise<ScheduleWeekView> {
    this.validateSunday(weekStart);
    return this.readWeek(this.prisma, weekStart);
  }

  private async readWeek(
    client: Prisma.TransactionClient,
    weekStart: string,
  ): Promise<ScheduleWeekView> {
    const activeStaff = await client.staffMember.findMany({
      where: { isActive: true },
      select: { id: true, displayName: true },
      orderBy: { displayName: 'asc' },
    });
    let source: ScheduleWeekView['source'] = 'EMPTY';
    let copiedFromWeekStartDate: string | null = null;
    let week = await client.scheduleWeek.findFirst({
      where: { locationId: null, weekStartDate: this.date(weekStart) },
      include: {
        shifts: {
          include: {
            staffMember: { select: { displayName: true, isActive: true } },
          },
        },
        dayNotes: true,
      },
    });
    if (week) source = 'SAVED';
    else {
      week = await client.scheduleWeek.findFirst({
        where: {
          locationId: null,
          weekStartDate: { lt: this.date(weekStart) },
        },
        orderBy: { weekStartDate: 'desc' },
        include: {
          shifts: {
            include: {
              staffMember: { select: { displayName: true, isActive: true } },
            },
          },
          dayNotes: true,
        },
      });
      if (week) {
        source = 'COPIED';
        copiedFromWeekStartDate = this.iso(week.weekStartDate);
      }
    }
    const editable = this.editable(weekStart);
    // Today and the days before it keep everyone who worked them. After today,
    // and in a week copied forward, staff who are no longer active are left out,
    // because saving would refuse them (ADR 0020 §7).
    const today = this.today();
    const days = Array.from({ length: 7 }, (_, index) => {
      const date = this.addDays(weekStart, index);
      const sourceStart = week ? this.iso(week.weekStartDate) : weekStart;
      const sourceDate = this.addDays(sourceStart, index);
      const shifts = (week?.shifts ?? [])
        .filter(
          (shift) =>
            this.iso(shift.shiftDate) === sourceDate &&
            (shift.staffMember.isActive ||
              (source === 'SAVED' && date <= today)),
        )
        .map((shift) => ({
          staffMemberId: shift.staffMemberId,
          displayName: shift.staffMember.displayName,
          isActive: shift.staffMember.isActive,
          startMinute: shift.startMinute,
          endMinute: shift.endMinute,
        }))
        .sort(
          (a, b) =>
            a.startMinute - b.startMinute ||
            a.displayName.localeCompare(b.displayName),
        );
      const ids = new Set(shifts.map((shift) => shift.staffMemberId));
      return {
        date,
        eventNote:
          source === 'SAVED'
            ? (week?.dayNotes.find((note) => this.iso(note.noteDate) === date)
                ?.eventNote ?? null)
            : null,
        shifts,
        dayOff: activeStaff
          .filter((staff) => !ids.has(staff.id))
          .map((staff) => ({
            staffMemberId: staff.id,
            displayName: staff.displayName,
          })),
      };
    });
    return {
      weekStartDate: weekStart,
      source,
      copiedFromWeekStartDate,
      editable,
      version: source === 'SAVED' ? this.version(week) : null,
      days,
    };
  }

  /**
   * Who was on each date's schedule, for asking about past work. Unlike
   * `getWeek`, a saved week keeps people who are no longer active on every day.
   * A repeated week drops them, because they may have left long before.
   */
  async getScheduledStaff(
    dates: readonly string[],
  ): Promise<Map<string, ScheduledStaff[]>> {
    const scheduled = new Map<string, ScheduledStaff[]>();
    for (const weekStart of new Set(dates.map((date) => weekStartFor(date)))) {
      const week = await this.prisma.scheduleWeek.findFirst({
        where: {
          locationId: null,
          weekStartDate: { lte: this.date(weekStart) },
        },
        orderBy: { weekStartDate: 'desc' },
        select: {
          weekStartDate: true,
          shifts: {
            select: {
              shiftDate: true,
              staffMember: {
                select: { id: true, displayName: true, isActive: true },
              },
            },
            orderBy: [
              { startMinute: 'asc' },
              { staffMember: { displayName: 'asc' } },
            ],
          },
        },
      });
      if (!week) continue;
      const isSaved = this.iso(week.weekStartDate) === weekStart;
      for (const { shiftDate, staffMember } of week.shifts) {
        if (!isSaved && !staffMember.isActive) continue;
        const date = this.addDays(weekStart, shiftDate.getUTCDay());
        scheduled.set(date, [
          ...(scheduled.get(date) ?? []),
          {
            staffMemberId: staffMember.id,
            displayName: staffMember.displayName,
            isActive: staffMember.isActive,
          },
        ]);
      }
    }
    return scheduled;
  }

  async saveWeek(
    weekStart: string,
    input: SaveScheduleWeekDto,
    userId: string,
  ): Promise<ScheduleWeekView> {
    this.validateSunday(weekStart);
    if (!this.editable(weekStart))
      throw new ForbiddenException({
        reason: 'SCHEDULE_WEEK_READ_ONLY',
        message: 'Only this week and next week can be changed.',
      });
    const validDates = new Set(
      Array.from({ length: 7 }, (_, i) => this.addDays(weekStart, i)),
    );
    const staffIds = new Set(
      input.days.flatMap((day) =>
        day.shifts.map((shift) => shift.staffMemberId),
      ),
    );
    const staff = await this.prisma.staffMember.findMany({
      where: { id: { in: [...staffIds] } },
      select: { id: true, displayName: true, isActive: true },
    });
    const staffById = new Map(staff.map((person) => [person.id, person]));
    const today = this.today();
    const seenDates = new Set<string>();
    for (const day of input.days) {
      if (!validDates.has(day.date))
        throw new BadRequestException({
          field: 'date',
          message: 'Every date must be inside the selected week',
        });
      if (seenDates.has(day.date))
        throw new BadRequestException({
          field: 'date',
          message: 'Each date can appear only once',
        });
      seenDates.add(day.date);
      const seen = new Set<string>();
      for (const shift of day.shifts) {
        const person = staffById.get(shift.staffMemberId);
        if (!person) throw this.noLongerActive('Someone in this week', true);
        if (seen.has(shift.staffMemberId))
          throw new ConflictException({
            reason: 'DUPLICATE_SHIFT',
            message: 'A staff member can work only once per day',
          });
        seen.add(shift.staffMemberId);
        if (
          shift.startMinute < 0 ||
          shift.startMinute >= shift.endMinute ||
          shift.endMinute > 1440
        )
          throw new BadRequestException({
            field: 'endMinute',
            message: 'End time must be after start time on the same day',
          });
      }
      if (day.eventNote?.trim() && day.eventNote.trim().length > 200)
        throw new BadRequestException({
          field: 'eventNote',
          message: 'Event note must not exceed 200 characters',
        });
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        // Another save of this week waits here, so it compares with this one.
        await tx.$queryRaw`
          SELECT id FROM schedule_weeks
          WHERE location_id IS NULL AND week_start_date = ${weekStart}::date
          FOR UPDATE
        `;
        let week = await tx.scheduleWeek.findFirst({
          where: { locationId: null, weekStartDate: this.date(weekStart) },
          select: { id: true, updatedAt: true },
        });
        const worked = week
          ? await this.workedByInactive(tx, week.id, today)
          : new Map<string, string>();
        const kept = this.keptShifts(worked, input);
        if (
          input.version !== undefined &&
          input.version !== this.version(week)
        ) {
          // The page also repeats a save when its answer got lost on the way.
          if (week && (await this.holds(tx, week.id, input, kept)))
            return this.readWeek(tx, weekStart);
          throw this.weekChanged();
        }
        for (const { isActive, id, displayName } of staff) {
          if (isActive) continue;
          const refused = input.days.filter(
            ({ date, shifts }) =>
              date >= today &&
              !worked.has(`${date} ${id}`) &&
              shifts.some((shift) => shift.staffMemberId === id),
          );
          if (refused.length > 0)
            throw this.noLongerActive(
              displayName,
              refused.some(({ date }) => date === today),
            );
        }
        if (!week)
          week = await tx.scheduleWeek.create({
            data: {
              weekStartDate: this.date(weekStart),
              locationId: null,
              updatedByUserId: userId,
            },
            select: { id: true, updatedAt: true },
          });
        else
          await tx.scheduleWeek.update({
            where: { id: week.id },
            data: { updatedByUserId: userId },
          });
        await tx.scheduleShift.deleteMany({
          where: { weekId: week.id, id: { notIn: kept } },
        });
        await tx.scheduleDayNote.deleteMany({ where: { weekId: week.id } });
        const shifts = input.days.flatMap((day) =>
          day.shifts.map((shift) => ({
            weekId: week!.id,
            shiftDate: this.date(day.date),
            ...shift,
          })),
        );
        if (shifts.length) await tx.scheduleShift.createMany({ data: shifts });
        const notes = input.days
          .map((day) => ({ date: day.date, note: day.eventNote?.trim() ?? '' }))
          .filter((item) => item.note)
          .map((item) => ({
            weekId: week!.id,
            noteDate: this.date(item.date),
            eventNote: item.note,
          }));
        if (notes.length) await tx.scheduleDayNote.createMany({ data: notes });
        // Read here, so that a later save cannot slip into this answer.
        return this.readWeek(tx, weekStart);
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        // Shifts are checked for duplicates above, so a unique violation here is
        // another administrator saving the same week at the same moment.
        if (input.version !== undefined) throw this.weekChanged();
        throw new ConflictException({
          reason: 'SCHEDULE_WEEK_CONFLICT',
          message:
            'Someone else saved this week at the same time. Save again to replace their version with yours.',
        });
      }
      throw error;
    }
  }
  private version(week: { updatedAt: Date } | null) {
    return week?.updatedAt.toISOString() ?? null;
  }
  private weekChanged() {
    return new ConflictException({
      reason: 'SCHEDULE_WEEK_CHANGED',
      message:
        'This week was saved again after you opened it. Load the saved schedule, then make your changes again.',
    });
  }
  private noLongerActive(displayName: string, includesToday: boolean) {
    return new BadRequestException({
      field: 'staffMemberId',
      message: `${displayName} is no longer active. Set their days ${includesToday ? 'from today on' : 'after today'} to Off, then save again.`,
    });
  }
  /** The shifts up to today of people who are inactive now, by date and person. */
  private async workedByInactive(
    tx: Prisma.TransactionClient,
    weekId: string,
    today: string,
  ): Promise<Map<string, string>> {
    const shifts = await tx.scheduleShift.findMany({
      where: {
        weekId,
        shiftDate: { lte: this.date(today) },
        staffMember: { isActive: false },
      },
      select: { id: true, shiftDate: true, staffMemberId: true },
    });
    return new Map(
      shifts.map((shift) => [
        `${this.iso(shift.shiftDate)} ${shift.staffMemberId}`,
        shift.id,
      ]),
    );
  }
  /**
   * A page that was opened earlier may not know these shifts. So one goes only
   * when the page sends it again or says that it was taken out.
   */
  private keptShifts(
    worked: Map<string, string>,
    input: SaveScheduleWeekDto,
  ): string[] {
    const named = new Set(
      [
        ...input.days.flatMap(({ date, shifts }) =>
          shifts.map(({ staffMemberId }) => ({ date, staffMemberId })),
        ),
        ...(input.removedShifts ?? []),
      ].map(({ date, staffMemberId }) => `${date} ${staffMemberId}`),
    );
    return [...worked].flatMap(([key, id]) => (named.has(key) ? [] : [id]));
  }
  /** Whether the record already says what this save would write. */
  private async holds(
    tx: Prisma.TransactionClient,
    weekId: string,
    input: SaveScheduleWeekDto,
    kept: string[],
  ): Promise<boolean> {
    const [shifts, notes] = [
      await tx.scheduleShift.findMany({
        where: { weekId, id: { notIn: kept } },
      }),
      await tx.scheduleDayNote.findMany({ where: { weekId } }),
    ];
    const stored = [
      ...shifts.map((shift) =>
        JSON.stringify([
          this.iso(shift.shiftDate),
          shift.staffMemberId,
          shift.startMinute,
          shift.endMinute,
        ]),
      ),
      ...notes.map((note) =>
        JSON.stringify([this.iso(note.noteDate), note.eventNote]),
      ),
    ];
    const sent = input.days.flatMap((day) => [
      ...day.shifts.map((shift) =>
        JSON.stringify([
          day.date,
          shift.staffMemberId,
          shift.startMinute,
          shift.endMinute,
        ]),
      ),
      ...(day.eventNote?.trim()
        ? [JSON.stringify([day.date, day.eventNote.trim()])]
        : []),
    ]);
    return stored.sort().join() === sent.sort().join();
  }
  private validateSunday(value: string) {
    try {
      if (!DATE.test(value) || weekStartFor(value) !== value) throw new Error();
    } catch {
      throw new BadRequestException({
        field: 'weekStart',
        message: 'weekStart must be a Sunday in YYYY-MM-DD format',
      });
    }
  }
  private editable(value: string) {
    const current = weekStartFor(this.today());
    return value === current || value === this.addDays(current, 7);
  }
  private today() {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Manila',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  }
  private date(value: string) {
    return new Date(`${value}T00:00:00.000Z`);
  }
  private iso(value: Date) {
    return value.toISOString().slice(0, 10);
  }
  private addDays(value: string, amount: number) {
    const date = this.date(value);
    date.setUTCDate(date.getUTCDate() + amount);
    return this.iso(date);
  }
}
