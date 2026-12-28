import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
} from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../ui/Button';
import {
  ATTENTION_SOURCES,
  type AttentionSource,
  checkedWords,
} from './attention-sources';
import {
  attentionReducer,
  isClear,
  itemOf,
  type RowState,
  startState,
  summaryWords,
} from './attention-state';
import './attention-panel.css';

const RECHECK_AFTER_MS = 60_000;

function AttentionRow({
  source,
  row,
  onRetry,
}: {
  source: AttentionSource;
  row: RowState;
  onRetry: () => void;
}) {
  const item = itemOf(row);
  if (item) {
    return (
      <li data-source={source.id}>
        <Link className="attention-row" to={item.to}>
          <strong>{source.label}</strong>{' '}
          <span className="attention-words">
            {item.lines.map((line) => (
              <span key={line}>{line} </span>
            ))}
          </span>{' '}
          <span className="attention-action">{item.action}</span>
        </Link>
      </li>
    );
  }
  return (
    <li className="attention-row" data-source={source.id}>
      <strong>{source.label}</strong>{' '}
      {row.answer === 'failed' ? (
        <>
          <span className="attention-words">
            Could not check {source.subject}.
          </span>{' '}
          <Button
            aria-label={`Try again: ${source.label}`}
            busy={row.pending}
            onClick={onRetry}
          >
            Try again
          </Button>
        </>
      ) : (
        <span className="attention-checking">Checking…</span>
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

  const check = useCallback(async (source: AttentionSource) => {
    const thisCheck = Symbol(source.id);
    newestCheck.current.set(source.id, thisCheck);
    dispatch({ type: 'checking', id: source.id });
    let answer: RowState['answer'];
    try {
      answer = { item: await source.check() };
    } catch {
      answer = 'failed';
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
    dispatch({ type: 'answered', id: source.id, answer });
  }, []);

  useEffect(() => {
    const checks = newestCheck.current;
    let checkedAt = 0;
    const checkAll = () => {
      checkedAt = Date.now();
      for (const source of sources) void check(source);
    };
    const handleVisibilityChange = () => {
      if (
        document.visibilityState === 'visible' &&
        Date.now() - checkedAt >= RECHECK_AFTER_MS
      ) {
        checkAll();
      }
    };
    checkAll();
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      checks.clear();
    };
  }, [check, sources]);

  // An answer can replace the link or button that had the keyboard.
  useLayoutEffect(() => {
    const id = focusedRow.current;
    if (id === null) return;
    focusedRow.current = null;
    const row = Array.from(
      listRef.current?.querySelectorAll<HTMLElement>('[data-source]') ?? [],
    ).find((element) => element.dataset.source === id);
    const target = row?.querySelector<HTMLElement>('a, button');
    (target ?? headingRef.current)?.focus();
  }, [rows]);

  const visible = sources.filter((source) => !isClear(rows[source.id]!));
  const allClear =
    visible.length === 0 && summary?.alerts === 0 && summary.failures === 0;

  return (
    <section className="attention-panel" aria-labelledby="attention-title">
      <h2 id="attention-title" ref={headingRef} tabIndex={-1}>
        Needs your attention
      </h2>
      {visible.length > 0 && (
        // Safari drops the list role when the bullets are hidden.
        <ul ref={listRef} role="list">
          {visible.map((source) => (
            <AttentionRow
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
