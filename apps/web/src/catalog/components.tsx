import type { ReactNode } from 'react';
import { Badge } from '../ui/Badge';

export { LoadingRows } from '../ui/DataTable';
export { Icon } from '../ui/Icon';
export { Notice } from '../ui/Notice';
export { Switch } from '../ui/Switch';

export function StateBadge({
  active,
  trueLabel,
  falseLabel,
}: {
  active: boolean;
  trueLabel: string;
  falseLabel: string;
}) {
  return (
    <Badge tone={active ? 'success' : 'neutral'}>
      {active ? trueLabel : falseLabel}
    </Badge>
  );
}

export function PromotionBadge({ children }: { children: ReactNode }) {
  return <Badge tone="information">{children}</Badge>;
}
