import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import type {
  CreateStaffAccountInput,
  CreateStaffAccountResponse,
  StaffMember,
} from '@coffee-shop/shared';
import { isRefusal, saveFailure, type SaveFailure } from '../saving/save-failure';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { ErrorSummary } from '../ui/ErrorSummary';
import { Field } from '../ui/Field';
import { Notice } from '../ui/Notice';
import { SAVING_WARNING, useLeaveWarning } from '../ui/use-leave-warning';
import { createStaffAccount, StaffApiError } from './api';

type AccountField = 'username' | 'displayName' | 'password' | 'pin';
type AccountErrors = Partial<Record<AccountField, string>>;

interface AccountDraft {
  username: string;
  displayName: string;
  password: string;
  pin: string;
}

interface AccountSuccess extends CreateStaffAccountResponse {
  linkedStaffName: string;
  pinSet: boolean;
}

const USERNAME_REQUIRED = 'Enter a username.';
const USERNAME_SPACES = 'Enter a username that is not only spaces.';
const USERNAME_TAKEN =
  'That username is already in use. Usernames ignore uppercase letters and spaces at the beginning or end.';
const PASSWORD_REQUIRED = 'Enter a password.';
const PIN_LENGTH = 'Enter exactly 4 digits, or leave the PIN blank.';
const PIN_DIGITS = 'Use digits only, or leave the PIN blank.';

function validateAccount(draft: AccountDraft): AccountErrors {
  const errors: AccountErrors = {};
  if (!draft.username) errors.username = USERNAME_REQUIRED;
  else if (!draft.username.trim()) errors.username = USERNAME_SPACES;
  if (!draft.password) errors.password = PASSWORD_REQUIRED;
  if (draft.pin && !/^\d+$/.test(draft.pin)) errors.pin = PIN_DIGITS;
  else if (draft.pin && draft.pin.length !== 4) errors.pin = PIN_LENGTH;
  return errors;
}

function notCreated(text: string): SaveFailure {
  return { title: 'No account was created.', text };
}

function serverValidationErrors(error: StaffApiError): AccountErrors {
  const errors: AccountErrors = {};
  for (const message of error.messages) {
    const lower = message.toLocaleLowerCase('en-US');
    if (lower.includes('username')) errors.username = USERNAME_REQUIRED;
    else if (lower.includes('password')) errors.password = PASSWORD_REQUIRED;
    else if (lower.includes('pin')) errors.pin = PIN_LENGTH;
    else if (lower.includes('displayname')) {
      errors.displayName = 'Enter a display name, or leave it blank.';
    }
  }
  return errors;
}

export function StaffAccountDialog({
  member,
  onClose,
}: {
  member: StaffMember;
  onClose: (created: boolean) => void;
}) {
  const [draft, setDraft] = useState<AccountDraft>({
    username: '',
    displayName: member.displayName,
    password: '',
    pin: '',
  });
  const [errors, setErrors] = useState<AccountErrors>({});
  const [dialogError, setDialogError] = useState<SaveFailure | null>(null);
  const [saving, setSaving] = useState(false);
  useLeaveWarning(saving, SAVING_WARNING);
  const [showPassword, setShowPassword] = useState(false);
  const [success, setSuccess] = useState<AccountSuccess | null>(null);
  const usernameRef = useRef<HTMLInputElement>(null);
  const doneButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (success) doneButtonRef.current?.focus();
  }, [success]);

  function updateField(field: AccountField, value: string) {
    setDraft((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
    setDialogError(null);
  }

  function focusFirstError(nextErrors: AccountErrors) {
    const firstField = (['username', 'displayName', 'password', 'pin'] as const)
      .find((field) => Boolean(nextErrors[field]));
    document.getElementById(`staff-account-${firstField}`)?.focus();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const clientErrors = validateAccount(draft);
    if (Object.keys(clientErrors).length > 0) {
      setErrors(clientErrors);
      focusFirstError(clientErrors);
      return;
    }

    const input: CreateStaffAccountInput = {
      username: draft.username.trim().toLocaleLowerCase('en-US'),
      password: draft.password,
    };
    const displayName = draft.displayName.trim();
    if (displayName) input.displayName = displayName;
    if (draft.pin) input.pin = draft.pin;

    setSaving(true);
    setErrors({});
    setDialogError(null);
    try {
      const created = await createStaffAccount(member.id, input);
      setSuccess({
        ...created,
        linkedStaffName: member.displayName,
        pinSet: Boolean(input.pin),
      });
      setDraft({ username: '', displayName: '', password: '', pin: '' });
      setShowPassword(false);
    } catch (error) {
      if (error instanceof StaffApiError && error.status === 400) {
        const nextErrors = serverValidationErrors(error);
        if (Object.keys(nextErrors).length > 0) {
          setErrors(nextErrors);
          focusFirstError(nextErrors);
        } else {
          setDialogError(notCreated(error.messages.join(' ')));
        }
      } else if (
        error instanceof StaffApiError &&
        error.status === 409 &&
        (error.field === 'username' || error.reason === 'USERNAME_TAKEN')
      ) {
        const nextErrors = { username: USERNAME_TAKEN };
        setErrors(nextErrors);
        focusFirstError(nextErrors);
      } else if (
        error instanceof StaffApiError &&
        error.reason === 'STAFF_MEMBER_ALREADY_HAS_ACCOUNT'
      ) {
        setDialogError(
          notCreated(
            'This staff member already has a login account. Nothing was created or changed.',
          ),
        );
      } else if (
        error instanceof StaffApiError &&
        error.reason === 'STAFF_MEMBER_INACTIVE'
      ) {
        setDialogError(
          notCreated(
            'This staff member is inactive. Activate the staff member before creating an account. Nothing was created or changed.',
          ),
        );
      } else {
        const failure = saveFailure(error, 'login account');
        setDialogError(
          isRefusal(error) ? notCreated(failure.text) : failure,
        );
      }
    } finally {
      setSaving(false);
    }
  }

  const errorItems = (Object.entries(errors) as [AccountField, string][])
    .filter(([, message]) => Boolean(message))
    .map(([field, message]) => ({ id: `staff-account-${field}`, message }));

  return (
    <Dialog
      title="Create login account"
      description={
        <>
          Create an account linked to <strong>{member.displayName}</strong>.
        </>
      }
      busy={saving}
      initialFocusRef={usernameRef}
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
              Create account
            </Button>
          </>
        )
      }
    >
      {success ? (
        <div className="staff-window-result" role="status">
          <h3>Login account created</h3>
          <p>The account is ready to use.</p>
          <dl>
            <div>
              <dt>Username</dt>
              <dd>{success.username}</dd>
            </div>
            <div>
              <dt>Linked staff member</dt>
              <dd>{success.linkedStaffName}</dd>
            </div>
            <div>
              <dt>PIN set</dt>
              <dd>{success.pinSet ? 'Yes' : 'No'}</dd>
            </div>
          </dl>
          <p className="staff-window-note">The password and PIN are not shown.</p>
        </div>
      ) : (
        <>
          <ErrorSummary
            title={
              errorItems.length === 1
                ? 'There is a problem.'
                : 'Review the fields below.'
            }
            items={errorItems}
          />
          {dialogError && (
            <Notice tone="danger" title={dialogError.title} takeFocus>
              <p>{dialogError.text}</p>
            </Notice>
          )}
          <Field
            id="staff-account-username"
            label="Username"
            required
            help="Spaces at the beginning and end are removed, and uppercase letters do not make a username different."
            error={errors.username}
          >
            {(control) => (
              <input
                {...control}
                ref={usernameRef}
                autoComplete="username"
                value={draft.username}
                onChange={(event) => updateField('username', event.target.value)}
              />
            )}
          </Field>
          <Field
            id="staff-account-displayName"
            label="Display name"
            help="Optional. Prefilled from the staff roster and can be changed."
            error={errors.displayName}
          >
            {(control) => (
              <input
                {...control}
                autoComplete="name"
                value={draft.displayName}
                onChange={(event) =>
                  updateField('displayName', event.target.value)
                }
              />
            )}
          </Field>
          <Field
            id="staff-account-password"
            label="Password"
            required
            help="At least 1 character. Passwords are case-sensitive, and spaces are preserved exactly."
            error={errors.password}
          >
            {(control) => (
              <div className="staff-field-row">
                <input
                  {...control}
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={draft.password}
                  onChange={(event) =>
                    updateField('password', event.target.value)
                  }
                />
                <Button
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  onClick={() => setShowPassword((current) => !current)}
                >
                  {showPassword ? 'Hide' : 'Show'}
                </Button>
              </div>
            )}
          </Field>
          <Field
            id="staff-account-pin"
            label="PIN"
            help="Optional. Use exactly 4 digits. Leave blank if PIN sign-in is not needed. PIN sign-in becomes available on this device after the first username and password sign-in."
            error={errors.pin}
          >
            {(control) => (
              <input
                {...control}
                inputMode="numeric"
                autoComplete="off"
                value={draft.pin}
                onChange={(event) => updateField('pin', event.target.value)}
              />
            )}
          </Field>
        </>
      )}
    </Dialog>
  );
}
