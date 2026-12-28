import { useId } from 'react';
import './gcash.css';

/** One choice from a few, each with a line that says what it does. */
export function ChoiceCards<Value extends string>({
  legend,
  choices,
  value,
  onChange,
  error,
  disabled = false,
  wide = false,
}: {
  legend: string;
  choices: ReadonlyArray<{ value: Value; label: string; text: string }>;
  value: Value | null;
  onChange: (value: Value) => void;
  error?: string;
  disabled?: boolean;
  /** For lines that are a sentence or two. */
  wide?: boolean;
}) {
  const id = useId();
  return (
    <fieldset
      className={`gcash-choices${wide ? ' is-wide' : ''}`}
      role="radiogroup"
      aria-required="true"
      aria-invalid={error ? true : undefined}
      aria-describedby={error ? `${id}-error` : undefined}
      disabled={disabled}
    >
      <legend>
        {legend}{' '}
        <span className="ui-field-required" aria-hidden="true">
          *
        </span>
      </legend>
      <div>
        {choices.map((choice) => (
          <label key={choice.value}>
            <input
              type="radio"
              name={id}
              value={choice.value}
              checked={choice.value === value}
              onChange={() => onChange(choice.value)}
            />
            <span>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="m5 12 5 5 9-10" />
              </svg>
              <strong>{choice.label}</strong> <small>{choice.text}</small>
            </span>
          </label>
        ))}
      </div>
      {error && (
        <p className="ui-field-error" id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
    </fieldset>
  );
}
