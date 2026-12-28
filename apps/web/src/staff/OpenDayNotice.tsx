import { useEffect, useState } from 'react';
import { shopDate } from '../reporting/format';
import { formatFullDate, formatMoment } from '../ui/format';
import type { TillBusinessDay } from './StaffWorkspace';

const CLOCK_MS = 60_000;
const SHOP_OFFSET_HOURS = 8;
/** Until this hour the day before is still being closed. */
const LATE_CLOSING_ENDS = 4;

function shopHour(now: Date): number {
  return (now.getUTCHours() + SHOP_OFFSET_HOURS) % 24;
}

function noticeText(day: TillBusinessDay | null, now: Date): string | null {
  if (!day?.isOpen || !day.businessDate) return null;
  const isToday = day.businessDate === shopDate(now);
  const date = formatFullDate(day.businessDate);
  if (day.reopening) {
    const { reason, reopenedAt, reopenedByName } = day.reopening;
    return [
      `${date} is open again.`,
      !isToday && 'Everything you save goes into that day, not today.',
      `Reopened by ${reopenedByName} on ${formatMoment(reopenedAt)}: ${reason}`,
    ]
      .filter(Boolean)
      .join(' ');
  }
  if (isToday) return null;
  return shopHour(now) < LATE_CLOSING_ENDS
    ? `The open day is ${date}.`
    : `The open day is ${date}. Close it before you start today.`;
}

/** Says on every till screen when sales do not go into today. */
export function OpenDayNotice({ day }: { day: TillBusinessDay | null }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), CLOCK_MS);
    return () => window.clearInterval(timer);
  }, []);
  // The clock of a tablet that slept is behind until its next tick.
  useEffect(() => setNow(new Date()), [day]);

  const text = noticeText(day, now);
  return (
    <div aria-live="polite" aria-atomic="true">
      {text && <p className="open-day-notice">{text}</p>}
    </div>
  );
}
