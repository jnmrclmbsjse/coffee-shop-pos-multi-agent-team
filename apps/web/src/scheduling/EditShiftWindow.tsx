import { useRef, useState, type FormEvent } from 'react';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Field } from '../ui/Field';
import { formatDay } from '../ui/format';

export interface SchedulePerson {
  staffMemberId: string;
  displayName: string;
  /** False for someone who has left: only today's shift can be changed. */
  isActive?: boolean;
}
export interface ShiftTimes {
  startMinute: number;
  endMinute: number;
}

const NEW_SHIFT: ShiftTimes = { startMinute: 420, endMinute: 900 };

function minuteToTime(value: number) {
  const minute = value === 1440 ? 0 : value;
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}
function timeToMinute(value: string) {
  const [hours = 0, minutes = 0] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

/** Changes the page only. "Save week" still saves. */
export function EditShiftWindow({
  person,
  date,
  shift,
  peopleOff,
  onClose,
  onSetDayOff,
  onUpdate,
}: {
  person: SchedulePerson;
  date: string;
  /** Null for a person who is off: the window adds a shift. */
  shift: ShiftTimes | null;
  peopleOff: SchedulePerson[];
  onClose: () => void;
  onSetDayOff: () => void;
  onUpdate: (person: SchedulePerson, times: ShiftTimes) => void;
}) {
  const initial = shift ?? NEW_SHIFT;
  const [start, setStart] = useState(minuteToTime(initial.startMinute));
  const [end, setEnd] = useState(minuteToTime(initial.endMinute));
  const [workerId, setWorkerId] = useState(person.staffMemberId);
  const [submitted, setSubmitted] = useState(false);
  const startRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLInputElement>(null);

  const startMinute = timeToMinute(start);
  // Midnight as an end is the end of this day.
  const endMinute = timeToMinute(end) || 1440;
  const startError = submitted && !start ? 'Enter a start time.' : '';
  let endError = '';
  if (submitted && !end) endError = 'Enter an end time.';
  else if (start && end && endMinute <= startMinute)
    endError = 'End time must be after start time.';

  function submit(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (!start) return startRef.current?.focus();
    if (!end || endError) return endRef.current?.focus();
    const worker =
      peopleOff.find((item) => item.staffMemberId === workerId) ?? person;
    onUpdate(worker, { startMinute, endMinute });
  }

  return (
    <Dialog
      title={`${person.displayName} · ${formatDay(date)}`}
      initialFocusRef={startRef}
      onClose={onClose}
      onSubmit={submit}
      startAction={
        shift && <Button onClick={onSetDayOff}>Set day off</Button>
      }
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button kind="primary" type="submit">
            {shift ? 'Update shift' : 'Add shift'}
          </Button>
        </>
      }
    >
      <div className="schedule-shift-times">
        <Field label="Start" error={startError}>
          {(control) => (
            <input
              {...control}
              ref={startRef}
              type="time"
              value={start}
              onChange={(event) => setStart(event.target.value)}
            />
          )}
        </Field>
        <Field label="End" error={endError}>
          {(control) => (
            <input
              {...control}
              ref={endRef}
              type="time"
              value={end}
              onChange={(event) => setEnd(event.target.value)}
            />
          )}
        </Field>
      </div>
      {shift && (
        <Field label="Give this shift to">
          {(control) => (
            <select
              {...control}
              value={workerId}
              onChange={(event) => setWorkerId(event.target.value)}
            >
              <option value={person.staffMemberId}>{person.displayName}</option>
              {peopleOff.map((item) => (
                <option key={item.staffMemberId} value={item.staffMemberId}>
                  {item.displayName} (off this day)
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
    </Dialog>
  );
}
