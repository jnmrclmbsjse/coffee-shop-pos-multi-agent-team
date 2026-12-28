import type { ReactNode } from 'react';
import { Button } from '../ui/Button';
import { Field } from '../ui/Field';
import { FilterBar } from '../ui/FilterBar';
import { formatDate } from '../ui/format';
import { Notice } from '../ui/Notice';

/** From and To. The report loads as soon as both dates are valid. */
export function ReportRange({
  from,
  to,
  setFrom,
  setTo,
  invalid,
  actions,
}: {
  from: string;
  to: string;
  setFrom: (value: string) => void;
  setTo: (value: string) => void;
  invalid: string;
  actions?: ReactNode;
}) {
  const errorId = invalid ? 'range-error' : undefined;
  return (
    <>
      <FilterBar label="Report range" actions={actions}>
        <Field label="From">
          {(control) => (
            <input
              {...control}
              type="date"
              value={from}
              aria-invalid={invalid ? true : undefined}
              aria-describedby={errorId}
              onChange={(event) => setFrom(event.target.value)}
            />
          )}
        </Field>
        <Field label="To">
          {(control) => (
            <input
              {...control}
              type="date"
              value={to}
              aria-invalid={invalid ? true : undefined}
              aria-describedby={errorId}
              onChange={(event) => setTo(event.target.value)}
            />
          )}
        </Field>
      </FilterBar>
      {invalid && (
        <p className="ui-field-error report-range-error" id={errorId} role="alert">
          {invalid}
        </p>
      )}
    </>
  );
}

export function ReportFailure({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <Notice tone="danger" title={message}>
      <Button className="report-retry" onClick={onRetry}>
        Try again
      </Button>
    </Notice>
  );
}

export function DateRangeLabel({ from, to }: { from: string; to: string }) {
  return (
    <strong>
      {formatDate(from)}
      {from !== to && ` to ${formatDate(to)}`}
    </strong>
  );
}
