import type { DrawerSalaryEntry } from '@coffee-shop/shared';
import { formatMoney } from '../ui/format';
import './drawer-salary.css';

/** For the owner only. Keep it out of the payslip that the person receives. */
export function DrawerSalaryNote({
  entries,
  staffMember,
  from,
  to,
}: {
  /** `null` when the drawer could not be checked. */
  entries: DrawerSalaryEntry[] | null;
  staffMember: { id: string; displayName: string };
  from: string;
  to: string;
}) {
  if (entries === null) {
    return (
      <p className="drawer-salary-warning drawer-salary-note">
        Could not check the drawer for {staffMember.displayName}.
      </p>
    );
  }
  const waiting = entries.filter(
    (entry) =>
      entry.status === 'UNCONFIRMED' &&
      entry.staffMemberId === staffMember.id &&
      entry.businessDate >= from &&
      entry.businessDate <= to,
  );
  if (waiting.length === 0) return null;
  const total = waiting.reduce((sum, { amountCents }) => sum + amountCents, 0);
  return (
    <p className="drawer-salary-warning drawer-salary-note">
      {formatMoney(total)} taken from the drawer is not confirmed for{' '}
      {staffMember.displayName}.
    </p>
  );
}
