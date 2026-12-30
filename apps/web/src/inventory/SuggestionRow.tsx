import { useRef } from 'react';
import { flushSync } from 'react-dom';
import { SuggestionResponse, type CountSheetItem } from '@coffee-shop/shared';
import { Button } from '../ui/Button';
import { firstName, suggestionWords } from './closing-suggestions';
import { itemSelectLabel } from './count-steps';
import { LevelTick } from './LevelChoice';
import type { SuggestionOnRow } from './use-closing-suggestions';
import './suggestions.css';

export const suggestionId = (itemId: string) => `close-${itemId}-suggestion`;

/** Under the top of the list. It keeps its room until a suggestion is there. */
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
 * only a tap makes it one.
 */
export function SuggestionRow({
  item,
  row,
  disabled,
  onAccept,
}: {
  item: CountSheetItem;
  row: SuggestionOnRow;
  disabled: boolean;
  onAccept: () => void;
}) {
  const words = useRef<HTMLParagraphElement>(null);
  return (
    <div className="suggestion-row" data-state={row.state}>
      <p id={suggestionId(item.id)} ref={words} tabIndex={-1}>
        <RowWords item={item} row={row} />
      </p>
      {row.state === 'OPEN' && (
        <Button
          aria-label={`Looks right: ${itemSelectLabel(item)}, ${suggestionWords(item, row.suggestion)}`}
          disabled={disabled}
          onClick={() => {
            flushSync(onAccept);
            // The button is gone now.
            words.current?.focus({ preventScroll: true });
          }}
        >
          Looks right
        </Button>
      )}
    </div>
  );
}

function RowWords({ item, row }: { item: CountSheetItem; row: SuggestionOnRow }) {
  if (row.state === 'EMPTY') return null;
  if (row.state === 'NONE') return row.words;
  if (row.state === SuggestionResponse.ACCEPTED) {
    return (
      <strong className="suggestion-accepted">
        <LevelTick />
        Suggestion accepted
      </strong>
    );
  }
  const suggestion = (
    <strong>Suggestion: {suggestionWords(item, row.suggestion)}</strong>
  );
  return (
    <>
      {suggestion}{' '}
      {row.state === 'OPEN' ? (
        <>
          {row.hasChanged && <span>It changed. Look at the item again.</span>}{' '}
          {row.mayBeTooHighFor.length > 0 && (
            <span>
              May be too high. No recipe: {firstName(row.mayBeTooHighFor)}
            </span>
          )}
        </>
      ) : (
        <span>You chose another answer.</span>
      )}
    </>
  );
}
