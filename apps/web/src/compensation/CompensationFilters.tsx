import type { StaffMember } from '@coffee-shop/shared';
import { Button } from '../ui/Button';
import { Field } from '../ui/Field';
import { FilterBar } from '../ui/FilterBar';
import { CutoffStepper } from './CutoffStepper';
import type { CompensationDateRange } from './domain';

export interface CompensationFilter extends CompensationDateRange {
  staffMemberId: string;
}

/** Empty when the dates can be used. An open start or end can. */
export function filterDateError({ from, to }: CompensationDateRange): string {
  return from && to && from > to
    ? 'The To date must be on or after the From date.'
    : '';
}

export function CompensationFilters({
  label,
  staff,
  value,
  onChange,
}: {
  label: string;
  staff: readonly StaffMember[];
  value: CompensationFilter;
  onChange: (value: CompensationFilter) => void;
}) {
  return (
    <FilterBar
      label={label}
      actions={
        <Button
          onClick={() => onChange({ staffMemberId: '', from: '', to: '' })}
        >
          Clear filters
        </Button>
      }
    >
      <Field label="Staff member">
        {(control) => (
          <select
            {...control}
            value={value.staffMemberId}
            onChange={(event) =>
              onChange({ ...value, staffMemberId: event.target.value })
            }
          >
            <option value="">All staff</option>
            {staff.map((member) => (
              <option value={member.id} key={member.id}>
                {member.displayName}
                {member.isActive ? '' : ' (inactive)'}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="From" className="is-date">
        {(control) => (
          <input
            {...control}
            type="date"
            value={value.from}
            onChange={(event) => onChange({ ...value, from: event.target.value })}
          />
        )}
      </Field>
      <Field label="To" className="is-date" error={filterDateError(value)}>
        {(control) => (
          <input
            {...control}
            type="date"
            value={value.to}
            onChange={(event) => onChange({ ...value, to: event.target.value })}
          />
        )}
      </Field>
      <CutoffStepper
        range={value}
        onChange={(range) => onChange({ ...value, ...range })}
      />
    </FilterBar>
  );
}
