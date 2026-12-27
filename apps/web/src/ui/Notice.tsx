import type { ReactNode } from 'react';
import { Icon } from './Icon';

/** A message about the page: a failure, or what just happened. */
export function Notice({
  tone = 'info',
  title,
  children,
}: {
  tone?: 'danger' | 'info' | 'success';
  title: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div
      className={`ui-notice is-${tone}`}
      role={tone === 'danger' ? 'alert' : 'status'}
    >
      <Icon name={tone === 'danger' ? 'alert' : 'check'} />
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
