import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Field } from './Field';
import { afterTap } from './NumberField';

const OTHER = 'another word';
const TYPING_PAUSE = 600;

export interface WordChoice {
  value: string;
  label: string;
}

/**
 * A list of known words, and a text box for a word that is not in it. What is
 * saved is the word itself.
 */
export function WordField({
  id,
  label,
  ownWordLabel,
  help,
  note,
  error,
  required,
  maxLength,
  words,
  chosen,
  value,
  isOwnWord,
  onChange,
}: {
  id?: string;
  label: string;
  ownWordLabel: string;
  help?: string;
  /** Said when it appears. It waits while the person types: "galon" starts with g. */
  note?: ReactNode;
  error?: string;
  required?: boolean;
  maxLength?: number;
  words: WordChoice[];
  /** The value of the choice that says the same as `value`. */
  chosen: string;
  value: string;
  /**
   * Kept by the page. Worked out from the word, the box would close at "can"
   * on the way to "canister".
   */
  isOwnWord: boolean;
  onChange: (value: string, isOwnWord: boolean) => void;
}) {
  const takesFocus = useRef(false);
  const [isTyping, setIsTyping] = useState(false);
  useEffect(() => {
    if (!isTyping) return;
    const pause = window.setTimeout(
      () => afterTap(() => setIsTyping(false)),
      TYPING_PAUSE,
    );
    return () => window.clearTimeout(pause);
  }, [isTyping, value]);
  return (
    <div className="ui-word-field">
      <Field
        id={id}
        label={label}
        help={help}
        error={isOwnWord ? undefined : error}
        required={required}
      >
        {(control) => (
          <select
            {...control}
            value={isOwnWord ? OTHER : chosen}
            onChange={(event) => {
              const isOther = event.target.value === OTHER;
              takesFocus.current = isOther;
              onChange(isOther ? '' : event.target.value, isOther);
            }}
          >
            {words.map((word) => (
              <option key={word.value} value={word.value}>
                {word.label}
              </option>
            ))}
            <option value={OTHER}>Another word…</option>
          </select>
        )}
      </Field>
      {isOwnWord && (
        <Field label={ownWordLabel} error={error} required={required}>
          {(control) => (
            <input
              {...control}
              // Only after the choice, never when the page opens.
              ref={(input) => {
                if (input && takesFocus.current) {
                  takesFocus.current = false;
                  input.focus();
                }
              }}
              autoComplete="off"
              maxLength={maxLength}
              value={value}
              onChange={(event) => {
                setIsTyping(true);
                onChange(event.target.value, true);
              }}
            />
          )}
        </Field>
      )}
      <div aria-live="polite">{!isTyping && note}</div>
    </div>
  );
}
