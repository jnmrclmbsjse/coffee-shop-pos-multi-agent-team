import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useParams } from 'react-router-dom';
import type {
  LineDiscountKind,
  Order,
  OrderHistoryDetailWithVoid,
} from '@coffee-shop/shared';
import {
  getOrderHistoryDetail,
  ReportingApiError,
} from '../reporting/api';
import { ReportingLoading, ReportingNotice } from '../reporting/components';
import { MoneyValue } from '../reporting/MoneyValue';
import {
  formatLinePreferences,
  formatOrderHistoryPaymentMethod,
  formatServiceType,
  formatTimestamp,
} from '../reporting/orderHistoryFormat';
import { formatBusinessDate, formatMoney } from '../reporting/format';
import { VoidOrderDialog } from '../orders/VoidOrderDialog';
import { VoidRecord, voidedTipText } from '../orders/VoidRecord';
import { REMOVED_LABEL } from './OrderStatusBadge';

function StatusBadge({ order }: { order: OrderHistoryDetailWithVoid }) {
  if (order.removedUnpaid) {
    return <span className="order-status">{REMOVED_LABEL}</span>;
  }
  return (
    <span
      className={`order-status order-status-${order.status.toLowerCase()}`}
    >
      {order.status}
    </span>
  );
}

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

export function OrderHistoryDetailPage() {
  const { id = '' } = useParams();
  const location = useLocation();
  const [order, setOrder] = useState<OrderHistoryDetailWithVoid | null>(null);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState('');
  const [voidDialogOpen, setVoidDialogOpen] = useState(false);
  const [voidMessage, setVoidMessage] = useState('');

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
              : 'Order details could not be loaded. Try again.',
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [id]);

  const backTo = `/order-history${location.search}`;
  const tipText = order && voidedTipText(order);
  const isUnpaid = order?.status === 'Parked' || order?.removedUnpaid;

  function showVoided(correction: Order, message: string) {
    setOrder(
      (current) =>
        current && {
          ...current,
          status: 'Void',
          voidReason: correction.voidReason,
          voidedAt: correction.recordedAt,
          voidedByName: correction.cashierNameSnapshot,
          tipReturnedCents: current.tipCents,
          changeSettledAt:
            current.changeOwedCents > 0
              ? (current.changeSettledAt ?? correction.recordedAt)
              : null,
        },
    );
    setVoidDialogOpen(false);
    setVoidMessage(message);
  }

  return (
    <main className="reporting-page order-history-page">
      <Link className="order-back-link" to={backTo}>
        Back to Order History
      </Link>

      {pageError && <ReportingNotice>{pageError}</ReportingNotice>}
      {loading && !order && <ReportingLoading label="Loading order details…" />}

      {order && (
        <article aria-busy={loading}>
          <header className="order-detail-head">
            <div>
              <p className="reporting-context">Order History</p>
              <h1>Order {order.dayOrderNumber}</h1>
              <p>
                Business day {formatBusinessDate(order.businessDay, 'long')}
              </p>
            </div>
            <div className="order-detail-head-actions">
              <StatusBadge order={order} />
              {order.status === 'Completed' && (
                <button
                  type="button"
                  className="catalog-button danger"
                  onClick={() => setVoidDialogOpen(true)}
                >
                  Void order
                </button>
              )}
            </div>
          </header>

          {voidMessage && (
            <p className="order-void-feedback" role="status">
              {voidMessage}
            </p>
          )}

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
            <section className="order-detail-section" aria-labelledby="items-title">
              <h2 id="items-title">Items</h2>
              <div
                className="report-table-region"
                tabIndex={0}
                aria-label="Order item details, horizontally scrollable"
              >
                <table className="report-table order-items-table">
                  <thead>
                    <tr>
                      <th scope="col">Product</th>
                      <th scope="col">Size</th>
                      <th scope="col">Preferences</th>
                      <th scope="col" className="num">Quantity</th>
                      <th scope="col">Discount</th>
                      <th scope="col" className="num">Line total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {order.lines.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="order-items-empty">
                          No order items
                        </td>
                      </tr>
                    ) : (
                      order.lines.map((line) => (
                        <tr key={line.id}>
                          <td className="order-customer">{line.productName}</td>
                          <td>{line.size}</td>
                          <td>
                            {formatLinePreferences(
                              line.preferences,
                              line.preferenceNote,
                            ) ?? '—'}
                          </td>
                          <td className="num">{line.quantity}</td>
                          <td>
                            {discountLabel(line.discountKind)}
                            {line.discountKind !== 'NONE' && (
                              <small className="order-line-note">
                                Included in Total discount
                              </small>
                            )}
                          </td>
                          <td className="num">{formatMoney(line.lineTotalCents)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            <section
              className="order-detail-section"
              aria-labelledby="payment-summary-title"
            >
              <h2 id="payment-summary-title">Payment summary</h2>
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
                      {order.changeSettledAt
                        ? formatTimestamp(order.changeSettledAt)
                        : 'Returned with the void'}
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
                      {formatTimestamp(order.completedAt)}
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
                  {tipText && <p>{tipText}</p>}
                  {order.voidReason && <p>{order.voidReason}</p>}
                </div>
              )}
            </section>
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
            businessDate={order.businessDay}
            note="The void is recorded on the business day that is open now."
            onClose={(notice = '') => {
              setVoidDialogOpen(false);
              setVoidMessage(notice);
            }}
            onVoided={showVoided}
          />,
          document.body,
        )}
    </main>
  );
}
