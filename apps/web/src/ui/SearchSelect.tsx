import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type Ref,
} from 'react';
import type { FieldControlProps } from './Field';
import { Icon } from './Icon';
import { headerHeight, scrollUnderHeader } from './under-header';

export interface SearchOption {
  id: string;
  /** In the field after a choice. No two options should share one. */
  label: string;
  name: string;
  /** Beside the name in the list. It is searched too. */
  detail?: string;
}

/** Text in the field that is no option. `left` when the person went on. */
export type UnfinishedText = 'typing' | 'left' | null;

const ROW = 44;
const ROOMY_ROWS = 4;
const MOST_ROWS = 8;
const USE_ARROWS = 'Use the arrow keys to choose one.';
/** Longer than a double tap. */
const CLOSING_MS = 400;

const plain = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

function find(options: SearchOption[], text: string) {
  const wanted = plain(text);
  if (!wanted) return { found: options, only: null };
  const isExact = (option: SearchOption) =>
    plain(option.name) === wanted || plain(option.label) === wanted;
  const matches = options.filter((option) => {
    const all = plain(`${option.label} ${option.name} ${option.detail ?? ''}`);
    return wanted.split(' ').every((word) => all.includes(word));
  });
  const exact = matches.filter(isExact);
  const found = [...exact, ...matches.filter((option) => !isExact(option))];
  const only = exact.length === 1 || found.length === 1 ? found[0]! : null;
  return { found, only };
}

/**
 * One choice from a long list, found by typing. It follows the ARIA combobox
 * pattern. Text that is no option never reaches `onChange`.
 */
export function SearchSelect({
  control,
  options,
  value,
  placeholder,
  clearLabel,
  noMatch,
  disabled = false,
  readOnly = false,
  inputRef,
  onChange,
  onUnfinished,
}: {
  control: FieldControlProps;
  options: SearchOption[];
  /** Empty when nothing is chosen. */
  value: string;
  placeholder?: string;
  clearLabel: string;
  noMatch: string;
  disabled?: boolean;
  /** Keeps the focus and the choice, for a form that saves. */
  readOnly?: boolean;
  inputRef?: Ref<HTMLInputElement>;
  /** Not called when the same option is chosen again. */
  onChange: (id: string) => void;
  /**
   * The form must not be sent while this is set. Leave it out for a filter:
   * text that is no option then goes back to the choice.
   */
  onUnfinished?: (text: UnfinishedText) => void;
}) {
  const listId = useId();
  const boxRef = useRef<HTMLDivElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const ownRef = useRef<HTMLInputElement>(null);
  const byTouch = useRef(false);
  const [state, setState] = useState<'closed' | 'open' | 'closing'>('closed');
  /** Null when the field shows the choice. */
  const [typed, setTyped] = useState<string | null>(null);
  const [moved, setMoved] = useState<string | null>(null);
  const [needsArrows, setNeedsArrows] = useState(false);
  const [isCut, setIsCut] = useState(false);
  /** Kept while the list closes, for the second tap of a double tap. */
  const [isAbove, setIsAbove] = useState(false);
  const open = state === 'open';
  const chosen = options.find(({ id }) => id === value);
  const text = typed ?? chosen?.label ?? '';
  const { found, only } = find(options, typed ?? '');
  const markedAt = found.findIndex(
    ({ id }) => id === (moved ?? (typed === null ? value : only?.id)),
  );
  const marked = open ? found[markedAt] : undefined;
  const locked = disabled || readOnly;

  // The form was emptied or changed from outside.
  useEffect(() => setTyped(null), [value]);

  useEffect(() => {
    if (state !== 'closing') return;
    const timer = setTimeout(() => setState('closed'), CLOSING_MS);
    return () => clearTimeout(timer);
  }, [state]);

  useLayoutEffect(() => {
    const box = boxRef.current;
    const popup = popupRef.current;
    if (!open || !box || !popup) return;
    const view = window.visualViewport;

    /** Above the on-screen keyboard, or over the field when that has more room. */
    function place() {
      const field = box!.getBoundingClientRect();
      const top = view?.offsetTop ?? 0;
      const bottom = top + (view?.height ?? window.innerHeight);
      const below = bottom - field.bottom - 8;
      const above = field.top - Math.max(top, headerHeight()) - 8;
      const goesUp = below < ROW * ROOMY_ROWS && above > below;
      setIsAbove(goesUp);
      popup!.style.maxHeight = `${Math.min(
        ROW * MOST_ROWS,
        Math.max(ROW, goesUp ? above : below),
      )}px`;
    }

    // The keyboard takes half of the screen.
    if (byTouch.current) scrollUnderHeader(box.closest('.ui-field') ?? box);
    place();
    view?.addEventListener('resize', place);
    view?.addEventListener('scroll', place);
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      view?.removeEventListener('resize', place);
      view?.removeEventListener('scroll', place);
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open]);

  const label = typed === null ? chosen?.label : undefined;
  useLayoutEffect(() => {
    const input = ownRef.current;
    if (!input) return;
    const measure = () =>
      setIsCut(Boolean(label) && input.scrollWidth > input.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(input);
    return () => observer.disconnect();
  }, [label]);

  useEffect(() => {
    if (!marked) return;
    popupRef.current
      ?.querySelector('.is-marked')
      ?.scrollIntoView?.({ block: 'nearest' });
  }, [marked?.id]);

  function show() {
    if (locked || open) return;
    setMoved(null);
    setNeedsArrows(false);
    setState('open');
    ownRef.current?.select();
  }

  function take(option: SearchOption, next: 'closed' | 'closing' = 'closed') {
    setTyped(null);
    setMoved(null);
    setState(next);
    onUnfinished?.(null);
    if (option.id !== value) onChange(option.id);
  }

  function type(event: ChangeEvent<HTMLInputElement>) {
    if (locked) return;
    const next = event.target.value;
    setMoved(null);
    setNeedsArrows(false);
    if (next === '') return clear();
    setTyped(next);
    setState('open');
    onUnfinished?.('typing');
  }

  function clear() {
    setTyped(null);
    setMoved(null);
    onUnfinished?.(null);
    if (value !== '') onChange('');
  }

  function leave() {
    byTouch.current = false;
    if (state === 'open') setState('closed');
    if (typed === null) return;
    if (onUnfinished) onUnfinished('left');
    else setTyped(null);
  }

  function press(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || locked) {
      if (event.key === 'Enter') event.preventDefault();
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) return show();
      if (found.length === 0) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      const from = markedAt === -1 && step === -1 ? 0 : markedAt;
      setNeedsArrows(false);
      setMoved(found[(from + step + found.length) % found.length]!.id);
    } else if (event.key === 'Enter') {
      // A list never sends its form.
      event.preventDefault();
      if (marked) take(marked);
      else if (open && found.length > 0) setNeedsArrows(true);
    } else if (event.key === 'Tab') {
      if (marked) take(marked);
    } else if (event.key === 'Escape' && open) {
      // The window around it waits: see Dialog.
      setState('closed');
    }
  }

  /** A press on the list or a button must not take the focus off the field. */
  const keepFocus = (event: MouseEvent) => event.preventDefault();

  let status = '';
  if (open && found.length === 0) status = noMatch;
  else if (open) {
    status = [
      typed !== null &&
        `${found.length} ${found.length === 1 ? 'match' : 'matches'}.`,
      needsArrows && USE_ARROWS,
    ]
      .filter(Boolean)
      .join(' ');
  }

  return (
    <>
      <div className="ui-search" ref={boxRef}>
        <input
          {...control}
          // The box around it owns the border and the focus ring.
          className={undefined}
          ref={(element) => {
            ownRef.current = element;
            if (typeof inputRef === 'function') inputRef(element);
            else if (inputRef) inputRef.current = element;
          }}
          type="text"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-activedescendant={marked ? `${listId}-${marked.id}` : undefined}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder={placeholder}
          value={text}
          disabled={disabled}
          readOnly={readOnly}
          onPointerDown={(event: PointerEvent) => {
            byTouch.current = event.pointerType === 'touch';
          }}
          onClick={show}
          onChange={type}
          onKeyDown={press}
          onBlur={leave}
        />
        <div className="ui-search-buttons">
          {text && !locked && (
            <button
              type="button"
              aria-label={clearLabel}
              onMouseDown={keepFocus}
              onClick={() => {
                clear();
                setState('closed');
                ownRef.current?.focus();
              }}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="m6 6 12 12M18 6 6 18" />
              </svg>
            </button>
          )}
          <button
            type="button"
            tabIndex={-1}
            aria-label="Show the list"
            aria-expanded={open}
            disabled={locked}
            onMouseDown={keepFocus}
            onPointerDown={(event) => {
              byTouch.current = event.pointerType === 'touch';
            }}
            onClick={() => {
              if (open) return setState('closed');
              ownRef.current?.focus();
              show();
            }}
          >
            <Icon name="chevron" />
          </button>
        </div>
        {state !== 'closed' && (
          <div
            className={[
              'ui-search-popup',
              isAbove && 'is-above',
              !open && 'is-closing',
            ]
              .filter(Boolean)
              .join(' ')}
            ref={popupRef}
            aria-hidden={!open || undefined}
            onMouseDown={keepFocus}
          >
            {needsArrows && (
              <p className="ui-search-hint" aria-hidden="true">
                {USE_ARROWS}
              </p>
            )}
            <ul id={listId} role="listbox" aria-labelledby={`${control.id}-label`}>
              {found.map((option, index) => (
                <li
                  key={option.id}
                  id={`${listId}-${option.id}`}
                  role="option"
                  aria-selected={option.id === value}
                  className={open && index === markedAt ? 'is-marked' : undefined}
                  onClick={() => {
                    if (open) take(option, 'closing');
                  }}
                >
                  <span>{option.name}</span>
                  {option.detail && <small>{option.detail}</small>}
                  {option.id === value && <Icon name="check" />}
                </li>
              ))}
            </ul>
            {found.length === 0 && <p aria-hidden="true">{noMatch}</p>}
          </div>
        )}
        <span className="sr-only" aria-live="polite">
          {status}
        </span>
      </div>
      {isCut && (
        <p className="ui-search-label" aria-hidden="true">
          {label}
        </p>
      )}
    </>
  );
}
