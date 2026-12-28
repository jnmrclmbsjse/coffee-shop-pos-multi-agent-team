import {
  useCallback,
  useEffect,
  useState,
  type FormEvent,
  type RefObject,
} from 'react';
import {
  calculateCashRefund,
  cents,
  PaymentMethod,
  type CashRefund,
  type MoneyCents,
  type Order,
} from '@coffee-shop/shared';
import { getDeviceId } from '../auth/device';
import { shopDate } from '../reporting/format';
import { bringIntoView, useSaveId } from '../saving/save-id';
import { getCurrentBusinessDay } from '../trading-day/api';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Field } from '../ui/Field';
import { formatFullDate, formatMoney } from '../ui/format';
import { useLeaveWarning } from '../ui/use-leave-warning';
import { getOrder, gotNoAnswer, OrderCaptureApiError, voidOrder } from './api';
import './order-dialogs.css';

interface HandBack {
  cash: CashRefund;
  onlineCents: MoneyCents;
  /** Only when the order is not from the open day. */
  drawer: string | null;
}

interface UnansweredVoid {
  clientGeneratedId: string;
  voidReason: string;
  handBack: HandBack;
}

/**
 * Voids that got no answer, by order. Opening the window again sends the same
 * one. The amount is kept too: a stored void has already settled the change,
 * so an amount worked out now would leave it out.
 */
const unansweredVoids = new Map<string, UnansweredVoid>();

function paidBy(order: Order, method: PaymentMethod): MoneyCents {
  return (
    order.payments.find((payment) => payment.method === method)?.amountCents ??
    cents(0)
  );
}

async function loadHandBack(
  clientGeneratedId: string,
  businessDate: string | undefined,
): Promise<HandBack> {
  const [order, day] = await Promise.all([
    getOrder(clientGeneratedId),
    businessDate ? getCurrentBusinessDay() : null,
  ]);
  const openDate = day?.isOpen ? day.businessDate : null;
  return {
    cash: calculateCashRefund({
      cashPaymentCents: paidBy(order, PaymentMethod.CASH),
      cashTipCents: order.cashTipCents,
      changeOwedCents: order.changeOwedCents,
      changeSettled: order.changeSettledAt !== null,
    }),
    onlineCents: paidBy(order, PaymentMethod.ONLINE),
    drawer:
      openDate === null || openDate === businessDate
        ? null
        : openDate === shopDate()
          ? "The cash comes out of today's drawer."
          : `The cash comes out of the drawer of ${formatFullDate(openDate)}.`,
  };
}

export function VoidOrderDialog({
  order,
  businessDate,
  note,
  fallbackFocusRef,
  onClose,
  onVoided,
}: {
  order: Pick<Order, 'clientGeneratedId' | 'dayOrderNumber'>;
  /** The day of the order, when it can be an earlier one than the open day. */
  businessDate?: string;
  /** Extra context shown under the warning, e.g. which day records the void. */
  note?: string;
  fallbackFocusRef?: RefObject<HTMLElement | null>;
  /** `notice` is set when the order may be void, but nobody knows yet. */
  onClose: (notice?: string) => void;
  onVoided: (correction: Order, message: string, handBackCents: number) => void;
}) {
  const { clientGeneratedId } = order;
  const label = `Order #${order.dayOrderNumber}`;
  const saveId = useSaveId();
  const [unanswered, setUnanswered] = useState(
    unansweredVoids.get(clientGeneratedId) ?? null,
  );
  const [handBack, setHandBack] = useState(unanswered?.handBack ?? null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reason, setReason] = useState(unanswered?.voidReason ?? '');
  const [showReasonError, setShowReasonError] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  useLeaveWarning(
    isSaving || unanswered !== null,
    `${label} may not be void yet. If you leave, check it in Order History before you hand back cash. Leave this page?`,
  );

  const load = useCallback(() => {
    let isCurrent = true;
    setHandBack(null);
    setLoadFailed(false);
    loadHandBack(clientGeneratedId, businessDate)
      .then((loaded) => {
        if (isCurrent) setHandBack(loaded);
      })
      .catch(() => {
        if (isCurrent) setLoadFailed(true);
      });
    return () => {
      isCurrent = false;
    };
  }, [clientGeneratedId, businessDate]);

  useEffect(() => {
    if (!unansweredVoids.has(clientGeneratedId)) return load();
  }, [clientGeneratedId, load]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const voidReason = reason.trim();
    setShowReasonError(voidReason.length === 0);
    if (voidReason.length === 0 || !handBack) return;
    const sent: UnansweredVoid = unanswered ?? {
      clientGeneratedId: saveId.current(),
      voidReason,
      handBack,
    };
    setIsSaving(true);
    setRefusal(null);
    unansweredVoids.set(clientGeneratedId, sent);
    try {
      const correction = await voidOrder(clientGeneratedId, {
        clientGeneratedId: sent.clientGeneratedId,
        deviceId: getDeviceId(),
        voidReason: sent.voidReason,
      });
      unansweredVoids.delete(clientGeneratedId);
      const { cash, onlineCents } = sent.handBack;
      const { totalCents } = cash;
      onVoided(
        correction,
        `${label} marked void. ${
          totalCents > 0 ? `Hand back ${formatMoney(totalCents)} in cash. ` : ''
        }${
          onlineCents > 0
            ? `Return the online payment of ${formatMoney(onlineCents)} separately. `
            : ''
        }Enter a new order for any correction.`,
        totalCents,
      );
    } catch (error) {
      if (gotNoAnswer(error)) {
        setUnanswered(sent);
      } else {
        unansweredVoids.delete(clientGeneratedId);
        setUnanswered(null);
        setRefusal((error as OrderCaptureApiError).message);
        load();
      }
    } finally {
      setIsSaving(false);
    }
  }

  const close = () =>
    onClose(
      unanswered
        ? `${label} may already be void. Check it in Order History before you hand back cash.`
        : undefined,
    );

  return (
    <Dialog
      title="Void this order?"
      description={`Completed order #${order.dayOrderNumber}`}
      busy={isSaving}
      fallbackFocusRef={fallbackFocusRef}
      onClose={close}
      onSubmit={(event) => void submit(event)}
      actions={
        <>
          <Button busy={isSaving} onClick={close}>
            Cancel
          </Button>
          <Button
            kind="danger"
            type="submit"
            busy={isSaving}
            disabled={!handBack}
          >
            {isSaving ? 'Voiding…' : 'Void completed order'}
          </Button>
        </>
      }
    >
      <p className="order-window-error">
        The original order stays visible as void and will not count as revenue. A corrected purchase must be entered as a new order.
      </p>
      {note && <p className="void-order-note">{note}</p>}
      {/* After a refusal the order may be void already, so no amount then. */}
      {!refusal && !unanswered && (
        <div aria-live="polite">
          {handBack ? (
            <HandBackSummary handBack={handBack} />
          ) : (
            !loadFailed && (
              <p className="void-order-note">Checking what to hand back…</p>
            )
          )}
        </div>
      )}
      {loadFailed && (
        <div className="order-window-error" role="alert">
          <p>What to hand back could not be loaded.</p>
          <Button onClick={load}>Try again</Button>
        </div>
      )}
      <Field
        label="Reason for void"
        error={showReasonError && 'Enter a reason before voiding the order.'}
      >
        {(control) => (
          <textarea
            {...control}
            rows={4}
            maxLength={255}
            value={reason}
            // A retry returns the first void, with the reason sent then.
            readOnly={isSaving || unanswered !== null}
            onChange={(event) => setReason(event.target.value)}
          />
        )}
      </Field>
      {!isSaving && (refusal || unanswered) && (
        <p className="order-window-error" role="alert" ref={bringIntoView}>
          {refusal ??
            'We could not confirm that this order was voided. Do not hand back cash yet. Tap Void completed order again: it will not be voided twice.'}
        </p>
      )}
    </Dialog>
  );
}

function HandBackSummary({
  handBack: { cash, onlineCents, drawer },
}: {
  handBack: HandBack;
}) {
  const lines: Array<[string, MoneyCents]> = [
    ['Cash payment', cash.cashPaymentCents],
    ['Cash tip', cash.cashTipCents],
    ['Change still owed', cash.owedChangeCents],
  ];
  return (
    <section className="void-hand-back">
      {cash.totalCents > 0 ? (
        <>
          <h3>Hand back {formatMoney(cash.totalCents)} in cash</h3>
          <dl className="payment-summary">
            {lines
              .filter(([, amount]) => amount > 0)
              .map(([name, amount]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{formatMoney(amount)}</dd>
                </div>
              ))}
          </dl>
          {drawer && <p className="void-order-note">{drawer}</p>}
        </>
      ) : (
        <h3>There is no cash to hand back.</h3>
      )}
      {onlineCents > 0 && (
        <p className="void-order-note">
          Return the online payment of {formatMoney(onlineCents)} separately.
          This app does not send it.
        </p>
      )}
    </section>
  );
}
