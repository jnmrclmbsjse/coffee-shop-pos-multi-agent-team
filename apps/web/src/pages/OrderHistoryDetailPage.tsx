import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useParams } from 'react-router-dom';
import type {
  LineDiscountKind,
  OrderHistoryDetailWithVoid,
  VoidedOrder,
} from '@coffee-shop/shared';
import {
  getOrderHistoryDetail,
  ReportingApiError,
} from '../reporting/api';
import { MoneyValue } from '../reporting/MoneyValue';
import {
  formatLinePreferences,
  formatOrderHistoryPaymentMethod,
  formatServiceType,
} from '../reporting/orderHistoryFormat';
import { VoidOrderDialog } from '../orders/VoidOrderDialog';
import {
  CashBack,
  VoidRecord,
} from '../orders/VoidRecord';
import { Button } from '../ui/Button';
import { DataTable } from '../ui/DataTable';
import { formatDate, formatDateTime, formatMoney } from '../ui/format';
import { Loading, Notice } from '../ui/Notice';
import { PageHeader } from '../ui/PageHeader';
import { Panel } from '../ui/Panel';
import { OrderStatusBadge, REMOVED_LABEL } from './OrderStatusBadge';
import './order-history.css';

function DetailValue({
  children,
  unavailable = false,
}: {
  children: React.ReactNode;
  unavailable?: boolean;
}) {
  return unavailable ? (
    <span className="order-unavailable">—</span>
  ) : (
    <>{children}</>
  );
}

function discountLabel(kind: LineDiscountKind): string {
  if (kind === 'SENIOR') return 'Senior';
  if (kind === 'PWD') return 'PWD';
  return 'None';
}

/** A void settles the change too, so its time alone does not say how. */
function changeSettledText(order: OrderHistoryDetailWithVoid): string | null {
  const returnedCents = order.cashBack?.owedChangeCents;
  if (order.status === 'Void' && returnedCents !== 0) {
    return returnedCents ? 'In the cash back' : 'Not recorded';
  }
  return order.changeSettledAt && formatDateTime(order.changeSettledAt);
}

const LOAD_FAILED = 'Order details could not be loaded.';

export function OrderHistoryDetailPage() {
  const { id = '' } = useParams();
  const location = useLocation();
  const [order, setOrder] = useState<OrderHistoryDetailWithVoid | null>(null);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState('');
  const [voidDialogOpen, setVoidDialogOpen] = useState(false);
  const [voidMessage, setVoidMessage] = useState('');
  const [voidNotice, setVoidNotice] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => setVoidNotice(''), [id]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setPageError('');
    setVoidDialogOpen(false);
    setVoidMessage('');
    void getOrderHistoryDetail(id)
      .then((result) => {
        if (active) {
          setOrder(result);
          document.title = `Order ${result.dayOrderNumber} · UCM Coffee Studio`;
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setPageError(
            error instanceof ReportingApiError && error.status === 404
              ? 'This sales order could not be found.'
              : LOAD_FAILED,
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [id, attempt]);

  const backTo = `/order-history${location.search}`;
  const isUnpaid = order?.status === 'Parked' || order?.removedUnpaid;

  function showVoided(correction: VoidedOrder, message: string) {
    setOrder(
      (current) =>
        current && {
          ...current,
          status: 'Void',
          voidReason: correction.voidReason,
          voidedAt: correction.recordedAt,
          voidedByName: correction.cashierNameSnapshot,
          cashBack: correction.cashBack,
          tipReturnedCents: correction.cashBack?.cashTipCents ?? null,
          changeSettledAt:
            current.changeOwedCents > 0
              ? (current.changeSettledAt ?? correction.recordedAt)
              : null,
        },
    );
    setVoidDialogOpen(false);
    setVoidNotice('');
    setVoidMessage(message);
  }

  return (
    <main className="ui-page">
      <Link className="ui-back-link" to={backTo}>
        Back to Order History
      </Link>

      {pageError && (
        <Notice tone="danger" title={pageError}>
          {pageError === LOAD_FAILED && (
            <div>
              <Button onClick={() => setAttempt((current) => current + 1)}>
                Try again
              </Button>
            </div>
          )}
        </Notice>
      )}
      {voidNotice && <Notice tone="warning" title={voidNotice} />}
      {loading && !order && <Loading label="Loading order details…" />}

      {order && (
        <article aria-busy={loading}>
          <PageHeader
            title={`Order ${order.dayOrderNumber}`}
            help={`Business day ${formatDate(order.businessDay)}`}
            actions={
              <div className="ui-actions">
                <OrderStatusBadge
                  status={order.status}
                  removedUnpaid={order.removedUnpaid}
                />
                {order.status === 'Completed' && (
                  <Button
                    kind="danger"
                    onClick={() => setVoidDialogOpen(true)}
                  >
                    Void order
                  </Button>
                )}
              </div>
            }
          />

          {voidMessage && <Notice tone="success" title={voidMessage} />}

          <dl className="order-detail-meta" aria-label="Order summary">
            <div>
              <dt>Customer</dt>
              <dd>{order.customerName ?? 'Walk-in'}</dd>
            </div>
            <div>
              <dt>Service</dt>
              <dd>{formatServiceType(order.serviceType)}</dd>
            </div>
            <div>
              <dt>Payment method</dt>
              <dd>{formatOrderHistoryPaymentMethod(order.paymentMethod)}</dd>
            </div>
          </dl>

          <div className="order-detail-grid">
            <Panel title="Items">
              <DataTable
                label="Order items"
                className="order-items-table"
                stacked
                minWidth="520px"
                rows={order.lines}
                rowKey={(line) => line.id}
                empty={<p className="order-items-empty">No order items</p>}
                columns={[
                  {
                    key: 'product',
                    heading: 'Product',
                    cell: (line) => <strong>{line.productName}</strong>,
                  },
                  { key: 'size', heading: 'Size', cell: (line) => line.size },
                  {
                    key: 'preferences',
                    heading: 'Preferences',
                    cell: (line) =>
                      formatLinePreferences(
                        line.preferences,
                        line.preferenceNote,
                      ) ?? '—',
                  },
                  {
                    key: 'quantity',
                    heading: 'Quantity',
                    numeric: true,
                    cell: (line) => line.quantity,
                  },
                  {
                    key: 'discount',
                    heading: 'Discount',
                    cell: (line) => (
                      <>
                        {discountLabel(line.discountKind)}
                        {line.discountKind !== 'NONE' && (
                          <small>Included in Total discount</small>
                        )}
                      </>
                    ),
                  },
                  {
                    key: 'total',
                    heading: 'Line total',
                    numeric: true,
                    cell: (line) => formatMoney(line.lineTotalCents),
                  },
                ]}
              />
            </Panel>

            <Panel title="Payment summary">
              <dl className="order-payment-summary">
                <div>
                  <dt>Subtotal</dt>
                  <dd>{formatMoney(order.subtotalCents)}</dd>
                </div>
                <div>
                  <dt>Total discount</dt>
                  <dd>{formatMoney(order.totalDiscountCents)}</dd>
                </div>
                <div className="is-total">
                  <dt>Total</dt>
                  <dd>{formatMoney(order.totalCents)}</dd>
                </div>
                <div className="is-group-start">
                  <dt>Cash portion</dt>
                  <dd>
                    <MoneyValue
                      cents={order.cashPortionCents}
                      unavailable={isUnpaid}
                    />
                  </dd>
                </div>
                <div>
                  <dt>Online portion</dt>
                  <dd>
                    <MoneyValue
                      cents={order.onlinePortionCents}
                      unavailable={isUnpaid}
                    />
                  </dd>
                </div>
                <div className="is-group-start">
                  <dt>Tip</dt>
                  <dd>
                    <MoneyValue cents={order.tipCents} unavailable={isUnpaid} />
                  </dd>
                </div>
                <div>
                  <dt>Cash received</dt>
                  <dd>
                    <MoneyValue
                      cents={order.cashReceivedCents}
                      unavailable={isUnpaid}
                    />
                  </dd>
                </div>
                <div>
                  <dt>Change owed</dt>
                  <dd>
                    <MoneyValue
                      cents={order.changeOwedCents}
                      unavailable={isUnpaid}
                    />
                  </dd>
                </div>
                <div>
                  <dt>Change settled</dt>
                  <dd>
                    <DetailValue
                      unavailable={
                        isUnpaid ||
                        (!order.changeSettledAt &&
                          !(order.status === 'Void' && order.changeOwedCents > 0))
                      }
                    >
                      {changeSettledText(order)}
                    </DetailValue>
                  </dd>
                </div>
                <div>
                  <dt>Completed</dt>
                  <dd>
                    <DetailValue
                      unavailable={
                        order.status !== 'Completed' || !order.completedAt
                      }
                    >
                      {order.completedAt && formatDateTime(order.completedAt)}
                    </DetailValue>
                  </dd>
                </div>
              </dl>
              {order.paymentMethod === 'Split' && (
                <p className="order-split-note">
                  Cash and online portions exclude tip and together equal Total.
                </p>
              )}
              {(order.voidedAt || order.voidReason) && (
                <div className="order-void-reason">
                  <h3>{order.removedUnpaid ? REMOVED_LABEL : 'Void reason'}</h3>
                  <p>
                    <VoidRecord order={order} />
                  </p>
                  <CashBack order={order} />
                  {order.voidReason && <p>{order.voidReason}</p>}
                </div>
              )}
            </Panel>
          </div>
        </article>
      )}

      {/* Portalled to body so no transformed ancestor can become the fixed
          backdrop's containing block and push the dialog off-screen. */}
      {order && voidDialogOpen &&
        createPortal(
          <VoidOrderDialog
            key={order.id}
            order={order}
            orderDate={order.businessDay}
            businessDate={order.businessDay}
            note="The void is recorded on the business day that is open now."
            whereToCheck="Check its status on this page."
            onClose={(notice) => {
              setVoidDialogOpen(false);
              if (!notice && !voidNotice) return;
              // Without a notice, the void in doubt was refused now.
              setVoidNotice(notice ?? '');
              // An older reading can still say Completed.
              setOrder(null);
              setAttempt((current) => current + 1);
            }}
            onVoided={showVoided}
          />,
          document.body,
        )}
    </main>
  );
}
