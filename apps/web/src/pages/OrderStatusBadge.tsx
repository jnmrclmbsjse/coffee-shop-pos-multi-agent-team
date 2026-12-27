import type { OrderHistoryStatus } from '@coffee-shop/shared';
import { Badge } from '../ui/Badge';

const TONES = {
  Completed: 'success',
  Parked: 'information',
  Void: 'neutral',
} as const;

export function OrderStatusBadge({ status }: { status: OrderHistoryStatus }) {
  return <Badge tone={TONES[status]}>{status}</Badge>;
}
