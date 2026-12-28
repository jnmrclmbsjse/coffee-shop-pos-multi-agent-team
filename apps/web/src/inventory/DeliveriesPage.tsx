import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  InventoryItem,
  StockMovementList,
  StockMovementListItem,
} from '@coffee-shop/shared';
import { Notice } from '../catalog/components';
import { Button } from '../ui/Button';
import { formatDate } from '../ui/format';
import { readTime } from '../dashboard/keep-answer';
import { useCheckOnReturn } from '../dashboard/use-check-on-return';
import { listInventoryItems, listStockMovements } from './api';
import { DeliveryForm } from './DeliveryForm';
import { DeliveryHistory } from './DeliveryHistory';
import { toChains } from './delivery-words';
import { byLabel, labelIn } from './item-search';
import {
  MovementCorrectionDialog,
  type CorrectionOutcome,
} from './MovementCorrectionDialog';
import { MovementEntryList, entryItemLabel } from './MovementEntryList';
import './deliveries.css';

const CORRECTION_MESSAGES: Record<CorrectionOutcome, [string, string]> = {
  saved: [
    'Correction saved.',
    'The new entry is used. The old entry stays below it, but it is not used.',
  ],
  alreadySaved: [
    'Your first correction was saved.',
    'Your later changes were not saved. Check the entry below.',
  ],
  alreadyCorrected: [
    'Your correction was not saved.',
    'Someone already corrected this entry. If the new entry is wrong, fix that one.',
  ],
  dayClosed: [
    'Your correction was not saved.',
    'The business day of this entry is closed, so the entry cannot be changed.',
  ],
  unconfirmed: [
    'We do not know if your correction was saved.',
    'Look for it in the lists below.',
  ],
};

export function DeliveriesPage() {
  const [items, setItems] = useState<InventoryItem[] | null>(null);
  const [current, setCurrent] = useState<StockMovementList | null>(null);
  const [failed, setFailed] = useState(false);
  const [historyVersion, setHistoryVersion] = useState(0);
  const [listIsOld, setListIsOld] = useState(false);
  const [dayClosed, setDayClosed] = useState(false);
  const [fixing, setFixing] = useState<StockMovementListItem | null>(null);
  const [fixed, setFixed] = useState<CorrectionOutcome | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkedAt, setCheckedAt] = useState<number | null>(null);
  const isLoaded = useRef(false);
  const formInUse = useRef(false);
  const isFixing = useRef(false);
  const dayRef = useRef<HTMLHeadingElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  /** An answer is used only when no later one was asked for. */
  const latestLoad = useRef(0);
  // Only after a save: the button that opened the window is then gone.
  const returnFocusRef = useRef<HTMLElement>(null);

  useEffect(() => {
    document.title = 'Deliveries and wastage · UCM Coffee Studio';
  }, []);

  const loadPage = useCallback(async (): Promise<StockMovementList | null> => {
    const load = ++latestLoad.current;
    setFailed(false);
    try {
      const [list, allItems] = await Promise.all([
        listStockMovements(),
        listInventoryItems({}),
      ]);
      if (load !== latestLoad.current) return list;
      isLoaded.current = true;
      setCurrent(list);
      setCheckedAt(Date.now());
      setItems([...allItems].sort(byLabel));
      return list;
    } catch {
      if (load === latestLoad.current) setFailed(true);
      return null;
    }
  }, []);

  /**
   * The open day and the history together. Null when the day did not load.
   * `isUnwanted` is asked again when the answer is there.
   */
  const reload = useCallback(async (
    isUnwanted: () => boolean = () => false,
  ): Promise<StockMovementList | null> => {
    setHistoryVersion((version) => version + 1);
    // A read of the day alone would throw away the items on their way.
    if (!isLoaded.current) return loadPage();
    const load = ++latestLoad.current;
    let list: StockMovementList | null = null;
    try {
      list = await listStockMovements();
    } catch {
      // `listIsOld` says so on the page.
    }
    if (load === latestLoad.current && !isUnwanted()) {
      setListIsOld(list === null);
      if (list) {
        setCurrent(list);
        setCheckedAt(Date.now());
      }
    }
    return list;
  }, [loadPage]);

  useEffect(() => {
    isFixing.current = fixing !== null;
  }, [fixing]);

  const check = useCallback(() => {
    const isInUse = () => formInUse.current || isFixing.current;
    if (!isLoaded.current) void loadPage();
    else if (!isInUse()) void reload(isInUse);
  }, [loadPage, reload]);
  useCheckOnReturn(check);

  async function checkAgain() {
    setChecking(true);
    const list = await reload();
    setChecking(false);
    // The button is about to go.
    if (list?.businessDay.isOpen) dayRef.current?.focus();
  }

  useEffect(() => {
    if (dayClosed) resultRef.current?.focus();
  }, [dayClosed]);

  function startFix(entry: StockMovementListItem) {
    returnFocusRef.current = null;
    setFixed(null);
    setFixing(entry);
  }

  async function finishFix(outcome: CorrectionOutcome) {
    await reload();
    setFixed(outcome);
    returnFocusRef.current = resultRef.current;
    setFixing(null);
  }

  const entries = toChains(current?.movements ?? []);

  return (
    <main className="catalog-page deliveries-page">
      <header className="catalog-page-head">
        <div>
          <h1>Deliveries and wastage</h1>
          <p>
            Record what arrived or was thrown away. The Buy list shows what to
            buy. It changes when an item is counted again, not after a
            delivery. Staff see the same entries on the POS.
          </p>
        </div>
      </header>

      <div ref={resultRef} tabIndex={-1} className="delivery-result">
        {fixed && (
          <Notice
            tone={fixed === 'saved' ? 'success' : 'danger'}
            title={CORRECTION_MESSAGES[fixed][0]}
          >
            <p>{CORRECTION_MESSAGES[fixed][1]}</p>
          </Notice>
        )}
        {dayClosed && (
          <Notice
            tone="danger"
            title="The business day closed before this was saved."
          >
            <p>Tell staff, or record it when the next day opens.</p>
          </Notice>
        )}
        {listIsOld && (
          <Notice
            tone="danger"
            title="The list could not be loaded again, so it may be out of date."
          >
            <Button busy={checking} onClick={() => void checkAgain()}>
              Try again
            </Button>
          </Notice>
        )}
      </div>

      <section className="delivery-section" aria-labelledby="delivery-open-day">
        <div className="delivery-day-head">
          <h2 id="delivery-open-day" ref={dayRef} tabIndex={-1}>
            {current?.businessDay.businessDate
              ? `Open day: ${formatDate(current.businessDay.businessDate)}`
              : 'Open day'}
          </h2>
          <a
            href="#delivery-history"
            onClick={(event) => {
              // A hash in the address would add a step to Back.
              event.preventDefault();
              const heading = document.getElementById('delivery-history');
              heading?.scrollIntoView?.();
              heading?.focus({ preventScroll: true });
            }}
          >
            Go to history
          </a>
        </div>
        {failed ? (
          <Notice tone="danger" title="The open day could not be loaded.">
            <Button
              onClick={() => {
                void loadPage();
                setHistoryVersion((version) => version + 1);
              }}
            >
              Try again
            </Button>
          </Notice>
        ) : current === null || items === null ? (
          <p className="delivery-quiet" role="status">
            Loading the open day…
          </p>
        ) : !current.businessDay.isOpen ? (
          <div className="delivery-no-day">
            <div role="status">
              <strong>No business day is open.</strong>
              <p>
                You can record a delivery after staff open the day. Earlier
                entries are in the history below.
              </p>
              {checkedAt !== null && <p>Checked at {readTime(checkedAt)}.</p>}
            </div>
            <Button busy={checking} onClick={() => void checkAgain()}>
              Check again
            </Button>
          </div>
        ) : (
          <div className="delivery-parts">
            <DeliveryForm
              items={items.filter(({ active }) => active)}
              itemLabel={(item) => labelIn(items, item)}
              businessDate={current.businessDay.businessDate}
              onSaved={(movement) => {
                setDayClosed(false);
                setFixed(null);
                setCurrent((list) =>
                  list === null ||
                  // A retry can return an entry of an earlier day.
                  list.businessDay.businessDate !== movement.businessDate ||
                  list.movements.some(({ id }) => id === movement.id)
                    ? list
                    : { ...list, movements: [movement, ...list.movements] },
                );
                void reload();
              }}
              inUse={formInUse}
              onReload={() => reload()}
              onDayClosed={async () => {
                setDayClosed(false);
                await reload();
                setDayClosed(true);
              }}
            />
            <div className="delivery-today">
              <h3>Entries of this day</h3>
              {entries.length === 0 ? (
                <p className="delivery-quiet">
                  Nothing is recorded for this day yet.
                </p>
              ) : (
                <MovementEntryList
                  label="Entries of the open day"
                  entries={entries}
                  items={items}
                  onFix={startFix}
                />
              )}
            </div>
          </div>
        )}
      </section>

      <DeliveryHistory
        items={items}
        listed={entries}
        version={historyVersion}
        onReload={() => void reload()}
        onFix={startFix}
      />

      {fixing && (
        <MovementCorrectionDialog
          movement={fixing}
          items={(items ?? []).filter(({ active }) => active)}
          movementLabel={entryItemLabel(fixing, items ?? [])}
          itemLabel={(item) => labelIn(items ?? [], item)}
          measuredItem={(itemId) => items?.find(({ id }) => id === itemId)}
          packsForEveryItem
          returnFocusRef={returnFocusRef}
          onCancel={() => setFixing(null)}
          onDone={(outcome) => void finishFix(outcome)}
        />
      )}
    </main>
  );
}
