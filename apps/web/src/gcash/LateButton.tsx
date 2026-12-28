import type { ComponentProps } from 'react';
import { Button } from '../ui/Button';
import { useReady } from './use-ready';

/** For the main button of a view that opens under the finger. */
export function LateButton({ busy, ...rest }: ComponentProps<typeof Button>) {
  const ready = useReady();
  return <Button {...rest} busy={busy || !ready} />;
}
