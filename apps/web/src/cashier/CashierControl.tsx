import { useCallback, useEffect, useRef, useState } from 'react';
import type { ActiveCashier, SelectableStaffMember } from '@coffee-shop/shared';
import { getDeviceId } from '../auth/device';
import { useConnectionNotice } from '../connection/connection-state';
import { useConnectionReturn } from '../connection/use-connection-watch';
import { CANNOT_REACH_MESSAGE, throttleMessage } from '../auth/sign-in-error';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import {
  CashierApiError,
  clearActiveCashier,
  getActiveCashier,
  listSelectableCashiers,
  selectActiveCashier,
} from './api';
import { useCashierRecheck } from './use-cashier-recheck';
import './cashier.css';
import './cashier-notice.css';

type PickerStatus = 'loading' | 'ready' | 'error';
type DialogView = 'picker' | 'pin';

const PIN_LENGTH = 4;
const KEYPAD_DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;

const PIN_REFUSED = 'Unable to authorize cashier.';

/** Also true for a person who can no longer be chosen. */
function pinMessageFor(error: unknown): string {
  const message = messageFor(error);
  return message === PIN_REFUSED
    ? 'That did not work. Check the PIN and try again.'
    : message;
}

function messageFor(error: unknown): string {
  return error instanceof CashierApiError
    ? error.message
    : CANNOT_REACH_MESSAGE;
}

export function CashierControl() {
  const deviceIdRef = useRef<string | null>(null);
  const indicatorRef = useRef<HTMLButtonElement>(null);
  const [activeCashier, setActiveCashier] = useState<ActiveCashier | null>(null);
  const [activeLoadError, setActiveLoadError] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [view, setView] = useState<DialogView>('picker');
  const [pickerStatus, setPickerStatus] = useState<PickerStatus>('loading');
  const [cashiers, setCashiers] = useState<SelectableStaffMember[]>([]);
  const [pendingCashier, setPendingCashier] =
    useState<SelectableStaffMember | null>(null);
  const [pin, setPin] = useState('');
  const [failureMessage, setFailureMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [cooldownUntil, setCooldownUntil] = useState<number | null>(null);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [announcement, setAnnouncement] = useState('');

  if (deviceIdRef.current === null) {
    deviceIdRef.current = getDeviceId();
  }
  const deviceId = deviceIdRef.current;

  const refreshActiveCashier = useCallback(async () => {
    try {
      const cashier = await getActiveCashier(deviceId);
      setActiveCashier(cashier);
      setActiveLoadError(false);
      return cashier;
    } catch {
      setActiveLoadError(true);
      return undefined;
    }
  }, [deviceId]);

  const { cashierNotice, dismissCashierNotice, recheckCashier } =
    useCashierRecheck({
      deviceId,
      activeCashier,
      setActiveCashier,
      setActiveLoadError,
    });

  // The header says that there is no connection. The name stays where it is, and
  // it is checked again when the connection is back.
  const isNameKept = useConnectionNotice() !== null && activeCashier !== null;
  useConnectionReturn(() => {
    if (activeLoadError) void recheckCashier();
  });

  const loadCashiers = useCallback(async () => {
    setPickerStatus('loading');
    setFailureMessage(null);
    try {
      const selectable = await listSelectableCashiers();
      setCashiers(selectable);
      setPickerStatus('ready');
    } catch {
      setCashiers([]);
      setPickerStatus('error');
    }
  }, []);

  useEffect(() => {
    void refreshActiveCashier();
  }, [refreshActiveCashier]);

  useEffect(() => {
    if (cooldownUntil === null) {
      setCooldownSeconds(0);
      return;
    }

    const update = () => {
      const remaining = Math.max(
        0,
        Math.ceil((cooldownUntil - Date.now()) / 1000),
      );
      setCooldownSeconds(remaining);
      if (remaining === 0) setCooldownUntil(null);
    };
    update();
    const timer = window.setInterval(update, 250);
    return () => window.clearInterval(timer);
  }, [cooldownUntil]);

  const resetAttempt = () => {
    setPendingCashier(null);
    setPin('');
    setFailureMessage(null);
    setCooldownUntil(null);
    setIsSubmitting(false);
  };

  const closeDialog = () => {
    setIsOpen(false);
    setView('picker');
    resetAttempt();
  };

  const openPicker = () => {
    setIsOpen(true);
    setView('picker');
    resetAttempt();
    void loadCashiers();
  };

  const returnToPicker = () => {
    setView('picker');
    resetAttempt();
  };

  /** The choice may be stored, and orders take the cashier that is stored. */
  const recheckAfterNoAnswer = (error: unknown) => {
    if (!(error instanceof CashierApiError)) void recheckCashier();
  };

  const chooseCashier = async (cashier: SelectableStaffMember) => {
    if (cashier.requiresPin) {
      setPendingCashier(cashier);
      setPin('');
      setFailureMessage(null);
      setView('pin');
      return;
    }

    setIsSubmitting(true);
    setFailureMessage(null);
    try {
      const selected = await selectActiveCashier(deviceId, cashier.id);
      setActiveCashier(selected);
      await refreshActiveCashier();
      setAnnouncement(`${selected.displayName} is now the active cashier.`);
      closeDialog();
    } catch (error) {
      const message = messageFor(error);
      setFailureMessage(message);
      setAnnouncement(message);
      setIsSubmitting(false);
      recheckAfterNoAnswer(error);
    }
  };

  const submitPin = async () => {
    if (!pendingCashier || cooldownSeconds > 0 || isSubmitting) return;

    setIsSubmitting(true);
    setFailureMessage(null);
    try {
      const selected = await selectActiveCashier(
        deviceId,
        pendingCashier.id,
        pin,
      );
      setPin('');
      setActiveCashier(selected);
      await refreshActiveCashier();
      setAnnouncement(`${selected.displayName} is now the active cashier.`);
      closeDialog();
    } catch (error) {
      setPin('');
      if (
        error instanceof CashierApiError &&
        error.retryAfterSeconds !== null
      ) {
        setAnnouncement(throttleMessage(error.retryAfterSeconds));
        setCooldownUntil(Date.now() + error.retryAfterSeconds * 1000);
      } else {
        const message = pinMessageFor(error);
        setFailureMessage(message);
        setAnnouncement(message);
      }
      setIsSubmitting(false);
      recheckAfterNoAnswer(error);
    }
  };

  const clearCashier = async () => {
    if (isSubmitting) return;

    setIsSubmitting(true);
    setFailureMessage(null);
    try {
      await clearActiveCashier(deviceId);
      setActiveCashier(null);
      dismissCashierNotice();
      await refreshActiveCashier();
      setAnnouncement('Cashier selection cleared.');
      closeDialog();
    } catch (error) {
      const message = messageFor(error);
      setFailureMessage(message);
      setAnnouncement(message);
      setIsSubmitting(false);
      recheckAfterNoAnswer(error);
    }
  };

  const keypadLocked = cooldownSeconds > 0 || isSubmitting;
  const addDigit = (digit: string) => {
    setPin((value) =>
      value.length < PIN_LENGTH ? `${value}${digit}` : value,
    );
    setFailureMessage(null);
  };
  const deleteDigit = () => {
    setPin((value) => value.slice(0, -1));
    setFailureMessage(null);
  };

  useEffect(() => {
    if (!isOpen || view !== 'pin') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (keypadLocked || event.metaKey || event.ctrlKey || event.altKey) return;
      if (/^\d$/.test(event.key)) {
        addDigit(event.key);
      } else if (event.key === 'Backspace') {
        deleteDigit();
      } else if (event.key === 'Enter') {
        // Return on Back or another action still presses that button.
        const button = document.activeElement?.closest('button');
        if (button && !button.matches('.cashier-digit')) return;
        void submitPin();
      } else {
        return;
      }
      event.preventDefault();
    };
    // The window keeps key presses to itself, so listen before it does.
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  });

  const activeName = activeCashier?.displayName ?? 'No cashier selected';

  return (
    <>
      <div className="cashier-shell-control">
        <Button
          ref={indicatorRef}
          className="cashier-indicator"
          aria-haspopup="dialog"
          aria-expanded={isOpen}
          onClick={openPicker}
        >
          <span>
            {activeCashier !== null && (
              <span className="cashier-label">Cashier:</span>
            )}{' '}
            <strong>{activeName}</strong>
          </span>
        </Button>
        {activeLoadError && !isNameKept && (
          <Button
            className="cashier-refresh"
            onClick={() => void recheckCashier()}
          >
            Refresh cashier
          </Button>
        )}
        <span className="cashier-notice" aria-live="polite">
          {cashierNotice}
        </span>
      </div>

      <span className="sr-only" aria-live="polite">
        {announcement}
      </span>

      {isOpen && view === 'picker' && (
        <Dialog
          key="picker"
          title="Select cashier"
          description="Choose who should be attributed to new orders on this register."
          busy={isSubmitting}
          fallbackFocusRef={indicatorRef}
          onClose={closeDialog}
          startAction={
            <Button busy={isSubmitting} onClick={() => void clearCashier()}>
              Clear selection
            </Button>
          }
          actions={
            <Button busy={isSubmitting} onClick={closeDialog}>
              Cancel
            </Button>
          }
        >
          <p className="cashier-current-summary">
            Current selection <strong>{activeName}</strong>
          </p>

          {pickerStatus === 'loading' && (
            <div
              className="cashier-card-grid"
              role="group"
              aria-label="Loading selectable cashiers"
            >
              <span className="cashier-card-skeleton" />
              <span className="cashier-card-skeleton" />
            </div>
          )}

          {pickerStatus === 'error' && (
            <div className="cashier-picker-state" role="status">
              <strong>Cashiers could not be loaded</strong>
              <span>Check the connection, then try again.</span>
              <Button onClick={() => void loadCashiers()}>Try again</Button>
            </div>
          )}

          {pickerStatus === 'ready' && cashiers.length === 0 && (
            <div className="cashier-picker-state" role="status">
              <strong>No selectable staff members</strong>
              <span>You can continue with no cashier selected.</span>
            </div>
          )}

          {pickerStatus === 'ready' && cashiers.length > 0 && (
            <div className="cashier-card-grid">
              {cashiers.map((cashier) => {
                const isActive = activeCashier?.id === cashier.id;
                return (
                  <Button
                    key={cashier.id}
                    large
                    className="cashier-card"
                    aria-current={isActive ? 'true' : undefined}
                    busy={isSubmitting}
                    onClick={() => void chooseCashier(cashier)}
                  >
                    <strong>{cashier.displayName}</strong>
                    {isActive && <span>Currently active</span>}
                    <span>
                      {cashier.requiresPin ? 'PIN required' : 'Selects now'}
                    </span>
                  </Button>
                );
              })}
            </div>
          )}

          {failureMessage && (
            <p className="cashier-failure" role="alert">
              {failureMessage}
            </p>
          )}
        </Dialog>
      )}

      {isOpen && view === 'pin' && (
        <Dialog
          key="pin"
          title="Cashier PIN"
          description="The signed-in POS user will not change."
          busy={isSubmitting}
          fallbackFocusRef={indicatorRef}
          onClose={closeDialog}
          actions={
            <>
              <Button busy={isSubmitting} onClick={returnToPicker}>
                Back
              </Button>
              <Button
                kind="primary"
                busy={isSubmitting}
                disabled={cooldownSeconds > 0}
                onClick={() => void submitPin()}
              >
                {isSubmitting ? 'Checking…' : 'Confirm PIN'}
              </Button>
            </>
          }
        >
          <div className="cashier-pin-copy">
            <h3>Enter PIN for {pendingCashier?.displayName}</h3>
            <p>Enter the 4-digit PIN.</p>
            <div
              className="cashier-pin-slots"
              role="img"
              aria-label={`${pin.length} of ${PIN_LENGTH} PIN digits entered`}
            >
              {Array.from({ length: PIN_LENGTH }, (_, index) => (
                <span
                  key={index}
                  className={index < pin.length ? 'is-filled' : undefined}
                  aria-hidden="true"
                />
              ))}
            </div>
            <span className="sr-only">PIN digits are masked.</span>
            {failureMessage && (
              <p className="cashier-failure" role="alert">
                {failureMessage}
              </p>
            )}
            {cooldownSeconds > 0 && (
              <p className="cashier-failure cashier-cooldown" aria-live="polite">
                {throttleMessage(cooldownSeconds)}
              </p>
            )}
          </div>
          <div className="cashier-keypad" role="group" aria-label="PIN keypad">
            {KEYPAD_DIGITS.map((digit) => (
              <Button
                key={digit}
                large
                className="cashier-digit"
                disabled={keypadLocked || pin.length === PIN_LENGTH}
                onClick={() => addDigit(digit)}
              >
                {digit}
              </Button>
            ))}
            <Button
              large
              className="cashier-digit is-zero"
              disabled={keypadLocked || pin.length === PIN_LENGTH}
              onClick={() => addDigit('0')}
            >
              0
            </Button>
            <Button
              large
              aria-label="Delete last PIN digit"
              disabled={keypadLocked || pin.length === 0}
              onClick={deleteDigit}
            >
              Delete
            </Button>
          </div>
        </Dialog>
      )}
    </>
  );
}
