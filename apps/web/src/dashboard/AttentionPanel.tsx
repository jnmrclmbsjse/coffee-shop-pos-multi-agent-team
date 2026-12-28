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
import { notUpdatedWords } from './keep-answer';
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
  const { lines, to, action } = item;
  const folded = lines.length - MAX_OPEN_LINES;
  const toggle = open ? 'Show less' : `Show ${folded} more`;
  return (
    <>
      <div className="attention-words">
        {/* Two cups can have the same words, so the words are no key. */}
        {(open ? lines : lines.slice(0, MAX_OPEN_LINES)).map((line, index) => (
          <p key={index}>{line}</p>
        ))}
        {oldSince !== null && (
          <p className="attention-old">{notUpdatedWords(oldSince)}</p>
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

  const check = useCallback(async (source: AttentionSource) => {
    const thisCheck = Symbol(source.id);
    newestCheck.current.set(source.id, thisCheck);
    dispatch({ type: 'checking', id: source.id });
    let answer: AttentionAction;
    try {
      const item = await source.check();
      answer = { type: 'answered', id: source.id, item, at: Date.now() };
    } catch (error) {
      answer = { type: 'failed', id: source.id, error, at: Date.now() };
    }
    if (newestCheck.current.get(source.id) !== thisCheck) return;
    const row = document.activeElement?.closest('[data-source]');
    if (
      row instanceof HTMLElement &&
      listRef.current?.contains(row) &&
      row.dataset.source === source.id
    ) {
      focusedRow.current = source.id;
    }
    dispatch(answer);
  }, []);

  useCheckOnReturn(
    useCallback(() => {
      for (const source of sources) void check(source);
    }, [check, sources]),
  );

  useEffect(() => {
    const checks = newestCheck.current;
    const timer = window.setTimeout(() => setWaited(true), FIRST_ANSWERS_MS);
    return () => {
      window.clearTimeout(timer);
      checks.clear();
    };
  }, []);

  // An answer can replace the link or button that had the keyboard.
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
        {visible.some((source) => itemOf(rows[source.id]!)) && (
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
