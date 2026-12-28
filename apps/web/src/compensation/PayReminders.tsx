import { Button } from '../ui/Button';
import { formatDate } from '../ui/format';
import { Notice } from '../ui/Notice';
import { dismissPayReminder, usePayReminders } from './pay-reminders';

const TITLES = {
  adjustment: 'Adjustment not confirmed',
  'daily record': 'Daily record not confirmed',
};

/** Saves without a clear answer, after their window closed or a reload. */
export function PayReminders() {
  return usePayReminders().map(({ id, what, days }) => (
    <Notice key={id} tone="danger" title={TITLES[what]}>
      <p>
        We could not confirm {what === 'adjustment' ? 'an' : 'a'} {what} for{' '}
        {days.map(formatDate).join(' or ')}. Check the {what}s for{' '}
        {days.map(formatDate).join(' and ')} before you add it again.
      </p>
      <div>
        <Button onClick={() => dismissPayReminder(id)}>Dismiss</Button>
      </div>
    </Notice>
  ));
}
