import type { BulkTotalText } from './bulk-total';
import './gcash.css';

/** Shows `text` in room that is wide and high enough for every other text. */
function InRoom({ text, room }: { text: string; room: string[] }) {
  return (
    <span className="gcash-room">
      {room.map((other) => (
        <span key={other} aria-hidden="true">
          {other}
        </span>
      ))}
      <span>{text}</span>
    </span>
  );
}

/** Only the one at the top is announced, so it is not read twice. */
export function BulkTotal({
  total,
  announced = false,
}: {
  total: BulkTotalText;
  announced?: boolean;
}) {
  return (
    <div
      className="gcash-total"
      aria-live={announced ? 'polite' : undefined}
      aria-atomic={announced || undefined}
    >
      <strong>
        <InRoom text={total.main} room={total.room.main} />
      </strong>
      {total.room.leftOut.length > 0 && (
        <small>
          <InRoom text={total.leftOut} room={total.room.leftOut} />
        </small>
      )}
    </div>
  );
}
