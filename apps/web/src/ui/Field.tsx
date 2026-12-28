import { useId, type ReactNode } from 'react';

export interface FieldControlProps {
  id: string;
  className: string;
  'aria-describedby': string | undefined;
  'aria-invalid': true | undefined;
  'aria-required': true | undefined;
}

/** Moves to the first wrong field. Call it when the errors are on the page. */
export function focusFirstError(form: HTMLElement) {
  form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
}

/** A visible label, the control, then help and error text tied to it. */
export function Field({
  id: givenId,
  label,
  help,
  error,
  required = false,
  className = '',
  children,
}: {
  /** Only when something outside the field points at the control. */
  id?: string;
  label: ReactNode;
  help?: ReactNode;
  error?: ReactNode;
  required?: boolean;
  className?: string;
  children: (control: FieldControlProps) => ReactNode;
}) {
  const ownId = useId();
  const id = givenId ?? ownId;
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  const describedBy =
    [help && helpId, error && errorId].filter(Boolean).join(' ') || undefined;

  return (
    <div className={`ui-field ${className}`.trim()}>
      <label htmlFor={id} id={`${id}-label`}>
        {label}
        {required && (
          <span className="ui-field-required" aria-hidden="true">
            {' '}
            *
          </span>
        )}
      </label>
      {children({
        id,
        className: 'ui-control',
        'aria-describedby': describedBy,
        'aria-invalid': error ? true : undefined,
        'aria-required': required || undefined,
      })}
      {help && (
        <p className="ui-field-help" id={helpId}>
          {help}
        </p>
      )}
      {error && (
        <p className="ui-field-error" id={errorId} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
