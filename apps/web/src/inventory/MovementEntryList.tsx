import {
  MovementType,
  type StockMovementHistoryEntry,
  type StockMovementListItem,
} from '@coffee-shop/shared';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { MOVEMENT_LABELS } from './MovementCorrectionDialog';
import {
  recordedTime,
  savedAmountWords,
  type MeasuredItem,
} from './delivery-words';
import { labelIn, type NamedItem } from './item-search';

type EntryItem = NamedItem & MeasuredItem;

/** Two items can share a name and differ only in size. */
export function entryItemLabel(
  entry: StockMovementListItem,
  items: EntryItem[],
): string {
  const item = items.find(({ id }) => id === entry.inventoryItemId);
  return item ? labelIn(items, item) : entry.itemName;
}

export function entryAmount(
  entry: StockMovementListItem,
  items: (MeasuredItem & { id: string })[],
): string {
  return savedAmountWords(
    entry.quantity,
    entry.baseUnit,
    items.find(({ id }) => id === entry.inventoryItemId),
  );
}

function recordedWords(entry: StockMovementListItem): string {
  return entry.recordedByNameSnapshot
    ? `Recorded by ${entry.recordedByNameSnapshot}, ${recordedTime(entry)}`
    : `Recorded ${recordedTime(entry)}, no name given`;
}

export function MovementEntryList({
  label,
  entries,
  items,
  busy = false,
  onFix,
}: {
  label: string;
  entries: StockMovementHistoryEntry[];
  items: EntryItem[];
  /** While a new entry is saved. */
  busy?: boolean;
  onFix: (entry: StockMovementListItem) => void;
}) {
  return (
    <ul className="delivery-entries" aria-label={label}>
      {entries.map((entry) => {
        const name = entryItemLabel(entry, items);
        const amount = entryAmount(entry, items);
        return (
          <li key={entry.id} className="delivery-entry">
            <div className="delivery-entry-item">
              <strong>{name}</strong>
              <Badge
                tone={
                  entry.type === MovementType.WASTAGE ? 'warning' : 'neutral'
                }
              >
                {MOVEMENT_LABELS[entry.type]}
              </Badge>
              {entry.quantity === 0 && <Badge>Mistake, counts as 0</Badge>}
            </div>
            <div className="delivery-entry-detail">
              <p>
                <strong className="delivery-entry-amount">
                  {entry.type === MovementType.WASTAGE ? 'Removed' : 'Added'}{' '}
                  {amount}
                </strong>
                {entry.reason && `: ${entry.reason}`}
              </p>
              <p>{recordedWords(entry)}</p>
            </div>
            {entry.canCorrect && (
              <Button
                aria-label={`Fix ${MOVEMENT_LABELS[entry.type]}: ${name}, ${amount}, ${recordedTime(entry)}`}
                busy={busy}
                onClick={() => onFix(entry)}
              >
                Fix
              </Button>
            )}
            {entry.replaced.length > 0 && (
              <ul
                className="delivery-entry-replaced"
                aria-label="Entries it replaced"
              >
                {entry.replaced.map((old) => (
                  <li key={old.id}>
                    <Badge>Old entry, not used</Badge>
                    <span>
                      {[
                        MOVEMENT_LABELS[old.type],
                        entryItemLabel(old, items),
                        entryAmount(old, items),
                        old.reason,
                      ]
                        .filter(Boolean)
                        .join(', ')}
                      . {recordedWords(old)}.
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );
}
