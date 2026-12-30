import { flushSync } from 'react-dom';
import {
  CountMethod,
  SuggestionResponse,
  type CounterStock,
  type CountSheetItem,
} from '@coffee-shop/shared';
import { Button } from '../ui/Button';
import { suggestionWords } from './closing-suggestions';
import { itemSelectLabel } from './count-steps';
import { LevelTick } from './LevelChoice';
import type { SuggestionOnRow } from './use-closing-suggestions';
import './suggestions.css';

export const suggestionId = (itemId: string) => `close-${itemId}-suggestion`;

/** At the top of the list. It keeps its room until a suggestion is there. */
export function SuggestionHelp({ isShown }: { isShown: boolean }) {
  return (
    <p className="suggestion-help" data-shown={isShown}>
      <strong>Suggestion:</strong> The app works this out from the sales. Look at
      the item first.
    </p>
  );
}

/**
 * What the app thinks is there, above the choices of one item. It is no answer:
 * only a tap makes it one. One line on the iPad, and two for milk: with more, the
 * list would move when it comes.
 */
export function SuggestionText({
  item,
  row,
}: {
  item: CountSheetItem;
  row: SuggestionOnRow;
}) {
  return (
    <p className="suggestion-text" id={suggestionId(item.id)} tabIndex={-1}>
      <RowWords item={item} row={row} />
    </p>
  );
}

/** Beside the note, so that it takes no room of its own. */
export function AcceptSuggestion({
  item,
  row,
  disabled,
  onAccept,
}: {
  item: CountSheetItem;
  row: SuggestionOnRow;
  disabled: boolean;
  onAccept: (suggestion: CounterStock) => void;
}) {
  if (row.state !== 'OPEN') return null;
  return (
    <Button
      className="suggestion-accept"
      aria-label={`Looks right: ${itemSelectLabel(item)}, ${suggestionWords(item, row.suggestion)}`}
      disabled={disabled}
      onClick={() => {
        flushSync(() => onAccept(row.suggestion));
        // The button is gone now.
        document
          .getElementById(suggestionId(item.id))
          ?.focus({ preventScroll: true });
      }}
    >
      Looks right
    </Button>
  );
}

function RowWords({ item, row }: { item: CountSheetItem; row: SuggestionOnRow }) {
  if (row.state === 'EMPTY') return null;
  if (row.state === 'NONE') return row.words;
  const words = suggestionWords(item, row.suggestion);
  if (row.state === SuggestionResponse.ACCEPTED) {
    return (
      <strong className="suggestion-accepted">
        <LevelTick />
        Suggestion accepted
        <span className="sr-only">: {words}</span>
      </strong>
    );
  }
  if (row.state !== 'OPEN') {
    return (
      <>
        <strong>Suggestion: {words}.</strong>{' '}
        {item.countMethod === CountMethod.LEVEL || item.openOneMeasured
          ? 'You chose another answer.'
          : 'You entered another number.'}
      </>
    );
  }
  if (row.hasChanged) {
    return (
      <>
        <strong>New suggestion: {words}.</strong> Look and answer again.
      </>
    );
  }
  return (
    <>
      <strong>
        Suggestion: {words}
        {row.mayBeTooHighFor.length > 0 && '.'}
      </strong>{' '}
      {row.mayBeTooHighFor.length > 0 && 'May be too high.'}
    </>
  );
}
