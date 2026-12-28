import { formatShiftTime, type ScheduleWeekView } from '@coffee-shop/shared';
import { formatDay } from '../ui/format';

/** One cell of the week that someone changed, and what they put there. */
export interface ScheduleChange {
  date: string;
  /** Null for the event note of the day. */
  staffMemberId: string | null;
  name: string;
  value: string;
}

const OFF = 'Off';

function valueAt(
  week: ScheduleWeekView,
  { date, staffMemberId }: Pick<ScheduleChange, 'date' | 'staffMemberId'>,
): string {
  const day = week.days.find((item) => item.date === date);
  if (staffMemberId === null) return day?.eventNote?.trim() || 'None';
  const shift = day?.shifts.find(
    (item) => item.staffMemberId === staffMemberId,
  );
  return shift
    ? `${formatShiftTime(shift.startMinute)} to ${formatShiftTime(shift.endMinute)}`
    : OFF;
}

export function changesBetween(
  before: ScheduleWeekView,
  after: ScheduleWeekView,
): ScheduleChange[] {
  const cells = after.days.flatMap(({ date, shifts }) => {
    const shiftsBefore =
      before.days.find((day) => day.date === date)?.shifts ?? [];
    const names = new Map<string | null, string>([[null, 'Event note']]);
    for (const shift of [...shiftsBefore, ...shifts])
      names.set(shift.staffMemberId, shift.displayName);
    return [...names].map(([staffMemberId, name]) => ({
      date,
      staffMemberId,
      name,
      value: valueAt(after, { date, staffMemberId }),
    }));
  });
  return changesMissingFrom(before, cells);
}

export function changesMissingFrom(
  week: ScheduleWeekView,
  changes: ScheduleChange[],
): ScheduleChange[] {
  return changes.filter((change) => valueAt(week, change) !== change.value);
}

/** The newer change wins where both have the same cell. */
export function mergeChanges(
  older: ScheduleChange[],
  newer: ScheduleChange[],
): ScheduleChange[] {
  const key = (change: ScheduleChange) =>
    `${change.date} ${change.staffMemberId}`;
  const replaced = new Set(newer.map(key));
  return [...older.filter((change) => !replaced.has(key(change))), ...newer].sort(
    (a, b) => a.date.localeCompare(b.date),
  );
}

export function removedShifts(changes: ScheduleChange[]) {
  return changes.flatMap(({ date, staffMemberId, value }) =>
    staffMemberId !== null && value === OFF ? [{ date, staffMemberId }] : [],
  );
}

export function changeText({ date, name, value }: ScheduleChange): string {
  return `${name}, ${formatDay(date)}: ${value}`;
}
