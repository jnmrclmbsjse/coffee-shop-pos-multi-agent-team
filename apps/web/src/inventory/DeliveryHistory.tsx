import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  MovementType,
  type InventoryItem,
  type StockMovementHistory,
  type StockMovementHistoryEntry,
  type StockMovementHistoryQuery,
  type StockMovementListItem,
} from '@coffee-shop/shared';
import { Notice } from '../catalog/components';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Field } from '../ui/Field';
import { shopDate } from '../reporting/format';
import { formatDate } from '../ui/format';
import { getStockMovementHistory } from './api';
import { itemLabel, monthRange } from './delivery-words';
import { MOVEMENT_LABELS } from './MovementCorrectionDialog';
import { MovementEntryList } from './MovementEntryList';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** A value in the address that this page does not know is ignored. */
export function parseHistoryQuery(
  params: URLSearchParams,
  items: InventoryItem[] | null,
): StockMovementHistoryQuery {
  const day = (key: string) => {
    const value = params.get(key);
    return value !== null && formatDate(value) !== value ? value : undefined;
  };
  const item = params.get('item') ?? '';
  const type = params.get('type') as MovementType;
  const page = Number(params.get('page'));
  const query = {
    from: day('from'),
    to: day('to'),
    inventoryItemId:
      UUID.test(item) && (items === null || items.some(({ id }) => id === item))
        ? item
        : undefined,
    type: Object.values(MovementType).includes(type) ? type : undefined,
    page: Number.isInteger(page) && page > 1 ? page : undefined,
  };
  return Object.fromEntries(
    Object.entries(query).filter(([, value]) => value !== undefined),
  );
}

function byDay(entries: StockMovementHistoryEntry[]) {
  const days = new Map<string, StockMovementHistoryEntry[]>();
  for (const entry of entries) {
    days.set(entry.businessDate, [
      ...(days.get(entry.businessDate) ?? []),
      entry,
    ]);
  }
  return [...days];
}

export function DeliveryHistory({
  items,
  listed,
  version,
  onReload,
  onFix,
}: {
  /** Null until they are loaded. */
  items: InventoryItem[] | null;
  /** The entries in the list above the history. */
  listed: StockMovementListItem[];
  /** Changes when something was saved, so the list loads again. */
  version: number;
  onReload: () => void;
  onFix: (entry: StockMovementListItem) => void;
}) {
  const [searchParams, setSearchParams] = useSearchParams();
  // Two quick changes can both run before the page draws again.
  const latestParams = useRef(searchParams);
  useEffect(() => {
    latestParams.current = searchParams;
  }, [searchParams]);
  const query = parseHistoryQuery(searchParams, items);
  const queryKey = JSON.stringify(query);
  const isFiltered = Boolean(
    query.from || query.to || query.inventoryItemId || query.type,
  );
  const daysAreReversed = Boolean(
    query.from && query.to && query.from > query.to,
  );
  const [loaded, setLoaded] = useState<{
    history: StockMovementHistory;
    queryKey: string;
  } | null>(null);
  const history = loaded?.history ?? null;
  const updating = loaded !== null && loaded.queryKey !== queryKey;
  const [failed, setFailed] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (daysAreReversed) return;
    let active = true;
    setFailed(false);
    getStockMovementHistory(query)
      .then((result) => {
        if (active) setLoaded({ history: result, queryKey });
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
    // `queryKey` stands for `query`, which is a new object on every render.
  }, [queryKey, daysAreReversed, version]);

  function change(changes: Record<string, string>) {
    const next = new URLSearchParams(latestParams.current);
    next.delete('page');
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    latestParams.current = next;
    setSearchParams(next, { replace: true });
  }

  function showPage(page: number) {
    change({ page: page > 1 ? String(page) : '' });
    headingRef.current?.focus();
  }

  return (
    <section className="delivery-section" aria-labelledby="delivery-history">
      <h2 id="delivery-history" ref={headingRef} tabIndex={-1}>
        History
      </h2>
      <p className="delivery-quiet">
        Only entries of the open day can be fixed.
      </p>
      <div className="delivery-filters">
        <Field label="From">
          {(control) => (
            <input
              {...control}
              type="date"
              value={query.from ?? ''}
              onChange={(event) => change({ from: event.target.value })}
            />
          )}
        </Field>
        <Field
          label="To"
          error={daysAreReversed && 'Choose a day on or after the From day.'}
        >
          {(control) => (
            <input
              {...control}
              type="date"
              value={query.to ?? ''}
              onChange={(event) => change({ to: event.target.value })}
            />
          )}
        </Field>
        <Field label="Item">
          {(control) => (
            <select
              {...control}
              disabled={items === null}
              value={items === null ? '' : (query.inventoryItemId ?? '')}
              onChange={(event) => change({ item: event.target.value })}
            >
              <option value="">All items</option>
              {items?.map((item) => (
                <option key={item.id} value={item.id}>
                  {itemLabel(item)}
                  {item.active ? '' : ' (not in use)'}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Type">
          {(control) => (
            <select
              {...control}
              value={query.type ?? ''}
              onChange={(event) => change({ type: event.target.value })}
            >
              <option value="">All types</option>
              {Object.entries(MOVEMENT_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          )}
        </Field>
        <div className="delivery-filter-buttons">
          <Button onClick={() => change(monthRange(shopDate(), 0))}>
            This month
          </Button>
          <Button onClick={() => change(monthRange(shopDate(), 1))}>
            Last month
          </Button>
          {isFiltered && (
            <Button
              onClick={() => {
                change({ from: '', to: '', item: '', type: '' });
                headingRef.current?.focus();
              }}
            >
              Clear filters
            </Button>
          )}
        </div>
      </div>

      {!daysAreReversed && failed && (
        <Notice tone="danger" title="The history could not be loaded.">
          <Button onClick={onReload}>
            Try again
          </Button>
        </Notice>
      )}
      {!daysAreReversed && !failed && history === null && (
        <p className="delivery-quiet" role="status">
          Loading the history…
        </p>
      )}
      {!daysAreReversed && !failed && history !== null && (
        <div className="delivery-results" aria-busy={updating}>
          <p className="delivery-quiet" role="status">
            {updating
              ? 'Updating…'
              : history.totalEntries === 0
                ? isFiltered
                  ? 'Nothing matches these filters.'
                  : 'No deliveries or wastage yet.'
                : `${history.totalEntries} ${history.totalEntries === 1 ? 'entry' : 'entries'}`}
          </p>
          {byDay(history.entries).map(([businessDate, entries]) => (
            <section key={businessDate} className="delivery-day">
              <h3>
                {formatDate(businessDate)}
                {entries[0]?.canCorrect && <Badge tone="success">Open day</Badge>}
              </h3>
              {!isFiltered &&
              entries.every(({ id }) =>
                listed.some((entry) => entry.id === id),
              ) ? (
                <p className="delivery-quiet">
                  The entries of this day are in the list above.
                </p>
              ) : (
                <MovementEntryList
                  label={`Entries of ${formatDate(businessDate)}`}
                  entries={entries}
                  items={items ?? []}
                  onFix={onFix}
                />
              )}
            </section>
          ))}
          {history.totalPages > 1 && (
            <nav className="delivery-pages" aria-label="History pages">
              <Button
                disabled={history.page <= 1}
                onClick={() => showPage(history.page - 1)}
              >
                Newer
              </Button>
              <span>
                Page {history.page} of {history.totalPages}
              </span>
              <Button
                disabled={history.page >= history.totalPages}
                onClick={() => showPage(history.page + 1)}
              >
                Older
              </Button>
            </nav>
          )}
        </div>
      )}
    </section>
  );
}
