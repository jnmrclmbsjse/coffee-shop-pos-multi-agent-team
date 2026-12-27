import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useParams } from 'react-router-dom';
import type {
  LineDiscountKind,
  OrderHistoryDetail,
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
import { getDeviceId } from '../auth/device';
import { OrderCaptureApiError, voidOrder } from '../orders/api';
import { VoidOrderDialog } from '../orders/OrderSettlementDialogs';
import { Button } from '../ui/Button';
import { DataTable } from '../ui/DataTable';
import { formatDate, formatDateTime, formatMoney } from '../ui/format';
import { Loading, Notice } from '../ui/Notice';
import { PageHeader } from '../ui/PageHeader';
import { Panel } from '../ui/Panel';
import { OrderStatusBadge } from './OrderStatusBadge';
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

export function OrderHistoryDetailPage() {
  const { id = '' } = useParams();
  const location = useLocation();
  const [order, setOrder] = useState<OrderHistoryDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState('');
  const [voidDialogOpen, setVoidDialogOpen] = useState(false);
  const [isVoiding, setIsVoiding] = useState(false);
  const [voidError, setVoidError] = useState<string | null>(null);
  const [voidMessage, setVoidMessage] = useState('');
  // Reused across retries so a void whose response was lost replays.
  const voidClientGeneratedIdRef = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setPageError('');
    // The route can reuse this component for another order; a void ID carried
    // over would replay the previous order's void instead of voiding this one.
    voidClientGeneratedIdRef.current = null;
    setVoidDialogOpen(false);
    setVoidError(null);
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
  const isParked = order?.status === 'Parked';

  const closeVoidDialog = useCallback(() => {
    setVoidError(null);
    setVoidDialogOpen(false);
  }, []);

  async function confirmVoid(reason: string) {
    if (!order || isVoiding) return;
    const voidClientGeneratedId =
      voidClientGeneratedIdRef.current ?? globalThis.crypto.randomUUID();
    voidClientGeneratedIdRef.current = voidClientGeneratedId;
    setIsVoiding(true);
    setVoidError(null);
    try {
      const correction = await voidOrder(order.clientGeneratedId, {
        clientGeneratedId: voidClientGeneratedId,
        deviceId: getDeviceId(),
        voidReason: reason,
      });
      setOrder((current) =>
        current && current.id === order.id
          ? {
              ...current,
              status: 'Void',
              voidReason: correction.voidReason ?? reason,
              changeSettledAt:
                current.changeOwedCents > 0
                  ? (current.changeSettledAt ?? correction.recordedAt)
                  : null,
            }
          : current,
      );
      setVoidDialogOpen(false);
      setVoidMessage(
        `Order ${order.dayOrderNumber} marked void. Enter a new order for any correction.`,
      );
    } catch (error) {
      setVoidError(
        error instanceof OrderCaptureApiError
          ? error.message
          : 'The order could not be voided. Try again.',
      );
    } finally {
      setIsVoiding(false);
    }
  }

  return (
    <main className="ui-page">
      <Link className="ui-back-link" to={backTo}>
        Back to Order History
      </Link>

      {pageError && <Notice tone="danger" title={pageError} />}
      {loading && !order && <Loading label="Loading order details…" />}

      {order && (
        <article aria-busy={loading}>
          <PageHeader
            title={`Order ${order.dayOrderNumber}`}
            help={`Business day ${formatDate(order.businessDay)}`}
            actions={
              <div className="ui-actions">
                <OrderStatusBadge status={order.status} />
                {order.status === 'Completed' && (
                  <Button
                    kind="danger"
                    onClick={() => {
                      setVoidError(null);
                      setVoidDialogOpen(true);
                    }}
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
                minWidth="620px"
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
                      unavailable={isParked}
                    />
                  </dd>
                </div>
                <div>
                  <dt>Online portion</dt>
                  <dd>
                    <MoneyValue
                      cents={order.onlinePortionCents}
                      unavailable={isParked}
                    />
                  </dd>
                </div>
                <div className="is-group-start">
                  <dt>Tip</dt>
                  <dd>
                    <MoneyValue cents={order.tipCents} unavailable={isParked} />
                  </dd>
                </div>
                <div>
                  <dt>Cash received</dt>
                  <dd>
                    <MoneyValue
                      cents={order.cashReceivedCents}
                      unavailable={isParked}
                    />
                  </dd>
                </div>
                <div>
                  <dt>Change owed</dt>
                  <dd>
                    <MoneyValue
                      cents={order.changeOwedCents}
                      unavailable={isParked}
                    />
                  </dd>
                </div>
                <div>
                  <dt>Change settled</dt>
                  <dd>
                    <DetailValue
                      unavailable={
                        isParked ||
                        (!order.changeSettledAt &&
                          !(order.status === 'Void' && order.changeOwedCents > 0))
                      }
                    >
                      {order.changeSettledAt
                        ? formatDateTime(order.changeSettledAt)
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
              {order.voidReason && (
                <div className="order-void-reason">
                  <h3>Void reason</h3>
                  <p>{order.voidReason}</p>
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
            order={order}
            isSaving={isVoiding}
            serverError={voidError}
            note="The void is recorded on the business day that is open now."
            onClose={closeVoidDialog}
            onConfirm={confirmVoid}
          />,
          document.body,
        )}
    </main>
  );
}
