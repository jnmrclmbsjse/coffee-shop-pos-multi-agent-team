import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import {
  CountMethod,
  formatStorageQuarters,
  STORAGE_QUARTERS_PER_UNIT,
  type CountSheetItem,
  type StockCountPhase,
  type SubmittedStockCount,
} from '@coffee-shop/shared';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { formatDate } from '../ui/format';
import type { CountStep } from './count-draft';
import { cupGapId } from './gap-words';

type SavedLine = SubmittedStockCount['lines'][number];

export function itemSelectLabel(item: CountSheetItem): string {
  return item.size ? `${item.name} · ${item.size}` : item.name;
}

/** Typed units as quarters. Null when it is not in whole quarter steps. */
export function toStorageQuarters(value: string): number | null {
  const quarters = Number(value) * STORAGE_QUARTERS_PER_UNIT;
  return Number.isInteger(quarters) && quarters >= 0 ? quarters : null;
}

/** "100 in storage", or "2¾ unopened" for a "how full" item. */
export function storageLabel(
  line: Pick<SavedLine, 'level' | 'storageQuarters'>,
  isLevel = line.level !== null,
): string {
  return `${formatStorageQuarters(line.storageQuarters!)} ${isLevel ? 'unopened' : 'in storage'}`;
}

const isBlank = (value: string | undefined) =>
  value === undefined || value === '';

/** What is still empty, counting the saved answers a correction keeps. */
export function findMissing({
  items,
  values,
  storage,
  corrected,
}: {
  items: CountSheetItem[];
  values: Record<string, string>;
  storage: Record<string, string>;
  corrected: SubmittedStockCount | null;
}) {
  const saved = new Map(
    corrected?.lines.map((line) => [line.inventoryItemId, line]),
  );
  const missing = {
    counter: items.filter(({ id }) => {
      const line = saved.get(id);
      return isBlank(values[id]) && (line?.quantity ?? line?.level ?? null) === null;
    }),
    storage: items.filter(
      ({ id }) =>
        isBlank(storage[id]) &&
        (saved.get(id)?.storageQuarters ?? null) === null,
    ),
  };
  const noStorage = new Set(missing.storage);
  const noCounter = new Set(missing.counter);
  return {
    ...missing,
    notCounted: missing.counter.filter((item) => noStorage.has(item)),
    onlyCounterMissing: missing.counter.filter((item) => !noStorage.has(item)),
    onlyStorageMissing: missing.storage.filter((item) => !noCounter.has(item)),
  };
}

export type MissingAnswers = ReturnType<typeof findMissing>;

export interface WrongAnswer {
  step: CountStep;
  itemId: string;
  message: string;
}

/** The first typed amount that cannot be saved, in the given order of steps. */
export function findWrongAnswer(
  steps: CountStep[],
  items: CountSheetItem[],
  typed: Record<CountStep, Record<string, string>>,
): WrongAnswer | null {
  for (const step of steps) {
    for (const item of items) {
      const value = typed[step][item.id];
      const isLevel = item.countMethod === CountMethod.LEVEL;
      if (isBlank(value) || (step === 'counter' && isLevel)) continue;
      const quarters = toStorageQuarters(value!);
      if (
        quarters !== null &&
        (isLevel || quarters % STORAGE_QUARTERS_PER_UNIT === 0)
      ) {
        continue;
      }
      return {
        step,
        itemId: item.id,
        message: `${step === 'counter' ? 'Counter' : 'Storage'}: ${itemSelectLabel(item)} must be ${isLevel ? 'in quarter steps, such as 2.25 or 2.5' : 'a whole number'}.`,
      };
    }
  }
  return null;
}

function answerId(phase: StockCountPhase, step: CountStep, itemId: string) {
  return `${phase}-${step}-answer-${itemId}`;
}

export function answerErrorId(
  phase: StockCountPhase,
  step: CountStep,
  itemId: string,
) {
  return `${answerId(phase, step, itemId)}-error`;
}

/** Marks the part of a row that "Next" jumps to. */
export function CountAnswer({
  phase,
  step,
  itemId,
  error,
  children,
}: {
  phase: StockCountPhase;
  step: CountStep;
  itemId: string;
  error: string | null;
  children: ReactNode;
}) {
  return (
    <div className="staff-count-control" id={answerId(phase, step, itemId)}>
      {children}
      {error !== null && (
        <p
          className="staff-inventory-field-error"
          id={answerErrorId(phase, step, itemId)}
          role="alert"
        >
          {error}
        </p>
      )}
    </div>
  );
}

/** The step on screen, and jumping to an item that is still empty. */
export function useCountSteps(phase: StockCountPhase, items: CountSheetItem[]) {
  const [step, setStep] = useState<CountStep>('counter');
  const [jump, setJump] = useState<{
    itemId: string | null;
    targetId?: string;
  } | null>(null);
  const jumpRef = useRef(jump);
  const listTopRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (jump === null) return;
    if (jump.itemId === null) {
      listTopRef.current?.scrollIntoView?.();
      return;
    }
    if (jump.targetId === undefined) {
      document
        .getElementById(answerId(phase, step, jump.itemId))
        ?.querySelector('input')
        ?.focus();
      return;
    }
    const target = document.getElementById(jump.targetId);
    if (target instanceof HTMLInputElement) {
      target.focus();
      return;
    }
    // The name of the item is at the top of its row.
    target?.closest('.staff-count-row')?.scrollIntoView?.();
    target?.focus({ preventScroll: true });
    // Only a new jump moves the focus, not a change of step.
  }, [jump]);

  /** `targetId` is what gets the focus instead of the answer in this step. */
  function goTo(nextStep: CountStep, itemId: string | null, targetId?: string) {
    setStep(nextStep);
    jumpRef.current = { itemId, targetId };
    setJump(jumpRef.current);
  }

  /**
   * On to the next empty item after `itemId`, then from the top again. Once all
   * is counted, on to the gaps without a reason.
   */
  function goToNext(
    missing: MissingAnswers,
    itemId = jumpRef.current?.itemId ?? null,
    gapsWithoutReason: CountSheetItem[] = [],
  ) {
    const other = step === 'counter' ? 'storage' : 'counter';
    const nextOf = (wanted: CountSheetItem[]) => {
      const position = items.findIndex(({ id }) => id === itemId);
      return (
        items.slice(position + 1).find((item) => wanted.includes(item)) ??
        wanted[0]!
      ).id;
    };
    if (missing[step].length > 0) {
      goTo(step, nextOf(missing[step]));
    } else if (missing[other].length > 0) {
      goTo(other, missing[other][0]!.id);
    } else if (gapsWithoutReason.length > 0) {
      const id = nextOf(gapsWithoutReason);
      goTo(step, id, cupGapId(phase, id));
    }
  }

  /** Return would submit the form. In a count it goes on to the next item. */
  function goOnWithReturn(
    event: KeyboardEvent<HTMLElement>,
    missing: MissingAnswers,
    itemId: string,
  ) {
    if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement)) {
      return;
    }
    event.preventDefault();
    goToNext(missing, itemId);
  }

  return { step, setStep, goTo, goToNext, goOnWithReturn, listTopRef };
}

/**
 * Keeps the steps just below the POS header. Its height changes when staff
 * hide the menu, so it is measured.
 */
function useStickyBelowHeader() {
  const barRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const header = document.querySelector('.staff-workspace-header');
    const form = barRef.current?.closest('form');
    if (!header || !form || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      form.style.setProperty(
        '--staff-count-steps-top',
        `${header.getBoundingClientRect().height}px`,
      );
    });
    observer.observe(header);
    return () => observer.disconnect();
  }, []);
  return barRef;
}

export function CountStepBar({
  step,
  missing,
  reasonsLeft,
  disabled,
  onStep,
  onNext,
}: {
  step: CountStep;
  missing: MissingAnswers;
  reasonsLeft: number;
  disabled: boolean;
  onStep: (step: CountStep) => void;
  onNext: () => void;
}) {
  const barRef = useStickyBelowHeader();
  const other = step === 'counter' ? 'storage' : 'counter';
  let left = 'All counted';
  if (missing[step].length > 0) {
    left = `${missing[step].length} left`;
  } else if (missing[other].length > 0) {
    left = `${step === 'counter' ? 'Counter' : 'Storage'} done. ${missing[other].length} left ${other === 'counter' ? 'at the counter' : 'in storage'}`;
  } else if (reasonsLeft > 0) {
    left = `All counted. ${reasonsLeft} ${reasonsLeft === 1 ? 'reason' : 'reasons'} left`;
  }
  const stepButton = (value: CountStep, label: string) => (
    <Button
      kind={step === value ? 'primary' : 'secondary'}
      aria-current={step === value ? 'step' : undefined}
      disabled={disabled}
      onClick={() => onStep(value)}
    >
      {label}
    </Button>
  );
  return (
    <div
      className="staff-count-steps"
      role="group"
      aria-label="Count steps"
      ref={barRef}
    >
      <div className="staff-count-step-buttons">
        {stepButton('counter', '1. Counter')}
        {stepButton('storage', '2. Storage')}
      </div>
      <p aria-live="polite">{left}</p>
      <Button disabled={disabled || left === 'All counted'} onClick={onNext}>
        Next
      </Button>
    </div>
  );
}

export function StorageControl({
  phase,
  item,
  value,
  savedQuarters,
  error,
  disabled,
  onChange,
}: {
  phase: StockCountPhase;
  item: CountSheetItem;
  value: string;
  /** From the count that this one corrects. An empty field keeps it. */
  savedQuarters: number | null;
  error: string | null;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const inputId = `${phase}-${item.id}-storage`;
  const isLevel = item.countMethod === CountMethod.LEVEL;
  const name = itemSelectLabel(item);
  // An older server does not send it.
  const lastStorageQuarters = item.lastStorageQuarters ?? null;
  const quarters = isBlank(value) ? null : toStorageQuarters(value);
  const setQuarters = (next: number) =>
    onChange(String(next / STORAGE_QUARTERS_PER_UNIT));
  const isTypedWrong = !isBlank(value) && quarters === null;
  const quarterButton = (change: 1 | -1, label: string, action: string) => (
    <Button
      aria-label={`${action} for ${name}`}
      disabled={disabled || isTypedWrong || (change < 0 && !quarters)}
      onClick={() => setQuarters(Math.max(0, (quarters ?? 0) + change))}
    >
      {label}
    </Button>
  );
  return (
    <CountAnswer
      phase={phase}
      step="storage"
      itemId={item.id}
      error={error}
    >
      <div className="staff-count-amount">
        <div className="staff-inventory-field">
          <label htmlFor={inputId}>
            {isLevel ? 'Unopened packs' : 'Storage'} for {name}
          </label>
          <input
            className="staff-quantity-input"
            id={inputId}
            type="number"
            inputMode={isLevel ? 'decimal' : 'numeric'}
            min="0"
            step={isLevel ? '0.25' : '1'}
            value={value}
            disabled={disabled}
            aria-invalid={error !== null}
            aria-describedby={
              error === null
                ? undefined
                : answerErrorId(phase, 'storage', item.id)
            }
            onChange={(event) =>
              onChange(
                Number(event.target.value) < 0 ? '0' : event.target.value,
              )
            }
          />
        </div>
        {isLevel && (
          <>
            {quarterButton(-1, '−¼', 'A quarter pack less')}
            {quarterButton(1, '+¼', 'A quarter pack more')}
          </>
        )}
        <span>{isLevel ? 'unopened packs' : 'in storage'}</span>
      </div>
      {savedQuarters !== null ? (
        <p className="staff-storage-last">
          Saved: {formatStorageQuarters(savedQuarters)}
        </p>
      ) : (
        lastStorageQuarters !== null && (
          <p className="staff-storage-last">
            Last count
            {item.lastStorageDate &&
              `, ${formatDate(item.lastStorageDate).replace(/ \d+$/, '')}`}
            : {formatStorageQuarters(lastStorageQuarters)}
            <Button
              aria-label={`Still ${formatStorageQuarters(lastStorageQuarters)} for ${name}`}
              aria-pressed={quarters === lastStorageQuarters}
              disabled={disabled}
              onClick={() => setQuarters(lastStorageQuarters)}
            >
              Still {formatStorageQuarters(lastStorageQuarters)}
            </Button>
          </p>
        )
      )}
    </CountAnswer>
  );
}

/** Counter, storage and total of one saved item. */
export function SavedPlaces({
  item,
  line,
  counterLabel,
}: {
  item: CountSheetItem;
  line: SavedLine | undefined;
  counterLabel: string | null;
}) {
  const isLevel = item.countMethod === CountMethod.LEVEL;
  const storageQuarters = line?.storageQuarters ?? null;
  const totalQuantity = line?.totalQuantity ?? null;
  const withUnit = (value: string) =>
    isLevel ? value : `${value} ${item.unit}`;
  const place = (name: string, value: string | null, empty: string) => (
    <div>
      <dt>{name}</dt>
      <dd className={value === null ? 'not-counted' : undefined}>
        {value ?? empty}
      </dd>
    </div>
  );
  return (
    <dl className="staff-readonly-count">
      {place(
        'Counter',
        counterLabel === null ? null : withUnit(counterLabel),
        'Not counted',
      )}
      {place(
        isLevel ? 'Unopened packs' : 'Storage',
        storageQuarters === null
          ? null
          : withUnit(formatStorageQuarters(storageQuarters)),
        'Not counted',
      )}
      {!isLevel &&
        place(
          'Total',
          totalQuantity === null ? null : withUnit(String(totalQuantity)),
          'No total',
        )}
    </dl>
  );
}

const NAMES_SHOWN = 5;

export function itemNames(items: CountSheetItem[]): string {
  const names = items
    .slice(0, NAMES_SHOWN)
    .map((item) => (item.size ? `${item.name} ${item.size}` : item.name));
  const more = items.length - names.length;
  return `${names.join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
}

export function MissingAnswersDialog({
  missing: { notCounted, onlyStorageMissing, onlyCounterMissing },
  gapsWithoutReason,
  otherWithoutWords,
  countedAt,
  onGoBack,
  onClose,
  onSubmit,
}: {
  missing: MissingAnswers;
  /** Includes those of `otherWithoutWords`. */
  gapsWithoutReason: CountSheetItem[];
  otherWithoutWords: CountSheetItem[];
  /** The time of the count that this one corrects. */
  countedAt: string | null;
  onGoBack: () => void;
  onClose: () => void;
  onSubmit: () => void;
}) {
  const halfCounted = onlyStorageMissing.length + onlyCounterMissing.length;
  const isIncomplete = notCounted.length + halfCounted > 0;
  const gaps = gapsWithoutReason.length;
  const withoutAnything = gapsWithoutReason.filter(
    (item) => !otherWithoutWords.includes(item),
  );
  let goBack = 'Go back and count';
  if (!isIncomplete) {
    goBack =
      withoutAnything.length > 0
        ? 'Go back and choose a reason'
        : 'Go back and write a few words';
  }
  const title = [
    notCounted.length > 0 && `${notCounted.length} not counted`,
    halfCounted > 0 && `${halfCounted} half counted`,
    gaps > 0 && `${gaps} ${gaps === 1 ? 'difference' : 'differences'} without a reason`,
  ]
    .filter(Boolean)
    .join(', ');
  const group = (label: string, items: CountSheetItem[]) =>
    items.length > 0 && (
      <p>
        <strong>
          {label} ({items.length}):
        </strong>{' '}
        {itemNames(items)}
      </p>
    );
  return (
    <Dialog
      title={title}
      description={
        gaps > 0
          ? 'You can still submit. You can add a reason later.'
          : 'You can still submit. The owner sees these as not counted.'
      }
      onClose={onClose}
      actions={
        <>
          <Button onClick={onSubmit}>Submit anyway</Button>
          <Button kind="primary" onClick={onGoBack}>
            {goBack}
          </Button>
        </>
      }
    >
      {group('Not counted', notCounted)}
      {group('Storage not counted', onlyStorageMissing)}
      {group('Counter not counted', onlyCounterMissing)}
      {group('No reason yet', withoutAnything)}
      {group('Other needs a few words', otherWithoutWords)}
      {isIncomplete && (
        <p>
          If you add a count later, enter what was there at{' '}
          {countedAt ?? 'the time of this count'}.
        </p>
      )}
    </Dialog>
  );
}
