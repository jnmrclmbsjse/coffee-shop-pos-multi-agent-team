/** One answer from a short list, shown as buttons that are real radios. */
export function ChoiceGroup<Value extends string>({
  name,
  legend,
  choices,
  value,
  onChange,
  required = false,
  disabled = false,
  error,
}: {
  name: string;
  legend: string;
  choices: readonly { value: Value; label: string; help?: string }[];
  value: Value | '';
  onChange: (value: Value) => void;
  required?: boolean;
  disabled?: boolean;
  error?: string;
}) {
  const errorId = `${name}-error`;
  return (
    <fieldset className="ui-choices">
      <legend>
        {legend}
        {required && (
          <span className="ui-field-required" aria-hidden="true">
            {' '}
            *
          </span>
        )}
      </legend>
      <div>
        {choices.map((choice) => (
          <label key={choice.value}>
            <input
              type="radio"
              name={name}
              value={choice.value}
              checked={value === choice.value}
              required={required}
              disabled={disabled}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errorId : undefined}
              onChange={() => onChange(choice.value)}
            />
            <span>
              {choice.label}
              {choice.help && <small>{choice.help}</small>}
            </span>
          </label>
        ))}
      </div>
      {error && (
        <p className="ui-field-error" id={errorId} role="alert">
          {error}
        </p>
      )}
    </fieldset>
  );
}
