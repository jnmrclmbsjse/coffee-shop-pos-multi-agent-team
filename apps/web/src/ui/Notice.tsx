import { useEffect, useRef, type ReactNode } from 'react';
import { Icon } from './Icon';

/** A message about the page: a failure, or what just happened. */
export function Notice({
  tone = 'info',
  title,
  takeFocus = false,
  children,
}: {
  tone?: 'danger' | 'info' | 'success' | 'warning';
  title: ReactNode;
  /** For a long window, where the message can be out of view. */
  takeFocus?: boolean;
  children?: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (takeFocus) ref.current?.focus();
  }, [takeFocus]);
  return (
    <div
      ref={ref}
      tabIndex={takeFocus ? -1 : undefined}
      className={`ui-notice is-${tone}`}
      role={tone === 'danger' ? 'alert' : 'status'}
    >
      <Icon
        name={tone === 'danger' || tone === 'warning' ? 'alert' : 'check'}
      />
      <div>
        <strong>{title}</strong>
        {children}
      </div>
    </div>
  );
}

export function Loading({ label }: { label: string }) {
  return (
    <div className="ui-loading" role="status">
      <span className="spinner spinner-dark" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}
