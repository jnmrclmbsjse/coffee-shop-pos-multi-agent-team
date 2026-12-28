import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react';
import {
  stockGap,
  StockGapReason,
  type CountSheetItem,
  type StockCountPhase,
  type SubmittedStockCountLine,
} from '@coffee-shop/shared';
import { Button } from '../ui/Button';
import { Field } from '../ui/Field';
import { itemSelectLabel } from './count-steps';
import {
  countWords,
  cupGapId,
  cupGapReasonsId,
  cupGapWordsId,
  GAP_REASON_LABELS,
  gapWords,
  NUMBER_NOT_LOADED,
  reasonWords,
} from './gap-words';
import {
  EXPECTED_FAILED,
  NO_EXPECTED_YET,
  type CupCheck,
  type GapAnswer,
} from './use-cup-checks';
import './cup-gap.css';

const SHORT_REASONS_SHOWN = 3;
/** The same as `gapReasonNotes` in the API's SubmitStockCountLineDto. */
const WORDS_MAX_LENGTH = 500;

function Gap({ gapQty, unit }: { gapQty: number; unit: string }) {
  return (
    <strong className={gapQty === 0 ? undefined : 'cup-gap-amount'}>
      {gapWords(gapQty, unit)}
    </strong>
  );
}

/**
 * What to count in this step, above the list. A note about missing expected
 * numbers uses room that is there from the start, so the list does not move.
 */
export function CountListTop({
  topRef,
  note,
  disabled,
  onAskAgain,
  children,
}: {
  topRef: Ref<HTMLDivElement>;
  note: string | null;
  disabled: boolean;
  onAskAgain: () => void;
  children: ReactNode;
}) {
  const hasFailed = note === EXPECTED_FAILED;
  return (
    <div className="cup-list-top" ref={topRef}>
      <div>
        {!hasFailed && <p className="staff-count-hint">{children}</p>}
        {note !== null && <p className="cup-list-note">{note}</p>}
      </div>
      {hasFailed && (
        <Button disabled={disabled} onClick={onAskAgain}>
          Try again
        </Button>
      )}
    </div>
  );
}

/**
 * Counted, expected and the gap of a cup or lid. The line is there from the
 * start and keeps its height, so no other row moves when the number arrives.
 */
export function CupGap({
  phase,
  item,
  check,
  listNote,
  disabled,
  onAnswer,
  onShowReasons,
  onChosen,
}: {
  phase: StockCountPhase;
  item: CountSheetItem;
  /** Null until both places are answered. */
  check: CupCheck | null;
  listNote: string | null;
  disabled: boolean;
  onAnswer: (answer: GapAnswer) => void;
  onShowReasons: (shows: boolean) => void;
  /** The list closes after a reason that is complete. */
  onChosen: () => void;
}) {
  const id = cupGapId(phase, item.id);
  const hasGap = check !== null && check.reasons.length > 0;
  const reason = check?.answer.reason ?? null;
  let action = 'Choose a reason';
  if (check?.showsReasons) action = reason === null ? 'Close' : 'Done';
  else if (reason !== null) action = 'Change reason';
  return (
    <div className="cup-gap">
      <div className="cup-gap-line">
        <div>
          <GapStatus check={check} listNote={listNote} unit={item.unit} />
          {hasGap && reason !== null && (
            <p className="cup-gap-quiet cup-gap-chosen">
              Reason: {GAP_REASON_LABELS[reason]}
            </p>
          )}
        </div>
        {hasGap && (
          <Button
            id={id}
            aria-label={`${action} for ${itemSelectLabel(item)}`}
            disabled={disabled}
            onClick={() => onShowReasons(!check.showsReasons)}
          >
            {action}
          </Button>
        )}
      </div>
      {check?.showsReasons && (
        <GapReasons
          // "Short" and "over" have their own reasons.
          key={check.gapQty! < 0 ? 'short' : 'over'}
          phase={phase}
          item={item}
          isShort={check.gapQty! < 0}
          reasons={check.reasons}
          answer={check.answer}
          disabled={disabled}
          onAnswer={onAnswer}
          onChosen={() => {
            onChosen();
            document.getElementById(id)?.focus({ preventScroll: true });
          }}
        />
      )}
    </div>
  );
}

function GapStatus({
  check,
  listNote,
  unit,
}: {
  check: CupCheck | null;
  listNote: string | null;
  unit: string;
}) {
  const quiet = (words: string) => <p className="cup-gap-quiet">{words}</p>;
  if (check?.gapQty != null) {
    return (
      <p>
        <span>
          {countWords(check.countedQty)} counted ·{' '}
          {countWords(check.expectedQty!)} expected
        </span>{' '}
        · <Gap gapQty={check.gapQty} unit={unit} />
      </p>
    );
  }
  if (check?.expectedQty === null) {
    return quiet(
      `${countWords(check.countedQty)} counted${listNote === NO_EXPECTED_YET ? '' : ' · no expected number yet'}`,
    );
  }
  if (check?.couldNotLoad) {
    return quiet(
      `${countWords(check.countedQty)} counted · expected number did not load`,
    );
  }
  if (check?.isLoading) return quiet('Checking…');
  return quiet('Count both places to see the difference.');
}

function GapReasons({
  phase,
  item,
  isShort,
  reasons,
  answer,
  disabled,
  onAnswer,
  onChosen,
}: {
  phase: StockCountPhase;
  item: CountSheetItem;
  isShort: boolean;
  reasons: readonly StockGapReason[];
  answer: GapAnswer;
  disabled: boolean;
  onAnswer: (answer: GapAnswer) => void;
  onChosen: () => void;
}) {
  // An arrow key selects the next reason on its way to another one.
  const isArrow = useRef(false);
  const [showsAll, setShowsAll] = useState(false);
  const name = cupGapId(phase, item.id);
  const wordsId = cupGapWordsId(phase, item.id);
  const label = itemSelectLabel(item);
  const optionId = (reason: StockGapReason) => `${name}-${reason}`;
  const isComplete =
    !isShort ||
    showsAll ||
    (answer.reason !== null &&
      reasons.indexOf(answer.reason) >= SHORT_REASONS_SHOWN);
  const isOther = answer.reason === StockGapReason.OTHER;
  const [asksForWords, setAsksForWords] = useState(false);

  // The button that was tapped is gone, so the focus needs a new place.
  useEffect(() => {
    if (!showsAll) return;
    document.getElementById(optionId(reasons[SHORT_REASONS_SHOWN]!))?.focus();
  }, [showsAll]);
  useEffect(() => {
    if (asksForWords) document.getElementById(wordsId)?.focus();
  }, [asksForWords]);

  return (
    <fieldset
      className="cup-gap-reasons"
      id={cupGapReasonsId(phase, item.id)}
      onKeyDown={(event) => {
        isArrow.current = event.key.startsWith('Arrow');
      }}
      onPointerDown={() => {
        isArrow.current = false;
      }}
    >
      <legend>
        What happened? Choose the closest reason.{' '}
        <span className="sr-only">
          {`${label} is ${isShort ? 'short' : 'over'}.`}
        </span>
      </legend>
      <div className="cup-gap-options">
        {(isComplete ? reasons : reasons.slice(0, SHORT_REASONS_SHOWN)).map(
          (reason) => (
            <div className="staff-radio-option" key={reason}>
              <input
                id={optionId(reason)}
                type="radio"
                name={name}
                checked={answer.reason === reason}
                disabled={disabled}
                onChange={() => {
                  setAsksForWords(reason === StockGapReason.OTHER);
                  onAnswer({ ...answer, reason });
                }}
                // Also for the reason that is already chosen.
                onClick={() => {
                  if (!isArrow.current && reason !== StockGapReason.OTHER) {
                    onChosen();
                  }
                }}
              />
              <label htmlFor={optionId(reason)}>
                {GAP_REASON_LABELS[reason]}
              </label>
            </div>
          ),
        )}
        {!isComplete && (
          <Button disabled={disabled} onClick={() => setShowsAll(true)}>
            More…
          </Button>
        )}
      </div>
      {isOther && (
        <Field
          id={wordsId}
          className="cup-gap-words"
          label={
            <>
              Write a few words (needed for Other)
              <span className="sr-only"> about {label}</span>
            </>
          }
        >
          {(control) => (
            <input
              {...control}
              type="text"
              value={answer.words}
              maxLength={WORDS_MAX_LENGTH}
              disabled={disabled}
              onChange={(event) =>
                onAnswer({ ...answer, words: event.target.value })
              }
            />
          )}
        </Field>
      )}
      {answer.reason !== null && (
        <Button
          className="cup-gap-remove"
          disabled={disabled}
          onClick={() => {
            setAsksForWords(false);
            onAnswer({ reason: null, words: '' });
            document.getElementById(name)?.focus({ preventScroll: true });
          }}
        >
          Remove reason
        </Button>
      )}
    </fieldset>
  );
}

/** The gap of one saved item, with its reason. */
export function SavedCupGap({
  item,
  line,
}: {
  item: CountSheetItem;
  line: SubmittedStockCountLine | undefined;
}) {
  if (line === undefined) return null;
  const expectedQty = line.expectedQuantity ?? null;
  const gapQty = stockGap(line.totalQuantity, expectedQty);
  if (gapQty === null) {
    // Staff saw a number before saving, so its absence needs a word.
    return line.numberShown && line.totalQuantity !== null ? (
      <div className="cup-gap">
        <p className="cup-gap-quiet">The expected number did not load.</p>
      </div>
    ) : null;
  }
  let reason = 'No reason given';
  if (line.gapReason) {
    reason = `Reason: ${reasonWords(line.gapReason, line.gapReasonNotes)}`;
  } else if (line.numberShown === false) {
    reason = NUMBER_NOT_LOADED;
  }
  return (
    <div className="cup-gap">
      <p>
        {countWords(expectedQty!)} expected ·{' '}
        <Gap gapQty={gapQty} unit={item.unit} />
      </p>
      {gapQty !== 0 && <p className="cup-gap-quiet">{reason}</p>}
    </div>
  );
}
