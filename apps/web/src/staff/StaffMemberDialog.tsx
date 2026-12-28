import { useRef, useState, type FormEvent } from 'react';
import type { StaffMember } from '@coffee-shop/shared';
import { amountForInput, currencyToCents } from '../compensation/money';
import { saveFailure } from '../saving/save-failure';
import { AmountInput } from '../ui/AmountInput';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Field } from '../ui/Field';
import { Notice } from '../ui/Notice';
import { SAVING_WARNING, useLeaveWarning } from '../ui/use-leave-warning';
import {
  createStaffMember,
  StaffApiError,
  updateStaffMember,
} from './api';

const NAME_REQUIRED = 'Name is required. Enter at least one visible character.';

export function StaffMemberDialog({
  member,
  onClose,
  onSaved,
}: {
  /** Null adds someone new. */
  member: StaffMember | null;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [name, setName] = useState(member?.displayName ?? '');
  const [baseSalary, setBaseSalary] = useState(
    member?.baseSalaryCents == null ? '' : amountForInput(member.baseSalaryCents),
  );
  const [isActive, setIsActive] = useState(member?.isActive ?? true);
  const [nameError, setNameError] = useState('');
  const [salaryError, setSalaryError] = useState('');
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  useLeaveWarning(saving, SAVING_WARNING);
  const nameRef = useRef<HTMLInputElement>(null);
  const salaryRef = useRef<HTMLInputElement>(null);

  function refuseName() {
    setNameError(NAME_REQUIRED);
    nameRef.current?.focus();
  }

  function refuseSalary(message: string) {
    setSalaryError(message);
    salaryRef.current?.focus();
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const displayName = name.trim();
    if (!displayName) {
      refuseName();
      return;
    }
    const salary = baseSalary.trim()
      ? currencyToCents(baseSalary, 'Base salary')
      : { cents: undefined };
    if (salary.error) {
      refuseSalary(salary.error);
      return;
    }

    setSaving(true);
    setFormError('');
    const input = {
      displayName,
      baseSalaryCents: salary.cents ?? null,
      isActive,
    };
    try {
      const saved = member
        ? await updateStaffMember(member.id, input)
        : await createStaffMember(input);
      onSaved(`${saved.displayName} was ${member ? 'updated' : 'added'}.`);
    } catch (error) {
      setSaving(false);
      const message = saveFailure(error, 'staff member').text;
      const lower = message.toLocaleLowerCase('en-US');
      if (
        error instanceof StaffApiError &&
        (error.field === 'baseSalaryCents' || lower.includes('basesalarycents'))
      ) {
        refuseSalary(message);
      } else if (lower.includes('displayname') || lower.includes('blank')) {
        refuseName();
      } else {
        setFormError(message);
      }
    }
  }

  return (
    <Dialog
      title={member ? 'Edit staff' : 'Add staff'}
      description={
        member
          ? 'Change this person’s name, base salary or status.'
          : 'Names appear in the roster exactly as saved.'
      }
      busy={saving}
      initialFocusRef={nameRef}
      onClose={onClose}
      onSubmit={save}
      actions={
        <>
          <Button
            onClick={() => {
              if (!saving) onClose();
            }}
          >
            Cancel
          </Button>
          <Button
            kind="primary"
            type="submit"
            busy={saving}
            busyText="Saving…"
          >
            {member ? 'Save changes' : 'Add staff'}
          </Button>
        </>
      }
    >
      {formError && <Notice tone="danger" title={formError} />}
      <Field
        id="staff-display-name"
        label="Name"
        required
        help="Use the name staff recognise at the register."
        error={nameError}
      >
        {(control) => (
          <input
            {...control}
            ref={nameRef}
            autoComplete="off"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              setNameError('');
              setFormError('');
            }}
          />
        )}
      </Field>
      <Field
        id="staff-base-salary"
        label="Base salary"
        help="Daily rate in PHP, up to 2 decimal places. Leave blank for no base salary; ₱0.00 is a rate of zero."
        error={salaryError}
      >
        {(control) => (
          <AmountInput
            {...control}
            ref={salaryRef}
            value={baseSalary}
            onChange={(event) => {
              setBaseSalary(event.target.value);
              setSalaryError('');
              setFormError('');
            }}
          />
        )}
      </Field>
      <Field id="staff-active-state" label="Status">
        {(control) => (
          <select
            {...control}
            value={String(isActive)}
            onChange={(event) => setIsActive(event.target.value === 'true')}
          >
            <option value="true">Active</option>
            <option value="false">Inactive</option>
          </select>
        )}
      </Field>
    </Dialog>
  );
}
