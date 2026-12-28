import { Button } from '../ui/Button';
import { formatDate } from '../ui/format';
import { Notice } from '../ui/Notice';
import type { CompensationDateRange } from './domain';
import { dismissPayReminder, usePayReminders } from './pay-reminders';

const TITLES = {
  adjustment: 'Adjustment not confirmed',
  'daily record': 'Daily record not confirmed',
};

/** The dates to set, when the lists do not show all of these days. */
function datesToSet(days: string[], { from, to }: CompensationDateRange) {
  if (days.every((day) => (!from || day >= from) && (!to || day <= to))) {
    return '';
  }
  const sorted = [...days].sort();
  const first = formatDate(sorted[0]!);
  const last = formatDate(sorted.at(-1)!);
  return first === last
    ? ` Set From and To to ${first} to see it.`
    : ` Set From to ${first} and To to ${last} to see it.`;
}

/** Saves without a clear answer, after their window closed or a reload. */
export function PayReminders({ shown }: { shown: CompensationDateRange }) {
  return usePayReminders().map(({ id, what, days }) => (
    <Notice key={id} tone="danger" title={TITLES[what]}>
      <p>
        We could not confirm {what === 'adjustment' ? 'an' : 'a'} {what} for{' '}
        {days.map(formatDate).join(' or ')}. Check the {what}s for{' '}
        {days.map(formatDate).join(' and ')} before you add it again.
        {datesToSet(days, shown)}
      </p>
      <div>
        <Button onClick={() => dismissPayReminder(id)}>Dismiss</Button>
      </div>
    </Notice>
  ));
}
