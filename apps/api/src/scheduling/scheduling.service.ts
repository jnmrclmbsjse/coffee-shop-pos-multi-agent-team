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
    const activeStaff = await this.prisma.staffMember.findMany({
      where: { isActive: true },
      select: { id: true, displayName: true },
      orderBy: { displayName: 'asc' },
    });
    let source: ScheduleWeekView['source'] = 'EMPTY';
    let copiedFromWeekStartDate: string | null = null;
    let week = await this.prisma.scheduleWeek.findFirst({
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
      week = await this.prisma.scheduleWeek.findFirst({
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
    // The days before today are history and keep everyone who worked them. From
    // today on, and in a week copied forward, staff who are no longer active are
    // left out, because saving would refuse them (ADR 0020 §7).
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
              (source === 'SAVED' && date < today)),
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
        if (!person || (!person.isActive && day.date >= today))
          throw new BadRequestException({
            field: 'staffMemberId',
            message: `${person?.displayName ?? 'Someone in this week'} is no longer active. Set their days from today on to Off, then save again.`,
          });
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
      await this.prisma.$transaction(async (tx) => {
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
        const kept = week
          ? await this.unsentPastShifts(tx, week.id, input, today)
          : [];
        if (
          input.version !== undefined &&
          input.version !== this.version(week)
        ) {
          // The page also repeats a save when its answer got lost on the way.
          if (week && (await this.holds(tx, week.id, input, kept))) return;
          throw this.weekChanged();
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
    return this.getWeek(weekStart);
  }
  private version(week: { updatedAt: Date } | null) {
    return week?.updatedAt.toISOString() ?? null;
  }
  private weekChanged() {
    return new ConflictException({
      reason: 'SCHEDULE_WEEK_CHANGED',
      message:
        'Someone saved this week after you opened it. Load the newest week, then make your changes again.',
    });
  }
  /**
   * The page may be older than the moment someone became inactive, and then it
   * does not send the shifts they worked. Those stay as they are.
   */
  private async unsentPastShifts(
    tx: Prisma.TransactionClient,
    weekId: string,
    input: SaveScheduleWeekDto,
    today: string,
  ): Promise<string[]> {
    const sent = new Set(
      input.days.flatMap((day) =>
        day.shifts.map((shift) => `${day.date} ${shift.staffMemberId}`),
      ),
    );
    const worked = await tx.scheduleShift.findMany({
      where: {
        weekId,
        shiftDate: { lt: this.date(today) },
        staffMember: { isActive: false },
      },
      select: { id: true, shiftDate: true, staffMemberId: true },
    });
    return worked
      .filter(
        (shift) =>
          !sent.has(`${this.iso(shift.shiftDate)} ${shift.staffMemberId}`),
      )
      .map((shift) => shift.id);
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
