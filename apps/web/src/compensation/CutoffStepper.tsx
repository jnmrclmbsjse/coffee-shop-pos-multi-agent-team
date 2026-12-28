import { shopDate } from '../reporting/format';
import { formatDate, formatDateRange } from '../ui/format';
import {
  cutoffContaining,
  nextCutoff,
  previousCutoff,
  type CompensationDateRange,
} from './domain';

interface CutoffStepperProps {
  range: CompensationDateRange;
  onChange: (range: CompensationDateRange) => void;
}

function rangeLabel({ from, to }: CompensationDateRange): string {
  if (!from && !to) return 'No range selected';
  if (!from) return `Custom range: choose a start date (ends ${formatDate(to)})`;
  if (!to) return `Custom range: ${formatDate(from)} to choose an end date`;

  const cutoff = cutoffContaining(from);
  const isExactCutoff = from === cutoff.from && to === cutoff.to;
  return `${isExactCutoff ? '' : 'Custom range: '}${formatDateRange(from, to)}`;
}

export function CutoffStepper({ range, onChange }: CutoffStepperProps) {
  function step(direction: 'previous' | 'next') {
    const fallbackDate = shopDate();
    onChange(direction === 'previous'
      ? previousCutoff(range, fallbackDate)
      : nextCutoff(range, fallbackDate));
  }

  return (
    <div className="ui-field cutoff-field">
      <span className="cutoff-field-caption">Pay cutoff</span>
      <div className="cutoff-stepper" role="group" aria-label="Pay cutoff navigation">
        <button
          type="button"
          aria-label="Previous cutoff"
          title="Previous cutoff"
          onClick={() => step('previous')}
        >
          <span aria-hidden="true">‹</span>
        </button>
        <output className="cutoff-readout" aria-live="polite">
          {rangeLabel(range)}
        </output>
        <button
          type="button"
          aria-label="Next cutoff"
          title="Next cutoff"
          onClick={() => step('next')}
        >
          <span aria-hidden="true">›</span>
        </button>
      </div>
    </div>
  );
}
