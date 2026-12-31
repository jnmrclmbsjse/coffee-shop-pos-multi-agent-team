import { useState } from 'react';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import type { CountStep } from './count-draft';

/** Each heading is what staff see on the row. */
const HELP: Record<
  CountStep,
  { title: string; rows: [heading: string, text: string][] }
> = {
  counter: {
    title: 'How to count at the counter',
    rows: [
      [
        'The row has only the buttons Empty to Full',
        'Look at the open one only. Choose how full it is. Count sealed ones in step 2.',
      ],
      ['No open one', 'Choose Empty, also when you have sealed ones.'],
      [
        'The row says "at the counter"',
        'Count every piece at the counter, also the ones in packs. Do not count the storage here.',
      ],
      [
        'Milk, when it asks about the open one',
        'Count the full cartons at the counter. Then choose how full the open one is. None open: choose Empty.',
      ],
      ['Nothing left', 'Enter 0, or choose Empty.'],
    ],
  },
  storage: {
    title: 'How to count in storage',
    rows: [
      [
        'The row says "sealed"',
        'Sealed means not opened yet. Count each bottle, bag or bundle, not the box it came in. 2 in storage and 1 at the counter: enter 3.',
      ],
      [
        'The open one at the counter',
        'Do not count it here. You chose how full it is in step 1.',
      ],
      [
        'Another open one, in storage',
        'This is not the one at the counter. Add 0.25, 0.5 or 0.75 for it. 2 sealed bags and a half bag, all in storage: enter 2.5.',
      ],
      [
        'The row says "pieces"',
        'Count single pieces in storage, not packs. 2 packs of 50 and 8 single cups: enter 108.',
      ],
      [
        'Milk',
        'Look at the word beside the box. It says "cartons": count single cartons, so 2 cases of 12 are 24. It says "cases": 2 full cases are 2. For a case that is not full, tap +¼ for each quarter: 2 full cases and 3 cartons from a case of 12 are 2.25. Leave out the cartons at the counter: you counted them in step 1.',
      ],
      ['Nothing left', 'Enter 0. An empty box means "not counted".'],
    ],
  },
};

const SUGGESTION_HELP: [heading: string, text: string] = [
  'The row says "Suggestion"',
  'The app works this out from the sales. It is not counted yet. Look at the item first. Is it the same? Tap "Looks right". Is it not? Choose what you see. "May be too high" means the app does not know every recipe. There can be less than it says. Look carefully.',
];

/** A window, so that the list never moves and no answer is lost. */
export function CountHelp({
  step,
  hasSuggestions,
  disabled,
}: {
  step: CountStep;
  /** At the counter, the closing count can suggest an answer. */
  hasSuggestions: boolean;
  disabled: boolean;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const { title, rows: allRows } = HELP[step];
  const rows =
    step === 'counter' && hasSuggestions
      ? [SUGGESTION_HELP, ...allRows]
      : allRows;
  const close = () => setIsOpen(false);
  return (
    <>
      <Button
        className="staff-count-help"
        aria-haspopup="dialog"
        disabled={disabled}
        onClick={() => setIsOpen(true)}
      >
        How to count
      </Button>
      {isOpen && (
        <Dialog
          title={title}
          wide
          onClose={close}
          actions={<Button onClick={close}>Back to the count</Button>}
        >
          <dl className="staff-count-help-list">
            {rows.map(([heading, text]) => (
              <div key={heading}>
                <dt>{heading}</dt>
                <dd>{text}</dd>
              </div>
            ))}
          </dl>
        </Dialog>
      )}
    </>
  );
}
