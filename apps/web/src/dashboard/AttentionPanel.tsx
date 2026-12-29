import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';
import {
  ATTENTION_SOURCES,
  type AttentionItem,
  type AttentionSource,
  checkedWords,
  MAX_OPEN_LINES,
} from './attention-sources';
import {
  type AttentionAction,
  attentionReducer,
  isClear,
  itemOf,
  type RowState,
  startState,
  summaryWords,
} from './attention-state';
import { readTime } from './keep-answer';
import { useCheckOnReturn } from './use-check-on-return';
import './attention-panel.css';

/** After this, a slow check gets a cell of its own. */
const FIRST_ANSWERS_MS = 1_000;

function Retry({
  label,
  busy,
  onRetry,
}: {
  label: string;
  busy: boolean;
  onRetry: () => void;
}) {
  return (
    <Button aria-label={`Try again: ${label}`} busy={busy} onClick={onRetry}>
      Try again
    </Button>
  );
}

function Alert({
  label,
  item,
  oldSince,
  retry,
}: {
  label: string;
  item: AttentionItem;
  /** When it was read, if a newer check failed. */
  oldSince: number | null;
  retry: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const { to, action } = item;
  const lines = [
    ...item.lines.map((words) => ({ words, className: undefined })),
    ...(item.quietLines ?? []).map((words) => ({ words, className: 'attention-quiet' })),
  ];
  const folded = lines.length - MAX_OPEN_LINES;
  const toggle = open ? 'Show less' : `Show ${folded} more`;
  return (
    <>
      <div className="attention-words">
        {/* Two cups can have the same words, so the words are no key. */}
        {(open ? lines : lines.slice(0, MAX_OPEN_LINES)).map(({ words, className }, index) => (
          <p key={index} className={className}>
            {words}
          </p>
        ))}
        {oldSince !== null && (
          <p className="attention-old">
            This could not be updated. It is from {readTime(oldSince)}.
          </p>
        )}
      </div>
      <div className="attention-actions">
        <Link
          className="ui-link attention-action"
          to={to}
          aria-label={`${action}: ${label}`}
        >
          {action}
        </Link>
        {folded > 0 && (
          <Button
            aria-label={`${toggle}: ${label}`}
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            {toggle}
          </Button>
        )}
        {oldSince !== null && retry}
      </div>
    </>
  );
}

function AttentionCell({
  source: { id, label, subject },
  row,
  onRetry,
}: {
  source: AttentionSource;
  row: RowState;
  onRetry: () => void;
}) {
  const item = itemOf(row);
  const retry = <Retry label={label} busy={row.pending} onRetry={onRetry} />;
  return (
    <li className="attention-cell" data-source={id}>
      <h3>{label}</h3>
      {item ? (
        <Alert
          label={label}
          item={item}
          oldSince={
            row.old && typeof row.answer === 'object' ? row.answer.readAt : null
          }
          retry={retry}
        />
      ) : row.answer === 'failed' ? (
        <>
          <p className="attention-words">Could not check {subject}.</p>
          <div className="attention-actions">{retry}</div>
        </>
      ) : (
        <p className="attention-checking">Checking…</p>
      )}
    </li>
  );
}

export function AttentionPanel({
  sources = ATTENTION_SOURCES,
}: {
  sources?: readonly AttentionSource[];
}) {
  const [{ rows, summary }, dispatch] = useReducer(
    attentionReducer,
    sources.map((source) => source.id),
    startState,
  );
  const headingRef = useRef<HTMLHeadingElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const newestCheck = useRef(new Map<string, symbol>());
  const focusedRow = useRef<string | null>(null);
  const [waited, setWaited] = useState(false);
  const waiting = useRef(0);

  /** Before a change that can take away the link or button with the keyboard. */
  const keepFocusOf = useCallback((id: string) => {
    const row = document.activeElement?.closest('[data-source]');
    if (
      row instanceof HTMLElement &&
      listRef.current?.contains(row) &&
      row.dataset.source === id
    ) {
      focusedRow.current = id;
    }
  }, []);

  const check = useCallback(async (source: AttentionSource) => {
    const thisCheck = Symbol(source.id);
    newestCheck.current.set(source.id, thisCheck);
    const startedAt = Date.now();
    keepFocusOf(source.id);
    dispatch({ type: 'checking', id: source.id, at: startedAt });
    let answer: AttentionAction;
    try {
      const item = await source.check();
      answer = { type: 'answered', id: source.id, item, at: startedAt };
    } catch (error) {
      answer = { type: 'failed', id: source.id, error, at: Date.now() };
    }
    if (newestCheck.current.get(source.id) !== thisCheck) return;
    keepFocusOf(source.id);
    dispatch(answer);
  }, [keepFocusOf]);

  useCheckOnReturn(
    useCallback(() => {
      window.clearTimeout(waiting.current);
      setWaited(false);
      waiting.current = window.setTimeout(
        () => setWaited(true),
        FIRST_ANSWERS_MS,
      );
      for (const source of sources) void check(source);
    }, [check, sources]),
  );

  useEffect(() => {
    const checks = newestCheck.current;
    return () => {
      window.clearTimeout(waiting.current);
      checks.clear();
    };
  }, []);

  // A check or an answer can replace the link or button that had the keyboard.
  useLayoutEffect(() => {
    const id = focusedRow.current;
    if (id === null) return;
    focusedRow.current = null;
    if (document.activeElement !== document.body) return;
    const row = Array.from(
      listRef.current?.querySelectorAll<HTMLElement>('[data-source]') ?? [],
    ).find((element) => element.dataset.source === id);
    const target = row?.querySelector<HTMLElement>('a, button');
    (target ?? headingRef.current)?.focus();
  }, [rows]);

  const started = waited || summary !== null;
  const visible = started
    ? sources.filter((source) => !isClear(rows[source.id]!))
    : [];
  const allClear =
    visible.length === 0 && summary?.alerts === 0 && summary.failures === 0;

  return (
    <section className="attention-panel" aria-labelledby="attention-title">
      <h2 id="attention-title" ref={headingRef} tabIndex={-1}>
        Needs your attention
        {/* A quiet line alone is no warning. */}
        {visible.some((source) => itemOf(rows[source.id]!)?.lines.length) && (
          <Icon name="alert" className="attention-mark" />
        )}
      </h2>
      {visible.length > 0 && (
        // Safari drops the list role when the bullets are hidden.
        <ul className="attention-cells" ref={listRef} role="list">
          {visible.map((source) => (
            <AttentionCell
              key={source.id}
              source={source}
              row={rows[source.id]!}
              onRetry={() => void check(source)}
            />
          ))}
        </ul>
      )}
      {visible.length === 0 && !allClear && (
        <p className="attention-note">Checking…</p>
      )}
      <div role="status">
        {allClear ? (
          <div className="attention-note">
            <p>
              <strong>Nothing needs your attention.</strong>
            </p>{' '}
            <p>{checkedWords(sources)}</p>
          </div>
        ) : (
          summary && (
            <p className="sr-only">{summaryWords(summary, sources.length)}</p>
          )
        )}
      </div>
    </section>
  );
}
