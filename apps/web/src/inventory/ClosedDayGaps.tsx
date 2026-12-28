import type { DayClosingLine } from '@coffee-shop/shared';
import { countWords } from './gap-words';
import './cup-gap.css';

function differenceWords(varianceQty: number | null): string {
  if (varianceQty === null) return 'Not compared';
  if (varianceQty === 0) return 'No difference';
  return `${varianceQty < 0 ? 'Short' : 'Over'} ${countWords(Math.abs(varianceQty))}`;
}

function differenceClass(varianceQty: number | null): string {
  if (varianceQty === null) return 'unknown';
  if (varianceQty === 0) return 'variance-balanced';
  return varianceQty < 0 ? 'variance-short' : 'variance-over';
}

/**
 * Cups and lids of the last closed day, for staff. Only the difference: the
 * amounts are close to the next expected number (ADR 0035).
 */
export function ClosedDayGaps({ lines }: { lines: DayClosingLine[] }) {
  return (
    <section className="staff-close-section" aria-labelledby="packaging-title">
      <div className="staff-section-heading">
        <h2 id="packaging-title">Cup / lid balance</h2>
        <p>Counted, compared with the expected number.</p>
      </div>
      {lines.length === 0 ? (
        <div className="staff-packaging-empty">
          No cup or lid items are marked for reconciliation.
        </div>
      ) : (
        <div className="staff-inventory-table-wrap staff-packaging-table closed-day-gaps">
          <table>
            <caption className="sr-only">Differences in cups and lids</caption>
            <thead>
              <tr>
                <th scope="col">Item</th>
                <th scope="col">Difference</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line) => (
                <tr key={line.inventoryItemId}>
                  <th scope="row">{line.itemNameSnapshot}</th>
                  <td className={differenceClass(line.varianceQty)}>
                    {differenceWords(line.varianceQty)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
