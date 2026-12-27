import { useRef, useState } from 'react';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Field } from '../ui/Field';
import { formatDay } from '../ui/format';

const NOTE_LIMIT = 200;

/** Changes the page only. "Save week" still saves. */
export function EventNoteWindow({
  date,
  note,
  onClose,
  onUpdate,
}: {
  date: string;
  note: string | null;
  onClose: () => void;
  onUpdate: (note: string | null) => void;
}) {
  const [value, setValue] = useState(note ?? '');
  const noteRef = useRef<HTMLTextAreaElement>(null);
  return (
    <Dialog
      title={`Event note · ${formatDay(date)}`}
      initialFocusRef={noteRef}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault();
        onUpdate(value || null);
      }}
      startAction={
        note && <Button onClick={() => onUpdate(null)}>Remove note</Button>
      }
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button kind="primary" type="submit">
            {note ? 'Update note' : 'Add note'}
          </Button>
        </>
      }
    >
      <Field label="Note" help={`${value.length} of ${NOTE_LIMIT} characters`}>
        {(control) => (
          <textarea
            {...control}
            ref={noteRef}
            rows={4}
            maxLength={NOTE_LIMIT}
            value={value}
            // A note is one line in the message, so Return sends the form.
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }}
            onChange={(event) =>
              setValue(event.target.value.replace(/\r?\n/g, ' '))
            }
          />
        )}
      </Field>
    </Dialog>
  );
}
