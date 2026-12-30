import { useEffect, useId, useRef, useState } from 'react';
import { AmountInput } from './AmountInput';
import { Field } from './Field';

/** Null when empty. NaN when it is not a whole number, so a check refuses it. */
export function wholeNumber(value: string): number | null {
  const typed = value.trim();
  if (typed === '') return null;
  return /^(\d+|\d{1,3}(,\d{3})+)$/.test(typed)
    ? Number(typed.replaceAll(',', ''))
    : Number.NaN;
}

/** Null when empty. NaN when it is not a number such as 4.5. */
export function decimalNumber(value: string): number | null {
  const typed = value.trim();
  if (typed === '') return null;
  return /^(\d+(\.\d*)?|\.\d+)$/.test(typed) ? Number(typed) : Number.NaN;
}

/** On the way to 1,000 a person types `1,00`, so commas and spaces can wait. */
const canStillBeRight = (value: string, decimals: boolean) =>
  (decimals ? /^\d*\.?\d*$/ : /^[\d,\s]*$/).test(value);

let isPressed = false;
const setPressed = (value: boolean) => () => (isPressed = value);
document.addEventListener('pointerdown', setPressed(true), true);
document.addEventListener('pointerup', setPressed(false), true);
document.addEventListener('pointercancel', setPressed(false), true);

/**
 * A message moves the page, and a tap would then miss what it was meant for. A
 * finger is already up when the box loses the focus, and its click comes next.
 */
export function afterTap(action: () => void) {
  if (!isPressed) return void window.setTimeout(action);
  const done = () => {
    document.removeEventListener('pointerup', done, true);
    document.removeEventListener('pointercancel', done, true);
    window.setTimeout(action);
  };
  document.addEventListener('pointerup', done, true);
  document.addEventListener('pointercancel', done, true);
}

/**
 * A box for a whole number, or one such as 4.5 with `decimals`, with its unit.
 * It says what is wrong while the person types or leaves the box, and until the
 * number is right.
 */
export function NumberField({
  id: givenId,
  label,
  help,
  error,
  required,
  unit = '',
  placeholder,
  value,
  problem,
  decimals = false,
  onChange,
}: {
  id?: string;
  label: string;
  help?: string;
  /** From the last try to save. */
  error?: string;
  required?: boolean;
  /** In the box, only for the eye. The label must have it too. */
  unit?: string;
  placeholder?: string;
  value: string;
  /** What is wrong with a typed value. Null for a right one. */
  problem: (value: string) => string | null;
  decimals?: boolean;
  onChange: (value: string) => void;
}) {
  const ownId = useId();
  const id = givenId ?? ownId;
  const inputRef = useRef<HTMLInputElement>(null);
  const [isChecked, setIsChecked] = useState(false);
  const wrong = value.trim() === '' ? null : problem(value);
  const shown = isChecked || !canStillBeRight(value, decimals) ? wrong : null;

  useEffect(() => {
    const input = inputRef.current!;
    // Only one typed letter is kept out. A paste, or a sign such as "1.5", goes
    // in and gets the message: taking the point out would make it 15. React's
    // own onBeforeInput does not tell typing from a paste.
    const keepLettersOut = (event: InputEvent) => {
      if (event.inputType === 'insertText' && /^\p{L}$/u.test(event.data ?? '')) {
        event.preventDefault();
      }
    };
    input.addEventListener('beforeinput', keepLettersOut);
    return () => input.removeEventListener('beforeinput', keepLettersOut);
  }, []);

  return (
    <Field
      id={id}
      label={label}
      help={help}
      error={shown ?? error}
      required={required}
    >
      {(control) => (
        <AmountInput
          {...control}
          ref={inputRef}
          unit={unit}
          inputMode={decimals ? 'decimal' : 'numeric'}
          autoComplete="off"
          placeholder={placeholder}
          value={value}
          onChange={(event) => {
            const typed = event.target.value;
            if (problem(typed) === null) setIsChecked(false);
            onChange(typed);
          }}
          onBlur={() => afterTap(() => setIsChecked(wrong !== null))}
        />
      )}
    </Field>
  );
}
