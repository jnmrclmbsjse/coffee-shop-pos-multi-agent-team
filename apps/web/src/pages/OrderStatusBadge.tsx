import type { OrderHistoryStatus } from '@coffee-shop/shared';
import { Badge } from '../ui/Badge';

const TONES = {
  Completed: 'success',
  Parked: 'information',
  Void: 'neutral',
} as const;

export const REMOVED_LABEL = 'Removed, not paid';

export function OrderStatusBadge({
  status,
  removedUnpaid = false,
}: {
  status: OrderHistoryStatus;
  removedUnpaid?: boolean;
}) {
  return (
    <Badge tone={TONES[status]}>{removedUnpaid ? REMOVED_LABEL : status}</Badge>
  );
}
