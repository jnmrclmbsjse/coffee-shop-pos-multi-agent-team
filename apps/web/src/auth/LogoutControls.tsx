import { useRef, useState, type RefObject } from 'react';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { signOutQuestion } from '../saving/unconfirmed-mark';
import { confirmLeave } from '../ui/use-leave-warning';
import { useAuth } from './AuthContext';
import { logout } from './api';

const LOGOUT_FAILURE = 'Sign out failed. Check the connection and try again.';

function SignOutIcon() {
  return (
    <svg className="sign-out-icon" viewBox="0 0 18 18" aria-hidden="true">
      <path d="M7 3H3.5v12H7M10.5 5.5 14 9l-3.5 3.5M6 9h8" />
    </svg>
  );
}

function SignOutButton({
  busy,
  onClick,
  describedBy,
  buttonRef,
}: {
  busy: boolean;
  onClick: () => void;
  describedBy?: string;
  buttonRef: RefObject<HTMLButtonElement | null>;
}) {
  return (
    <button
      ref={buttonRef}
      className="sign-out-button"
      type="button"
      disabled={busy}
      aria-busy={busy}
      aria-label={busy ? 'Signing out' : 'Sign out'}
      aria-describedby={describedBy}
      onClick={onClick}
    >
      <span className="sign-out-button-content">
        {busy ? (
          <span className="spinner" aria-hidden="true" />
        ) : (
          <SignOutIcon />
        )}
        <span>{busy ? 'Signing out…' : 'Sign out'}</span>
      </span>
    </button>
  );
}

/**
 * The sign-out of the owner pages. The page holds it, because the menu beside
 * the page and the one of a phone each show their own button for it.
 */
export function useAdminSignOut() {
  const auth = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const signOut = async () => {
    if (busy || !confirmLeave(signOutQuestion())) return;
    setBusy(true);
    setError('');
    try {
      await logout();
      auth.completeLogout();
    } catch {
      setError(LOGOUT_FAILURE);
      setBusy(false);
    }
  };

  return { busy, error, signOut, dismiss: () => setError('') };
}

export type AdminSignOut = ReturnType<typeof useAdminSignOut>;

export function AdminLogoutControl({
  state: { busy, error, signOut, dismiss },
  isMenuClosed = false,
  describedBy,
}: {
  state: AdminSignOut;
  /** The message then lies over the page, so it can be closed. */
  isMenuClosed?: boolean;
  describedBy?: string;
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);

  return (
    <div className="admin-sign-out">
      <SignOutButton
        busy={busy}
        describedBy={describedBy}
        buttonRef={buttonRef}
        onClick={() => void signOut()}
      />
      {error && (
        <div className="admin-sign-out-message">
          <p role="alert">{error}</p>
          {isMenuClosed && (
            <button
              className="ui-dialog-close"
              type="button"
              aria-label="Close message"
              onClick={() => {
                dismiss();
                buttonRef.current?.focus();
              }}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** Lives in the POS menu, so its window opens above that one. */
export function StaffLogoutControl() {
  const auth = useAuth();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const close = () => {
    setOpen(false);
    setError('');
  };

  const signOut = async () => {
    if (!confirmLeave(signOutQuestion())) return;
    setBusy(true);
    setError('');
    try {
      await logout();
      auth.completeLogout();
    } catch {
      setError(LOGOUT_FAILURE);
      setBusy(false);
    }
  };

  return (
    <>
      <Button
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        Sign out
      </Button>
      {open && (
        <Dialog
          title="Sign out of this session?"
          description="Signing out ends your session on this browser. The active cashier on this till stays as it is."
          initialFocusRef={cancelRef}
          busy={busy}
          onClose={close}
          actions={
            <>
              <Button ref={cancelRef} busy={busy} onClick={close}>
                Cancel
              </Button>
              <Button kind="primary" busy={busy} onClick={() => void signOut()}>
                {busy ? 'Signing out…' : 'Sign out'}
              </Button>
            </>
          }
        >
          {error && (
            <p className="ui-field-error" role="alert">
              {error}
            </p>
          )}
        </Dialog>
      )}
    </>
  );
}
