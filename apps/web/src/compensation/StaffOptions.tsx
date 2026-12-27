import type { StaffMember } from '@coffee-shop/shared';

export function activeFirst(staff: readonly StaffMember[]): StaffMember[] {
  return [
    ...staff.filter((member) => member.isActive),
    ...staff.filter((member) => !member.isActive),
  ];
}

/** People who left can still be owed pay, so they are listed, after the rest. */
export function StaffOptions({ staff }: { staff: readonly StaffMember[] }) {
  return activeFirst(staff).map((member) => (
    <option value={member.id} key={member.id}>
      {member.displayName}
      {member.isActive ? '' : ' (No longer active)'}
    </option>
  ));
}
