import { useState } from 'react';
import {
  stockGap,
  StockGapReason,
  type CountSheetItem,
  type StockCountPhase,
  type SubmittedStockCountLine,
} from '@coffee-shop/shared';
import { Button } from '../ui/Button';
import { itemSelectLabel } from './count-steps';
import {
  countWords,
  GAP_REASON_LABELS,
  gapWords,
  reasonWords,
} from './gap-words';
import type { CupCheck, GapAnswer } from './use-cup-checks';
import './cup-gap.css';

const REASONS_SHOWN = 3;
/** The same as `gapReasonNotes` in the API's SubmitStockCountLineDto. */
const WORDS_MAX_LENGTH = 500;

export const cupGapId = (phase: StockCountPhase, itemId: string) =>
  `${phase}-${itemId}-gap`;

function Gap({ gapQty, unit }: { gapQty: number; unit: string }) {
  return (
    <strong className={gapQty === 0 ? undefined : 'cup-gap-amount'}>
      {gapWords(gapQty, unit)}
    </strong>
  );
}

/** Counted, expected and the gap of a cup or lid, with the reasons for it. */
export function CupGap({
  phase,
  item,
  check,
  disabled,
  onAnswer,
  onAskAgain,
}: {
  phase: StockCountPhase;
  item: CountSheetItem;
  /** Null until both places are answered. */
  check: CupCheck | null;
  disabled: boolean;
  onAnswer: (answer: GapAnswer) => void;
  onAskAgain: () => void;
}) {
  if (check === null) return null;
  const { countedQty, expectedQty, gapQty } = check;
  if (expectedQty === undefined || expectedQty === null || gapQty === null) {
    if (expectedQty === null) {
      return (
        <p className="cup-gap cup-gap-quiet">
          No expected number yet. It starts after the first count with storage.
        </p>
      );
    }
    return check.couldNotLoad ? (
      <div className="cup-gap cup-gap-line">
        <p className="cup-gap-quiet">
          The expected number could not be loaded. You can still submit.
        </p>
        <Button disabled={disabled} onClick={onAskAgain}>
          Try again
        </Button>
      </div>
    ) : null;
  }
  return (
    <div className="cup-gap" id={cupGapId(phase, item.id)}>
      <p className="cup-gap-line">
        <span>
          {countWords(countedQty)} counted · {countWords(expectedQty)} expected
        </span>
        <Gap gapQty={gapQty} unit={item.unit} />
      </p>
      {gapQty !== 0 && (
        <GapReasons
          // "Short" and "over" have their own reasons.
          key={gapQty < 0 ? 'short' : 'over'}
          name={cupGapId(phase, item.id)}
          label={itemSelectLabel(item)}
          isShort={gapQty < 0}
          reasons={check.reasons}
          answer={check.answer}
          disabled={disabled}
          onAnswer={onAnswer}
        />
      )}
    </div>
  );
}

function GapReasons({
  name,
  label,
  isShort,
  reasons,
  answer,
  disabled,
  onAnswer,
}: {
  name: string;
  label: string;
  isShort: boolean;
  reasons: readonly StockGapReason[];
  answer: GapAnswer;
  disabled: boolean;
  onAnswer: (answer: GapAnswer) => void;
}) {
  const [showsAll, setShowsAll] = useState(false);
  const isOpen =
    showsAll ||
    (answer.reason !== null && reasons.indexOf(answer.reason) >= REASONS_SHOWN);
  return (
    <fieldset className="cup-gap-reasons">
      <legend>
        <span aria-hidden="true">Why?</span>
        <span className="sr-only">
          {`Why is ${label} ${isShort ? 'short' : 'over'}?`}
        </span>
      </legend>
      <div className="cup-gap-options">
        {(isOpen ? reasons : reasons.slice(0, REASONS_SHOWN)).map((reason) => {
          const id = `${name}-${reason}`;
          return (
            <div className="staff-radio-option" key={reason}>
              <input
                id={id}
                type="radio"
                name={name}
                checked={answer.reason === reason}
                disabled={disabled}
                onChange={() => onAnswer({ ...answer, reason })}
              />
              <label htmlFor={id}>{GAP_REASON_LABELS[reason]}</label>
            </div>
          );
        })}
        {!isOpen && (
          <Button disabled={disabled} onClick={() => setShowsAll(true)}>
            More…
          </Button>
        )}
      </div>
      {answer.reason === StockGapReason.OTHER && (
        <div className="cup-gap-words">
          <label htmlFor={`${name}-words`}>
            A few words<span className="sr-only"> about {label}</span>
          </label>
          <input
            id={`${name}-words`}
            type="text"
            value={answer.words}
            maxLength={WORDS_MAX_LENGTH}
            disabled={disabled}
            onChange={(event) =>
              onAnswer({ ...answer, words: event.target.value })
            }
          />
        </div>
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
  const expectedQty = line?.expectedQuantity ?? null;
  const gapQty = stockGap(line?.totalQuantity ?? null, expectedQty);
  if (line === undefined || gapQty === null) return null;
  return (
    <div className="cup-gap">
      <p>
        {countWords(expectedQty!)} expected · <Gap gapQty={gapQty} unit={item.unit} />
      </p>
      {gapQty !== 0 && (
        <p className="cup-gap-quiet">
          {line.gapReason
            ? `Reason: ${reasonWords(line.gapReason, line.gapReasonNotes)}`
            : 'No reason given'}
        </p>
      )}
    </div>
  );
}
