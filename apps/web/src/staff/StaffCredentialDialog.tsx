import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import type {
  StaffMember,
  UpdateStaffCredentialsInput,
  UpdateStaffCredentialsResponse,
} from '@coffee-shop/shared';
import { isRefusal } from '../saving/save-failure';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { ErrorSummary } from '../ui/ErrorSummary';
import { Field } from '../ui/Field';
import { Notice } from '../ui/Notice';
import { SAVING_WARNING, useLeaveWarning } from '../ui/use-leave-warning';
import { StaffApiError, updateStaffCredentials } from './api';

type CredentialField = 'password' | 'pin';
type CredentialErrors = Partial<Record<CredentialField, string>>;

interface CredentialDraft {
  password: string;
  pin: string;
}

interface Refusal {
  title: string;
  message: string;
}

const EMPTY_DRAFT: CredentialDraft = { password: '', pin: '' };
const PASSWORD_REQUIRED = 'Enter a new password with at least 1 character.';
const PIN_INVALID = 'Enter exactly four digits using 0 to 9 only.';
const CREDENTIAL_REQUIRED = 'Enter a new password, a new PIN, or both.';

function serverValidationErrors(error: StaffApiError): CredentialErrors {
  const errors: CredentialErrors = {};
  if (error.field === 'password') errors.password = PASSWORD_REQUIRED;
  if (error.field === 'pin') errors.pin = PIN_INVALID;

  for (const message of error.messages) {
    const lower = message.toLocaleLowerCase('en-US');
    if (lower.includes('password')) errors.password = PASSWORD_REQUIRED;
    if (lower.includes('pin')) errors.pin = PIN_INVALID;
  }
  return errors;
}

function successCopy(
  result: UpdateStaffCredentialsResponse,
  member: StaffMember,
): { title: string; message: string } {
  const account = member.accountUsername ?? 'the linked login account';
  if (result.passwordChanged && result.pinChanged) {
    return {
      title: 'Password and PIN replaced',
      message: `${member.displayName}'s password and PIN were replaced for account ${account}. The new password and PIN are active for future use.`,
    };
  }
  if (result.passwordChanged) {
    return {
      title: 'Password replaced',
      message: `${member.displayName}'s password was replaced for account ${account}. The new password is active for future sign-ins.`,
    };
  }
  return {
    title: 'PIN replaced',
    message: `${member.displayName}'s PIN was replaced for account ${account}. The new PIN is active for future PIN sign-ins and cashier selection.`,
  };
}

export function StaffCredentialDialog({
  member,
  onClose,
  onUpdated,
}: {
  member: StaffMember;
  onClose: (changed: boolean) => void;
  onUpdated: (member: StaffMember) => void;
}) {
  const [draft, setDraft] = useState<CredentialDraft>(EMPTY_DRAFT);
  const [errors, setErrors] = useState<CredentialErrors>({});
  const [formError, setFormError] = useState('');
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [shown, setShown] = useState<CredentialField | null>(null);
  const [saving, setSaving] = useState(false);
  useLeaveWarning(saving, SAVING_WARNING);
  const [success, setSuccess] =
    useState<UpdateStaffCredentialsResponse | null>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const doneButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (success) doneButtonRef.current?.focus();
  }, [success]);

  function updateField(field: CredentialField, value: string) {
    setDraft((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
    setFormError('');
    setRefusal(null);
  }

  function focusFirstError(nextErrors: CredentialErrors) {
    const field = nextErrors.pin && !nextErrors.password ? 'pin' : 'password';
    document.getElementById(`staff-credential-${field}`)?.focus();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const nextErrors: CredentialErrors = {};
    if (draft.pin && !/^\d{4}$/.test(draft.pin)) nextErrors.pin = PIN_INVALID;

    const neitherEntered = !draft.password && !draft.pin;
    setFormError(neitherEntered ? CREDENTIAL_REQUIRED : '');
    if (Object.keys(nextErrors).length > 0 || neitherEntered) {
      setErrors(nextErrors);
      focusFirstError(nextErrors);
      return;
    }

    const input: UpdateStaffCredentialsInput = {};
    if (draft.password) input.password = draft.password;
    if (draft.pin) input.pin = draft.pin;

    setSaving(true);
    setErrors({});
    setFormError('');
    setRefusal(null);
    try {
      const updated = await updateStaffCredentials(member.id, input);
      setDraft(EMPTY_DRAFT);
      setSuccess(updated);
      onUpdated(updated.staffMember);
    } catch (error) {
      if (error instanceof StaffApiError && error.status === 400) {
        const validationErrors = serverValidationErrors(error);
        if (Object.keys(validationErrors).length > 0) {
          setErrors(validationErrors);
          focusFirstError(validationErrors);
        } else {
          setRefusal({
            title: 'Password or PIN was refused',
            message: `Nothing changed. The previous password and PIN still work. ${error.messages.join(' ')}`,
          });
        }
      } else if (
        error instanceof StaffApiError &&
        error.status === 409 &&
        error.reason === 'STAFF_MEMBER_HAS_NO_ACCOUNT'
      ) {
        setRefusal({
          title: 'No login account',
          message: `Nothing was changed. ${member.displayName} does not have a login account, so there is no password or PIN to replace.`,
        });
      } else if (error instanceof StaffApiError && error.status === 404) {
        setRefusal({
          title: 'Staff member not found',
          message: 'Nothing was changed. This staff member no longer exists. Refresh the staff list before trying again.',
        });
      } else if (error instanceof StaffApiError && error.status === 403) {
        setRefusal({
          title: 'Access denied',
          message: 'Nothing was changed. Administrator access is required to replace a staff password or PIN.',
        });
      } else if (!isRefusal(error)) {
        const replaced = [draft.password && 'password', draft.pin && 'PIN']
          .filter(Boolean)
          .join(' and ');
        setRefusal({
          title: 'Changes not confirmed',
          message: `We could not confirm that the new ${replaced} ${draft.password && draft.pin ? 'were' : 'was'} saved. The old one may not work any more. When the connection is back, sign in with the new ${replaced} to check.`,
        });
      } else {
        setRefusal({
          title: 'Password or PIN could not be saved',
          message: 'Nothing changed. The previous password and PIN still work. Try again. If the problem continues, contact the system administrator.',
        });
      }
    } finally {
      setSaving(false);
    }
  }

  const errorItems = [
    ...(formError
      ? [{ id: 'staff-credential-password', message: formError }]
      : []),
    ...(Object.entries(errors) as [CredentialField, string][])
      .filter(([, message]) => Boolean(message))
      .map(([field, message]) => ({ id: `staff-credential-${field}`, message })),
  ];
  const showButton = (field: CredentialField, name: string) => (
    <Button
      aria-label={`${shown === field ? 'Hide' : 'Show'} ${name}`}
      onClick={() => setShown(shown === field ? null : field)}
    >
      {shown === field ? 'Hide' : 'Show'}
    </Button>
  );
  const successMessage = success ? successCopy(success, member) : null;

  return (
    <Dialog
      title="Replace password or PIN"
      description={
        <>
          Replace the password or PIN of <strong>{member.displayName}</strong>.
          Login account: <strong>{member.accountUsername}</strong>. Saving a
          new password or PIN signs out the tills that use this account, at
          their next action.
        </>
      }
      busy={saving}
      initialFocusRef={passwordRef}
      onClose={() => onClose(Boolean(success))}
      onSubmit={success ? undefined : submit}
      actions={
        success ? (
          <Button
            ref={doneButtonRef}
            kind="primary"
            onClick={() => onClose(true)}
          >
            Done
          </Button>
        ) : (
          <>
            <Button
              onClick={() => {
                if (!saving) onClose(false);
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
              Save password or PIN
            </Button>
          </>
        )
      }
    >
      {successMessage ? (
        <div className="staff-window-result" role="status">
          <h3>{successMessage.title}</h3>
          <p>{successMessage.message}</p>
          <p className="staff-window-note">
            Tills signed in with this account are signed out at their next action.
          </p>
          {success?.pinChanged && (
            <p className="staff-window-note">
              If this person is the active cashier on another till, choose them
              there again with the new PIN.
            </p>
          )}
        </div>
      ) : (
        <>
          <ErrorSummary
            title="Check the following before saving:"
            items={errorItems}
          />
          {refusal && (
            <Notice tone="danger" title={refusal.title} takeFocus>
              <p>{refusal.message}</p>
            </Notice>
          )}
          <Field
            id="staff-credential-password"
            label="New password"
            help={
              <>
                <span>Leave blank to keep the password unchanged. A new password must contain at least 1 character. Spaces are preserved exactly and are not trimmed.</span>
                <span className="staff-credential-state">
                  Password:{' '}
                  {draft.password ? 'will be replaced' : 'will not change'}
                </span>
              </>
            }
            error={errors.password}
          >
            {(control) => (
              <div className="staff-field-row">
                <input
                  {...control}
                  ref={passwordRef}
                  type={shown === 'password' ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={draft.password}
                  onChange={(event) =>
                    updateField('password', event.target.value)
                  }
                />
                {showButton('password', 'password')}
              </div>
            )}
          </Field>
          <Field
            id="staff-credential-pin"
            label="New PIN"
            help={
              <>
                <span>Leave blank to keep the PIN unchanged. To replace or set it, enter exactly four digits from 0 to 9.</span>
                <span className="staff-credential-state">
                  PIN:{' '}
                  {draft.pin ? 'will be replaced' : 'will not change'}
                </span>
              </>
            }
            error={errors.pin}
          >
            {(control) => (
              <div className="staff-field-row">
                <input
                  {...control}
                  type={shown === 'pin' ? 'text' : 'password'}
                  inputMode="numeric"
                  autoComplete="off"
                  value={draft.pin}
                  onChange={(event) => updateField('pin', event.target.value)}
                />
                {showButton('pin', 'PIN')}
              </div>
            )}
          </Field>
        </>
      )}
    </Dialog>
  );
}
