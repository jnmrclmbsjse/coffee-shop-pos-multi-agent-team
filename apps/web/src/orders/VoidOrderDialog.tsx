import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from 'react';
import {
  calculateVoidCashBack,
  cents,
  PaymentMethod,
  type MoneyCents,
  type Order,
  type VoidCashBack,
  type VoidedOrder,
} from '@coffee-shop/shared';
import { getDeviceId } from '../auth/device';
import { shopDate } from '../reporting/format';
import { bringIntoView, useSaveId } from '../saving/save-id';
import { getCurrentBusinessDay } from '../trading-day/api';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Field } from '../ui/Field';
import { formatDay, formatFullDate, formatMoney } from '../ui/format';
import { useLeaveWarning } from '../ui/use-leave-warning';
import { getOrder, gotNoAnswer, OrderCaptureApiError, voidOrder } from './api';
import './order-dialogs.css';

/** What a void would give back now. Another till can still change it. */
interface VoidCost {
  cash: VoidCashBack;
  onlineCents: MoneyCents;
  /** Only when the order is not from the open day. */
  drawer: string | null;
}

interface UnansweredVoid {
  clientGeneratedId: string;
  voidReason: string;
}

/** Voids that got no answer, by order. The window sends the same one again. */
const unansweredVoids = new Map<string, UnansweredVoid>();

export function isVoidUnanswered(clientGeneratedId: string): boolean {
  return unansweredVoids.has(clientGeneratedId);
}

/** Numbers start again each day, so the order is named with its day. */
export function mayBeVoidText(
  dayOrderNumber: number,
  day: string,
  whereToCheck: string,
): string {
  return `Order #${dayOrderNumber} of ${formatDay(day)} may already be void. ${whereToCheck} If it says Void, hand back the amount shown there. If it says Completed, tap Void order again.`;
}

function paidBy(order: Pick<Order, 'payments'>, method: PaymentMethod): MoneyCents {
  return (
    order.payments.find((payment) => payment.method === method)?.amountCents ??
    cents(0)
  );
}

async function loadVoidCost(
  clientGeneratedId: string,
  businessDate: string | undefined,
): Promise<VoidCost> {
  const [order, day] = await Promise.all([
    getOrder(clientGeneratedId),
    businessDate ? getCurrentBusinessDay() : null,
  ]);
  const openDate = day?.isOpen ? day.businessDate : null;
  return {
    cash: calculateVoidCashBack({
      cashPaymentCents: paidBy(order, PaymentMethod.CASH),
      cashTipCents: order.cashTipCents,
      changeOwedCents: order.changeOwedCents,
      changeReturnedCents:
        order.changeSettledAt === null ? order.changeOwedCents : 0,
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

/** The amounts come only from the server's answer to the void. */
function voidedMessage(label: string, correction: VoidedOrder): string {
  const cashCents = correction.cashBack?.totalCents ?? null;
  // The void repeats each payment with a minus sign.
  const onlineCents = -paidBy(correction, PaymentMethod.ONLINE);
  return [
    `${label} marked void.`,
    cashCents === null &&
      'Check the order in Order History for the cash to hand back.',
    cashCents !== null &&
      cashCents > 0 &&
      `Hand back ${formatMoney(cashCents)} in cash.`,
    onlineCents > 0 &&
      `Return the online payment of ${formatMoney(onlineCents)} separately.`,
    'Enter a new order for any correction.',
  ]
    .filter(Boolean)
    .join(' ');
}

export function VoidOrderDialog({
  order,
  orderDate,
  businessDate,
  note,
  whereToCheck,
  fallbackFocusRef,
  onClose,
  onVoided,
}: {
  order: Pick<Order, 'clientGeneratedId' | 'dayOrderNumber'>;
  /** The day of the order, to name it when nobody knows if it is void. */
  orderDate: string;
  /** The same, only when it can be an earlier one than the open day. */
  businessDate?: string;
  /** Extra context shown under the warning, e.g. which day records the void. */
  note?: string;
  /** How to find out later if an unanswered void was stored. */
  whereToCheck: string;
  fallbackFocusRef?: RefObject<HTMLElement | null>;
  /** `notice` is set when the order may be void, but nobody knows yet. */
  onClose: (notice?: string) => void;
  onVoided: (correction: VoidedOrder, message: string) => void;
}) {
  const { clientGeneratedId } = order;
  const label = `Order #${order.dayOrderNumber}`;
  const saveId = useSaveId();
  const [unanswered, setUnanswered] = useState(
    unansweredVoids.get(clientGeneratedId) ?? null,
  );
  const [cost, setCost] = useState<VoidCost | null>(null);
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
    setCost(null);
    setLoadFailed(false);
    loadVoidCost(clientGeneratedId, businessDate)
      .then((loaded) => {
        if (isCurrent) setCost(loaded);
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

  const canVoid = cost !== null || unanswered !== null;

  const isShownRef = useRef(false);
  useEffect(() => {
    isShownRef.current = true;
    return () => {
      isShownRef.current = false;
    };
  }, []);
  /** Nobody sees an answer that comes after the page was left. */
  function forgetVoid() {
    if (isShownRef.current) unansweredVoids.delete(clientGeneratedId);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const voidReason = reason.trim();
    setShowReasonError(voidReason.length === 0);
    if (voidReason.length === 0 || !canVoid) return;
    const sent: UnansweredVoid = unanswered ?? {
      clientGeneratedId: saveId.current(),
      voidReason,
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
      forgetVoid();
      onVoided(correction, voidedMessage(label, correction));
    } catch (error) {
      if (gotNoAnswer(error)) {
        setUnanswered(sent);
      } else {
        forgetVoid();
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
        ? mayBeVoidText(order.dayOrderNumber, orderDate, whereToCheck)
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
            disabled={!canVoid}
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
      {/* From the moment it is sent, only the answer says what to hand back. */}
      {!isSaving && !refusal && !unanswered && (
        <div aria-live="polite">
          {cost ? (
            <VoidCostSummary cost={cost} />
          ) : (
            !loadFailed && (
              <p className="void-order-note">Checking what the void gives back…</p>
            )
          )}
        </div>
      )}
      {loadFailed && (
        <div className="order-window-error" role="alert">
          <p>What the void gives back could not be loaded.</p>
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

function VoidCostSummary({
  cost: { cash, onlineCents, drawer },
}: {
  cost: VoidCost;
}) {
  const totalCents = cash.totalCents ?? 0;
  const lines: Array<[string, MoneyCents]> = [
    ['Cash payment', cash.cashPaymentCents],
    ['Cash tip', cash.cashTipCents],
    ['Change still owed', cash.owedChangeCents ?? cents(0)],
  ];
  return (
    <section className="void-hand-back">
      {totalCents > 0 ? (
        <>
          <h3>This void will give back {formatMoney(totalCents)} in cash</h3>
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
          <p className="void-order-note">
            {drawer && `${drawer} `}
            Void the order first. Then you see the amount to hand back.
          </p>
        </>
      ) : (
        <h3>This void will give back no cash.</h3>
      )}
      {onlineCents > 0 && (
        <p className="void-order-note">
          The online payment of {formatMoney(onlineCents)} is returned
          separately. This app does not send it.
        </p>
      )}
    </section>
  );
}
