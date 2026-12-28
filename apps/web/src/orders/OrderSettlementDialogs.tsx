import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from 'react';
import {
  cents,
  PaymentMethod,
  type CompleteOrderInput,
  type Order,
} from '@coffee-shop/shared';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Field } from '../ui/Field';
import { MoneyInput } from '../ui/MoneyInput';
import { formatMoney } from '../ui/format';
import './order-dialogs.css';

type PaymentKind = 'cash' | 'online' | 'split';

interface ParsedMoney {
  cents: number | null;
  valid: boolean;
}

function parseMoney(value: string): ParsedMoney {
  const trimmed = value.trim();
  if (trimmed === '') return { cents: null, valid: true };
  if (!/^-?\d+(?:\.\d{0,2})?$/.test(trimmed)) {
    return { cents: null, valid: false };
  }

  const negative = trimmed.startsWith('-');
  const unsigned = negative ? trimmed.slice(1) : trimmed;
  const [pesoPart, centPart = ''] = unsigned.split('.');
  const pesos = Number(pesoPart);
  const cents = Number(centPart.padEnd(2, '0'));
  const total = pesos * 100 + cents;
  return {
    cents: negative ? -total : total,
    valid: Number.isSafeInteger(total),
  };
}

function paymentPortions(order: Order) {
  return {
    cash:
      order.payments.find((payment) => payment.method === PaymentMethod.CASH)
        ?.amountCents ?? 0,
    online:
      order.payments.find((payment) => payment.method === PaymentMethod.ONLINE)
        ?.amountCents ?? 0,
  };
}

export function ChargeSheet({
  order,
  isSaving,
  isChecking = false,
  serverError,
  fallbackFocusRef,
  onInputChange,
  onClose,
  onComplete,
}: {
  order: Order;
  isSaving: boolean;
  /** The page is asking whether a payment without a reply was saved. */
  isChecking?: boolean;
  serverError: string | null;
  fallbackFocusRef?: RefObject<HTMLElement | null>;
  /** The server error is about the amounts as they were. */
  onInputChange?: () => void;
  onClose: () => void;
  onComplete: (input: CompleteOrderInput) => Promise<void>;
}) {
  const [method, setMethod] = useState<PaymentKind>('cash');
  const [cashReceived, setCashReceived] = useState('');
  const [cashPortion, setCashPortion] = useState('');
  const [onlinePortion, setOnlinePortion] = useState('');
  const [filledPortion, setFilledPortion] = useState<
    'cash' | 'online' | null
  >(null);
  const [cashTip, setCashTip] = useState('0.00');
  const [recordChangeOwed, setRecordChangeOwed] = useState(false);
  const [changeOwed, setChangeOwed] = useState('0.00');
  const [showErrors, setShowErrors] = useState(false);
  const serverErrorRef = useRef<HTMLParagraphElement>(null);

  // On a sideways iPad the window scrolls, so its top can be out of sight.
  useEffect(() => {
    serverErrorRef.current?.scrollIntoView?.({ block: 'center' });
  }, [serverError]);

  const parsedCashReceived = parseMoney(cashReceived);
  const parsedCashPortion = parseMoney(cashPortion);
  const parsedOnlinePortion = parseMoney(onlinePortion);
  const parsedTip = parseMoney(cashTip);
  const parsedChangeOwed = parseMoney(changeOwed);
  const cashPaymentCents =
    method === 'cash'
      ? order.totalCents
      : method === 'split'
        ? (parsedCashPortion.cents ?? 0)
        : 0;
  const onlinePaymentCents =
    method === 'online'
      ? order.totalCents
      : method === 'split'
        ? (parsedOnlinePortion.cents ?? 0)
        : 0;
  const effectiveCashReceived =
    parsedCashReceived.cents ?? cashPaymentCents;
  const changeDueCents = Math.max(
    0,
    effectiveCashReceived - cashPaymentCents,
  );
  const shortCents = Math.max(0, cashPaymentCents - effectiveCashReceived);
  const splitRemainderCents =
    order.totalCents - cashPaymentCents - onlinePaymentCents;
  const portionsAreNonNegative =
    cashPaymentCents >= 0 && onlinePaymentCents >= 0;
  const splitIsValid =
    method !== 'split' ||
    (parsedCashPortion.valid &&
      parsedOnlinePortion.valid &&
      portionsAreNonNegative &&
      splitRemainderCents === 0);
  const tipIsValid =
    parsedTip.valid && (parsedTip.cents ?? 0) >= 0;
  const changeOwedIsValid =
    !recordChangeOwed ||
    (parsedChangeOwed.valid &&
      (parsedChangeOwed.cents ?? 0) >= 0 &&
      (parsedChangeOwed.cents ?? 0) <= changeDueCents);
  const cashInputIsValid =
    method === 'online' || parsedCashReceived.valid;
  const cashError = !cashInputIsValid
    ? 'Enter cash received with no more than two decimal places.'
    : shortCents > 0
      ? `Cash received is ${formatMoney(shortCents)} short. Enter the full amount${method === 'cash' ? ', or use Split' : ''}.`
      : null;
  const isBusy = isSaving || isChecking;

  /** Fills in the other portion, until the cashier types in that one too. */
  const changePortion = (portion: 'cash' | 'online', value: string) => {
    const isCash = portion === 'cash';
    const other = isCash ? 'online' : 'cash';
    const setOther = isCash ? setOnlinePortion : setCashPortion;
    (isCash ? setCashPortion : setOnlinePortion)(value);
    onInputChange?.();
    if (filledPortion === portion) setFilledPortion(null);
    if ((isCash ? onlinePortion : cashPortion) !== '' && filledPortion !== other) {
      return;
    }
    const typed = parseMoney(value).cents;
    const fits = typed !== null && typed >= 0 && typed <= order.totalCents;
    setOther(fits ? ((order.totalCents - typed) / 100).toFixed(2) : '');
    setFilledPortion(other);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setShowErrors(true);
    if (
      !splitIsValid ||
      !tipIsValid ||
      !changeOwedIsValid ||
      cashError
    ) {
      return;
    }

    const payments: CompleteOrderInput['payments'] = [];
    if (cashPaymentCents > 0 || method === 'cash' || method === 'split') {
      payments.push({
        method: PaymentMethod.CASH,
        amountCents: cents(cashPaymentCents),
      });
    }
    if (onlinePaymentCents > 0 || method === 'online' || method === 'split') {
      payments.push({
        method: PaymentMethod.ONLINE,
        amountCents: cents(onlinePaymentCents),
      });
    }

    void onComplete({
      payments,
      ...(method === 'online'
        ? {}
        : {
            cashReceivedCents:
              parsedCashReceived.cents === null
                ? null
                : cents(parsedCashReceived.cents),
          }),
      cashTipCents: cents(parsedTip.cents ?? 0),
      changeOwedCents: cents(
        recordChangeOwed ? (parsedChangeOwed.cents ?? 0) : 0,
      ),
    });
  };

  const chooseMethod = (nextMethod: PaymentKind) => {
    setMethod(nextMethod);
    setShowErrors(false);
    onInputChange?.();
    setRecordChangeOwed(false);
    setChangeOwed('0.00');
  };

  return (
    <Dialog
      title={`Amount due ${formatMoney(order.totalCents)}`}
      description={`Charge order #${order.dayOrderNumber}`}
      busy={isBusy}
      fallbackFocusRef={fallbackFocusRef}
      onClose={onClose}
      onSubmit={submit}
      actions={
        <>
          <Button busy={isBusy} onClick={onClose}>
            {isChecking ? 'Checking…' : 'Cancel'}
          </Button>
          <Button kind="primary" type="submit" busy={isBusy}>
            {isSaving ? 'Completing…' : `Complete ${method} payment`}
          </Button>
        </>
      }
    >
      {serverError && (
        <p className="order-window-error" role="alert" ref={serverErrorRef}>
          {serverError}
        </p>
      )}
      <div className="payment-tabs" role="tablist" aria-label="Payment method">
        {(['cash', 'online', 'split'] as const).map((option) => (
          <Button
            key={option}
            role="tab"
            aria-selected={method === option}
            aria-controls="payment-panel"
            onClick={() => chooseMethod(option)}
          >
            {option === 'cash'
              ? 'Cash'
              : option === 'online'
                ? 'Online'
                : 'Split'}
          </Button>
        ))}
      </div>

      <section id="payment-panel" role="tabpanel" className="payment-panel">
        {method === 'online' ? (
          <div className="payment-online-summary">
            <span>Online payment</span>
            <strong>{formatMoney(order.totalCents)}</strong>
            <p>The full amount due will be recorded as Online.</p>
          </div>
        ) : (
          <>
            {method === 'split' && (
              <div className="payment-split-grid">
                <Field label="Cash portion">
                  {(control) => (
                    <MoneyInput
                      {...control}
                      value={cashPortion}
                      aria-invalid={(showErrors && !splitIsValid) || undefined}
                      aria-describedby="split-payment-status"
                      placeholder="0.00"
                      onChange={(event) => changePortion('cash', event.target.value)}
                    />
                  )}
                </Field>
                <Field label="Online portion">
                  {(control) => (
                    <MoneyInput
                      {...control}
                      value={onlinePortion}
                      aria-invalid={(showErrors && !splitIsValid) || undefined}
                      aria-describedby="split-payment-status"
                      placeholder="0.00"
                      onChange={(event) => changePortion('online', event.target.value)}
                    />
                  )}
                </Field>
                <p
                  id="split-payment-status"
                  className={
                    showErrors && !splitIsValid ? 'is-error' : undefined
                  }
                  aria-live="polite"
                >
                  {!portionsAreNonNegative
                    ? 'Cash and Online portions cannot be negative.'
                    : splitRemainderCents === 0
                      ? 'Portions match the amount due.'
                      : splitRemainderCents > 0
                        ? `${formatMoney(splitRemainderCents)} remains to allocate.`
                        : `${formatMoney(Math.abs(splitRemainderCents))} is over the amount due.`}
                </p>
              </div>
            )}

            <dl className="payment-summary" aria-live="polite">
              <div>
                <dt>Cash to collect</dt>
                <dd>{formatMoney(cashPaymentCents)}</dd>
              </div>
              {shortCents > 0 ? (
                <div className="is-change is-short">
                  <dt>Short by</dt>
                  <dd>{formatMoney(shortCents)}</dd>
                </div>
              ) : (
                <div className="is-change">
                  <dt>Change due</dt>
                  <dd>{formatMoney(changeDueCents)}</dd>
                </div>
              )}
            </dl>

            <Field
              label="Cash received (optional)"
              help="Leave blank when exact cash was received."
              error={showErrors && cashError}
            >
              {(control) => (
                <MoneyInput
                  {...control}
                  value={cashReceived}
                  placeholder="Exact cash"
                  onChange={(event) => {
                    setCashReceived(event.target.value);
                    setShowErrors(false);
                    onInputChange?.();
                  }}
                />
              )}
            </Field>
          </>
        )}
      </section>

      {method !== 'online' && changeDueCents > 0 && (
        <section className="payment-change-owed">
          <label>
            <input
              type="checkbox"
              checked={recordChangeOwed}
              onChange={(event) => setRecordChangeOwed(event.target.checked)}
            />
            <span>
              <strong>Record change still owed</strong>
              <small>
                Choose this only when change cannot be handed over now.
              </small>
            </span>
          </label>
          {recordChangeOwed && (
            <Field
              label="Amount still owed"
              help={`Enter zero through ${formatMoney(changeDueCents)}.`}
              error={
                showErrors &&
                !changeOwedIsValid &&
                'Change still owed must be between zero and the change due.'
              }
            >
              {(control) => (
                <MoneyInput
                  {...control}
                  value={changeOwed}
                  onChange={(event) => {
                    setChangeOwed(event.target.value);
                    onInputChange?.();
                  }}
                />
              )}
            </Field>
          )}
        </section>
      )}

      <section className="payment-tip" aria-labelledby="cash-tip-title">
        <div>
          <h3 id="cash-tip-title">Cash tip</h3>
          <p>Separate from product payment and sales revenue.</p>
        </div>
        <Field
          label="Tip amount"
          error={showErrors && !tipIsValid && 'Cash tip must be zero or more.'}
        >
          {(control) => (
            <MoneyInput
              {...control}
              value={cashTip}
              onChange={(event) => {
                setCashTip(event.target.value);
                onInputChange?.();
              }}
            />
          )}
        </Field>
      </section>
    </Dialog>
  );
}

export function CompletedOrderDialog({
  order,
  voidReason,
  fallbackFocusRef,
  onClose,
  onStartNewOrder,
  onVoid,
}: {
  order: Order;
  voidReason: string | null;
  fallbackFocusRef?: RefObject<HTMLElement | null>;
  onClose: () => void;
  onStartNewOrder: () => void;
  onVoid: () => void;
}) {
  const portions = paymentPortions(order);
  const isSplit = order.payments.some(
    (payment) => payment.method === PaymentMethod.CASH,
  ) && order.payments.some(
    (payment) => payment.method === PaymentMethod.ONLINE,
  );
  const changeDue = Math.max(0, (order.cashReceivedCents ?? portions.cash) - portions.cash);

  return (
    <Dialog
      title={`Order #${order.dayOrderNumber} ${voidReason ? 'is void' : 'completed'}`}
      description={voidReason ? 'Void order' : 'Payment recorded'}
      fallbackFocusRef={fallbackFocusRef}
      onClose={onClose}
      startAction={
        !voidReason && (
          <Button onClick={onVoid}>
            Void order
          </Button>
        )
      }
      actions={
        <Button kind="primary" onClick={onStartNewOrder}>
          Start new order
        </Button>
      }
    >
      <dl className="payment-summary">
        {portions.cash > 0 && <div className="is-change"><dt>Change due</dt><dd>{formatMoney(changeDue)}</dd></div>}
        <div><dt>Amount due</dt><dd>{formatMoney(order.totalCents)}</dd></div>
        {(portions.cash > 0 || isSplit) && <div><dt>Cash payment</dt><dd>{formatMoney(portions.cash)}</dd></div>}
        {(portions.online > 0 || isSplit) && <div><dt>Online payment</dt><dd>{formatMoney(portions.online)}</dd></div>}
        <div><dt>Cash tip (separate)</dt><dd>{formatMoney(order.cashTipCents)}</dd></div>
        {order.changeOwedCents > 0 && (
          <div className="is-owed"><dt>{voidReason ? CHANGE_RETURNED_LABEL : 'Change still owed'}</dt><dd>{formatMoney(order.changeOwedCents)}</dd></div>
        )}
        <div><dt>Cashier</dt><dd>{order.cashierNameSnapshot ?? 'No cashier attribution'}</dd></div>
      </dl>
      {voidReason && (
        <div className="order-window-note">
          <strong>Void reason</strong>
          <p>{voidReason}</p>
          <p>The original remains visible as void and does not count as revenue. Enter any corrected purchase as a new order.</p>
        </div>
      )}
    </Dialog>
  );
}

export const CHANGE_RETURNED_LABEL = 'Change returned';

export function VoidOrderDialog({
  order,
  isSaving,
  serverError,
  fallbackFocusRef,
  onClose,
  onConfirm,
  note,
}: {
  order: Pick<
    Order,
    'dayOrderNumber' | 'changeOwedCents' | 'changeSettledAt'
  >;
  isSaving: boolean;
  serverError: string | null;
  fallbackFocusRef?: RefObject<HTMLElement | null>;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void>;
  /** Extra context shown under the warning, e.g. which day records the void. */
  note?: string;
}) {
  const [reason, setReason] = useState('');
  const [showError, setShowError] = useState(false);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = reason.trim();
    setShowError(trimmed.length === 0);
    if (trimmed.length > 0) void onConfirm(trimmed);
  };

  return (
    <Dialog
      title="Void this order?"
      description={`Completed order #${order.dayOrderNumber}`}
      busy={isSaving}
      fallbackFocusRef={fallbackFocusRef}
      onClose={onClose}
      onSubmit={submit}
      actions={
        <>
          <Button busy={isSaving} onClick={onClose}>
            Cancel
          </Button>
          <Button kind="danger" type="submit" busy={isSaving}>
            {isSaving ? 'Voiding…' : 'Void completed order'}
          </Button>
        </>
      }
    >
      <p className="order-window-error">
        The original order stays visible as void and will not count as revenue. A corrected purchase must be entered as a new order.
      </p>
      {order.changeOwedCents > 0 && order.changeSettledAt === null && (
        <p className="void-order-note">
          This customer is still owed {formatMoney(order.changeOwedCents)} change. Hand it back together with the refund.
        </p>
      )}
      {note && <p className="void-order-note">{note}</p>}
      <Field
        label="Reason for void"
        error={showError && 'Enter a reason before voiding the order.'}
      >
        {(control) => (
          <textarea
            {...control}
            rows={4}
            maxLength={255}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        )}
      </Field>
      {serverError && (
        <p className="order-window-error" role="alert">
          {serverError}
        </p>
      )}
    </Dialog>
  );
}
