import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import {
  CountMethod,
  formatStorageQuarters,
  MAX_STOCK_COUNT,
  sizeOfOne,
  STORAGE_QUARTERS_PER_UNIT,
  type CountSheetItem,
  type StockCountPhase,
  type SubmittedStockCount,
} from '@coffee-shop/shared';
import { Button, buttonClass } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { formatStockLevel } from '../reporting/format';
import { formatDayAndMonth } from '../ui/format';
import {
  isStoredByPack,
  lastStorageQuartersOf,
  openKey,
  type CountStep,
} from './count-draft';
import { amountWords, unitWord } from './delivery-words';
import { openOneId } from './OpenOneControl';
import { packAmount, packWord } from './stock-words';
import { StaffLevelValue } from './StockLevelValue';

type SavedLine = SubmittedStockCount['lines'][number];

export function itemSelectLabel(item: CountSheetItem): string {
  return item.size ? `${item.name} · ${item.size}` : item.name;
}

/** Typed units as quarters. Null when it is not in whole quarter steps. */
export function toStorageQuarters(value: string): number | null {
  const quarters = Number(value) * STORAGE_QUARTERS_PER_UNIT;
  return Number.isInteger(quarters) && quarters >= 0 ? quarters : null;
}

/** "100 in storage", "2¼ cases in storage", or "2¾ sealed". */
export function storageLabel(
  line: Pick<SavedLine, 'level' | 'storageQuarters' | 'storageByPack'>,
  item: CountSheetItem | undefined,
): string {
  const isLevel = item
    ? item.countMethod === CountMethod.LEVEL
    : line.level !== null;
  return isLevel
    ? `${formatStorageQuarters(line.storageQuarters!)} sealed`
    : `${storageAmount(line, item)} in storage`;
}

/** Names the unit as soon as packs are possible, so 24 is never unclear. */
function storageAmount(
  {
    storageQuarters,
    storageByPack,
  }: Pick<SavedLine, 'storageQuarters' | 'storageByPack'>,
  item: CountSheetItem | undefined,
): string {
  if (item === undefined || item.countMethod === CountMethod.LEVEL) {
    return formatStorageQuarters(storageQuarters!);
  }
  if (storageByPack) return packAmount(storageQuarters!, item.packName);
  return isStoredByPack(item)
    ? amountWords(storageQuarters! / STORAGE_QUARTERS_PER_UNIT, item.unit)
    : formatStorageQuarters(storageQuarters!);
}

/** What is saved at the counter, or an empty text. */
export function counterLabel(
  line: Pick<SavedLine, 'quantity' | 'level' | 'openLevel'>,
  item: CountSheetItem | undefined,
): string {
  if (line.level !== null) return formatStockLevel(line.level);
  if (line.quantity === null) return '';
  return line.openLevel
    ? `${amountWords(line.quantity, item?.unit)}, open one: ${formatStockLevel(line.openLevel)}`
    : String(line.quantity);
}

/** `counterLabel` for on the page, where a level can be drawn. */
export function SavedCounter({
  line,
  item,
}: {
  line: SavedLine;
  item: CountSheetItem;
}) {
  if (line.level !== null) return <StaffLevelValue level={line.level} />;
  if (line.quantity === null || !line.openLevel) return counterLabel(line, item);
  return (
    <>
      {amountWords(line.quantity, item.unit)}, open one:{' '}
      <StaffLevelValue level={line.openLevel} />
    </>
  );
}

const asksOpenOne = (item: CountSheetItem) =>
  item.countMethod === CountMethod.QUANTITY && item.openOneMeasured === true;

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
  const noAmount = items.filter(({ id }) => {
    const line = saved.get(id);
    return (
      isBlank(values[id]) && (line?.quantity ?? line?.level ?? null) === null
    );
  });
  const needsOpenLevel = (item: CountSheetItem) =>
    asksOpenOne(item) &&
    isBlank(values[openKey(item.id)]) &&
    (saved.get(item.id)?.openLevel ?? null) === null;
  /** Only how full the open one is. */
  const onlyOpenMissing = items.filter(
    (item) => !noAmount.includes(item) && needsOpenLevel(item),
  );
  const missing = {
    counter: items.filter(
      (item) => noAmount.includes(item) || needsOpenLevel(item),
    ),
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
    onlyOpenMissing,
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
  corrected: SubmittedStockCount | null,
): WrongAnswer | null {
  const savedQuantities = new Map(
    corrected?.lines.map((line) => [line.inventoryItemId, line.quantity]),
  );
  for (const step of steps) {
    for (const item of items) {
      const value = typed[step][item.id];
      const isLevel = item.countMethod === CountMethod.LEVEL;
      const wrong = (problem: string): WrongAnswer => ({
        step,
        itemId: item.id,
        message: `${step === 'counter' ? 'Counter' : 'Storage'}: ${itemSelectLabel(item)} ${problem}`,
      });
      if (
        step === 'counter' &&
        isBlank(value) &&
        !isBlank(typed.counter[openKey(item.id)]) &&
        (savedQuantities.get(item.id) ?? null) === null
      ) {
        return wrong('also needs the full ones. Enter 0 if there are none.');
      }
      if (isBlank(value) || (step === 'counter' && isLevel)) continue;
      const quarters = toStorageQuarters(value!);
      const inQuarters =
        isLevel || (step === 'storage' && isStoredByPack(item));
      if (
        quarters === null ||
        (!inQuarters && quarters % STORAGE_QUARTERS_PER_UNIT !== 0)
      ) {
        return wrong(
          `must be a whole number${inQuarters ? ', or end in .25, .5 or .75' : ''}.`,
        );
      }
      if (quarters > MAX_STOCK_COUNT * STORAGE_QUARTERS_PER_UNIT) {
        return wrong(
          `must be ${MAX_STOCK_COUNT.toLocaleString('en-PH')} or less.`,
        );
      }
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
    target?.querySelector('input')?.focus({ preventScroll: true });
    // Only a new jump moves the focus, not a change of step.
  }, [jump]);

  /** `targetId` is a box, or a group of choices, instead of the answer. */
  function goTo(nextStep: CountStep, itemId: string | null, targetId?: string) {
    setStep(nextStep);
    jumpRef.current = { itemId, targetId };
    setJump(jumpRef.current);
  }

  /** To the first question of an item that has no answer. */
  function goToMissing(
    missing: MissingAnswers,
    nextStep: CountStep,
    item: CountSheetItem,
  ) {
    const isOpenOne =
      nextStep === 'counter' && missing.onlyOpenMissing.includes(item);
    goTo(nextStep, item.id, isOpenOne ? openOneId(phase, item.id) : undefined);
  }

  /**
   * On to the open one of `itemId`, or to the next empty item, then from the
   * top again. Once all is counted, on to the gaps without a reason.
   */
  function goToNext(
    missing: MissingAnswers,
    itemId = jumpRef.current?.itemId ?? null,
    wasAtOpenOne = jumpRef.current?.targetId !== undefined,
    gapsWithoutReason: CountSheetItem[] = [],
    goToGap: (item: CountSheetItem) => void = () => {},
  ) {
    const other = step === 'counter' ? 'storage' : 'counter';
    const nextOf = (wanted: CountSheetItem[]) => {
      const position = items.findIndex(({ id }) => id === itemId);
      return (
        items.slice(position + 1).find((item) => wanted.includes(item)) ??
        wanted[0]!
      );
    };
    const openOne = missing.onlyOpenMissing.find(({ id }) => id === itemId);
    if (step === 'counter' && openOne && !wasAtOpenOne) {
      goToMissing(missing, step, openOne);
    } else if (missing[step].length > 0) {
      goToMissing(missing, step, nextOf(missing[step]));
    } else if (missing[other].length > 0) {
      goToMissing(missing, other, missing[other][0]!);
    } else if (gapsWithoutReason.length > 0) {
      goToGap(nextOf(gapsWithoutReason));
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
    goToNext(missing, itemId, event.target.type === 'radio');
  }

  return { step, setStep, goTo, goToMissing, goToNext, goOnWithReturn, listTopRef };
}

/**
 * A tapped label gives its radio the focus, and the browser then scrolls the
 * page to where Next would put the item. After a tap, the page must stay still.
 */
export function chooseWithoutScroll(event: MouseEvent) {
  const target = event.target as Element;
  const radio = target.closest('label')?.control;
  if (event.defaultPrevented || target === radio) return;
  if (!(radio instanceof HTMLInputElement) || radio.type !== 'radio') return;
  event.preventDefault();
  radio.focus({ preventScroll: true });
  radio.click();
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
    const bar = barRef.current!;
    const observer = new ResizeObserver(() => {
      form.style.setProperty(
        '--staff-count-steps-top',
        `${header.getBoundingClientRect().height}px`,
      );
      form.style.setProperty(
        '--staff-count-steps-height',
        `${bar.getBoundingClientRect().height}px`,
      );
    });
    observer.observe(header);
    observer.observe(bar);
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
  children,
}: {
  step: CountStep;
  missing: MissingAnswers;
  reasonsLeft: number;
  disabled: boolean;
  onStep: (step: CountStep) => void;
  onNext: () => void;
  /** The button that saves. Here it stays above the on-screen keyboard. */
  children: ReactNode;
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
      {children}
    </div>
  );
}

/** "1 case = 12 cartons, ¼ = 3". Null when it is not known or not whole. */
function packContents(item: CountSheetItem): string | null {
  const one = sizeOfOne(item);
  const count = one && item.packSize ? item.packSize / one : 0;
  if (!item.packName || count < 2 || !Number.isInteger(count)) return null;
  const quarter = count / STORAGE_QUARTERS_PER_UNIT;
  return `1 ${packWord(item.packName, 1)} = ${amountWords(count, item.unit)}${Number.isInteger(quarter) ? `, ¼ = ${quarter}` : ''}`;
}

export function StorageControl({
  phase,
  item,
  value,
  isFilled,
  savedLine,
  error,
  disabled,
  onChange,
}: {
  phase: StockCountPhase;
  item: CountSheetItem;
  value: string;
  /** By the button for all items, and not changed since. */
  isFilled: boolean;
  /** From the count that this one corrects. An empty field keeps it. */
  savedLine: SavedLine | undefined;
  error: string | null;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const inputId = `${phase}-${item.id}-storage`;
  const isLevel = item.countMethod === CountMethod.LEVEL;
  const name = itemSelectLabel(item);
  const byPack = isStoredByPack(item);
  const packName = byPack || isLevel ? item.packName : null;
  const pack = packWord(packName, 1).toLowerCase();
  const packs = packWord(packName, 2);
  const lastStorageQuarters = lastStorageQuartersOf(item);
  const lastAmount =
    lastStorageQuarters === null
      ? ''
      : storageAmount(
          { storageQuarters: lastStorageQuarters, storageByPack: byPack },
          item,
        );
  const quarters = isBlank(value) ? null : toStorageQuarters(value);
  const setQuarters = (next: number) =>
    onChange(String(next / STORAGE_QUARTERS_PER_UNIT));
  // Another day has another last count.
  const isFromLastCount = isFilled && quarters === lastStorageQuarters;
  const hasSaved = (savedLine?.storageQuarters ?? null) !== null;
  const filledId = `${inputId}-filled`;
  const filledMark = isFromLastCount && (
    <span className="staff-fill-indicator" id={filledId}>
      From last count
    </span>
  );
  const packHint = byPack ? packContents(item) : null;
  const packHintId = `${inputId}-pack`;
  const isTypedWrong = !isBlank(value) && quarters === null;
  const isNoStep = (change: 1 | -1) => change < 0 && !quarters;
  const quarterButton = (change: 1 | -1, label: string, action: string) => (
    <button
      type="button"
      className={buttonClass('secondary', { className: 'staff-count-quarter' })}
      aria-label={`${action} for ${name}`}
      disabled={disabled || isTypedWrong}
      // At zero, `disabled` would lose the keyboard focus. Button sets this for
      // `busy` only.
      aria-disabled={isNoStep(change) || undefined}
      onClick={() => {
        if (!isNoStep(change)) setQuarters((quarters ?? 0) + change);
      }}
    >
      {label}
    </button>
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
            {isLevel
              ? `Sealed ${packs.toLowerCase()}`
              : byPack
                ? `${packs.charAt(0).toUpperCase()}${packs.slice(1)} in storage`
                : 'Storage'}{' '}
            for {name}
          </label>
          <input
            className="staff-quantity-input"
            id={inputId}
            type="number"
            inputMode={isLevel || byPack ? 'decimal' : 'numeric'}
            enterKeyHint="next"
            min="0"
            step={isLevel || byPack ? '0.25' : '1'}
            value={value}
            disabled={disabled}
            aria-invalid={error !== null}
            aria-describedby={
              error !== null
                ? answerErrorId(phase, 'storage', item.id)
                : [packHint && packHintId, isFromLastCount && filledId]
                    .filter(Boolean)
                    .join(' ') || undefined
            }
            onChange={(event) =>
              onChange(
                Number(event.target.value) < 0 ? '0' : event.target.value,
              )
            }
          />
        </div>
        {byPack && (
          <>
            {quarterButton(-1, '−¼', `A quarter ${pack} less`)}
            {quarterButton(1, '+¼', `A quarter ${pack} more`)}
          </>
        )}
        <div className="staff-count-words">
          <span>
            {isLevel
              ? `sealed ${packs.toLowerCase()}`
              : byPack
                ? `${packs} in storage`
                : `${unitWord(item.unit)} in storage`}
          </span>
          {packHint && (
            <p className="staff-storage-last" id={packHintId}>
              {packHint}
            </p>
          )}
          {hasSaved ? (
            <p className="staff-storage-last">
              Saved: {storageAmount(savedLine!, item)}
            </p>
          ) : (
            lastStorageQuarters !== null && (
              // The amount is on the button beside it.
              <p className="staff-storage-last">
                {filledMark || 'Last count'}
                {item.lastStorageDate &&
                  `, ${formatDayAndMonth(item.lastStorageDate)}`}
              </p>
            )
          )}
        </div>
        {!hasSaved && lastStorageQuarters !== null && (
          <Button
            className="staff-count-use"
            aria-label={`Use ${lastAmount}, the last count, for ${name}`}
            aria-pressed={quarters === lastStorageQuarters}
            disabled={disabled}
            onClick={() => setQuarters(lastStorageQuarters)}
          >
            Use {lastAmount}
          </Button>
        )}
      </div>
    </CountAnswer>
  );
}

/** Counter, storage and total of one saved item. */
export function SavedPlaces({
  item,
  line,
}: {
  item: CountSheetItem;
  line: SavedLine | undefined;
}) {
  const isLevel = item.countMethod === CountMethod.LEVEL;
  const storageQuarters = line?.storageQuarters ?? null;
  const totalQuantity = line?.totalQuantity ?? null;
  // Items with packs or an open one say "cartons" in full. See amountWords.
  const inWords = isStoredByPack(item) || asksOpenOne(item);
  const withUnit = (value: string, amount: number | null) => {
    if (isLevel) return value;
    return inWords && amount !== null
      ? amountWords(amount, item.unit)
      : `${value} ${item.unit}`;
  };
  const counterOf = (saved: SavedLine): ReactNode => {
    if (counterLabel(saved, item) === '') return null;
    return saved.level || saved.openLevel ? (
      <SavedCounter line={saved} item={item} />
    ) : (
      withUnit(String(saved.quantity), saved.quantity)
    );
  };
  const place = (name: string, value: ReactNode, empty: string) => (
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
        line === undefined ? null : counterOf(line),
        'Not counted',
      )}
      {place(
        isLevel
          ? `Sealed ${packWord(item.packName, 2).toLowerCase()}`
          : 'Storage',
        storageQuarters === null
          ? null
          : line?.storageByPack && !isLevel
            ? packAmount(storageQuarters, item.packName)
            : withUnit(
                formatStorageQuarters(storageQuarters),
                storageQuarters / STORAGE_QUARTERS_PER_UNIT,
              ),
        'Not counted',
      )}
      {!isLevel &&
        place(
          'Total',
          totalQuantity === null
            ? null
            : withUnit(String(totalQuantity), totalQuantity),
          'No total',
        )}
    </dl>
  );
}

const NAMES_SHOWN = 5;

export function itemNames(
  items: CountSheetItem[],
  detail: (item: CountSheetItem) => string = () => '',
): string {
  const names = items
    .slice(0, NAMES_SHOWN)
    .map(
      (item) =>
        `${item.size ? `${item.name} ${item.size}` : item.name}${detail(item)}`,
    );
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
