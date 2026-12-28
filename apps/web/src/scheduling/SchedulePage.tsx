import {
  formatScheduleDayMessage,
  formatScheduleWeekMessage,
  formatShiftTime,
  weekStartFor,
  type ScheduleDayView,
  type ScheduleWeekView,
} from '@coffee-shop/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Notice } from '../catalog/components';
import { shopDate } from '../reporting/format';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { formatDate, formatDay } from '../ui/format';
import { useLeaveWarning } from '../ui/use-leave-warning';
import { getScheduleWeek, saveScheduleWeek, ScheduleApiError } from './api';
import {
  EditShiftWindow,
  type SchedulePerson,
  type ShiftTimes,
} from './EditShiftWindow';
import { EventNoteWindow } from './EventNoteWindow';
import './schedule.css';

const WEEK_COPY_KEY = 'week';
const LEAVE_WARNING =
  'Leave this week without saving? Your changes will be lost.';
const LOAD_NEWEST_WARNING =
  'Load the newest week? Your changes on this page will be lost.';

function addDays(value: string, amount: number) {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

/** From the week itself, so past days keep staff who have left. */
function peopleIn(week: ScheduleWeekView | null): SchedulePerson[] {
  const people = new Map<string, SchedulePerson>();
  for (const day of week?.days ?? []) {
    for (const { staffMemberId, displayName } of day.dayOff)
      people.set(staffMemberId, { staffMemberId, displayName });
    for (const { staffMemberId, displayName, isActive } of day.shifts)
      people.set(staffMemberId, { staffMemberId, displayName, isActive });
  }
  return [...people.values()].sort((a, b) =>
    a.displayName.localeCompare(b.displayName),
  );
}

/** The server's own words only when it refused the week. */
function saveFailure(error: unknown) {
  if (!(error instanceof ScheduleApiError))
    return 'Check the internet connection, then save again.';
  if (error.status >= 500)
    return 'The shop system has a problem. Wait a moment, then save again.';
  return error.message;
}

/** `key` is a day's date, or WEEK_COPY_KEY for the whole week. */
function messageFor(week: ScheduleWeekView, key: string) {
  const day = week.days.find((item) => item.date === key);
  return day ? formatScheduleDayMessage(day) : formatScheduleWeekMessage(week);
}

/**
 * Safari only allows a copy that starts in the tap itself. So the clipboard is
 * opened at once, and the text follows when the save is done.
 */
async function writeClipboard(text: string | Promise<string>) {
  if (
    typeof text !== 'string' &&
    typeof ClipboardItem !== 'undefined' &&
    'write' in navigator.clipboard
  ) {
    const blob = text.then(
      (value) => new Blob([value], { type: 'text/plain' }),
    );
    // A browser that refused the copy no longer listens for a failed save.
    blob.catch(() => undefined);
    await navigator.clipboard.write([
      new ClipboardItem({ 'text/plain': blob }),
    ]);
  } else await navigator.clipboard.writeText(await text);
}

/** Why a week that cannot be edited looks the way it does. */
function readOnlyReason(week: ScheduleWeekView, isPast: boolean) {
  if (!isPast) return 'Only this week and next week can be edited.';
  return week.source === 'SAVED'
    ? 'Past weeks are read-only.'
    : 'Past weeks are read-only. No schedule was saved for this week.';
}

export function SchedulePage() {
  const today = shopDate();
  const currentWeek = weekStartFor(today);
  const [weekStart, setWeekStart] = useState(currentWeek);
  const [week, setWeek] = useState<ScheduleWeekView | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // With `error`: saving again cannot help until the week is loaded again.
  const [changedElsewhere, setChangedElsewhere] = useState(false);
  const [notice, setNotice] = useState('');
  const [dirty, setDirty] = useState(false);
  const [copiedKey, setCopiedKey] = useState('');
  const [fallback, setFallback] = useState('');
  // What to copy once the week is saved.
  const [askToSaveFor, setAskToSaveFor] = useState('');
  const [editing, setEditing] = useState<{
    date: string;
    person: SchedulePerson;
  } | null>(null);
  const [noteDate, setNoteDate] = useState('');
  // Below 1180px the page shows one day. The same weekday stays picked when the
  // week changes.
  const [pickedIndex, setPickedIndex] = useState(() =>
    new Date(`${today}T00:00:00Z`).getUTCDay(),
  );
  const fallbackRef = useRef<HTMLTextAreaElement>(null);
  const loads = useRef(0);
  const latestWeek = useRef(week);
  latestWeek.current = week;

  useEffect(() => {
    document.title = 'Schedule · UCM Coffee Studio';
  }, []);
  useEffect(() => {
    let alive = true;
    loads.current += 1;
    setLoading(true);
    setWeek(null);
    setLoadFailed(false);
    setError('');
    setNotice('');
    setDirty(false);
    void getScheduleWeek(weekStart)
      .then((result) => {
        if (alive) setWeek(result);
      })
      .catch(() => {
        if (alive) setLoadFailed(true);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [weekStart, attempt]);
  useLeaveWarning(dirty, LEAVE_WARNING);
  const people = useMemo(() => peopleIn(week), [week]);

  function goToWeek(next: string) {
    if (next === weekStart) return;
    if (dirty && !window.confirm(LEAVE_WARNING)) return;
    setWeekStart(next);
  }
  function updateDay(
    date: string,
    update: (day: ScheduleDayView) => ScheduleDayView,
  ) {
    setWeek((current) =>
      current
        ? {
            ...current,
            days: current.days.map((day) =>
              day.date === date ? update(day) : day,
            ),
          }
        : current,
    );
    setDirty(true);
    setNotice('');
    setError('');
  }
  function updateShifts(
    date: string,
    update: (shifts: ScheduleDayView['shifts']) => ScheduleDayView['shifts'],
  ) {
    updateDay(date, (day) => {
      const shifts = update(day.shifts);
      const working = new Set(shifts.map((shift) => shift.staffMemberId));
      return {
        ...day,
        shifts,
        dayOff: people.filter(
          (person) =>
            person.isActive !== false && !working.has(person.staffMemberId),
        ),
      };
    });
  }
  function updateShift(worker: SchedulePerson, times: ShiftTimes) {
    if (!editing) return;
    const { date, person } = editing;
    const next = { ...worker, ...times };
    const current = findShift(date, person);
    setEditing(null);
    if (!current) updateShifts(date, (shifts) => [...shifts, next]);
    else if (
      worker.staffMemberId !== person.staffMemberId ||
      times.startMinute !== current.startMinute ||
      times.endMinute !== current.endMinute
    )
      updateShifts(date, (shifts) =>
        shifts.map((shift) =>
          shift.staffMemberId === person.staffMemberId ? next : shift,
        ),
      );
  }
  function setDayOff() {
    if (!editing) return;
    const { date, person } = editing;
    setEditing(null);
    updateShifts(date, (shifts) =>
      shifts.filter((shift) => shift.staffMemberId !== person.staffMemberId),
    );
  }
  function findDay(date: string) {
    return week?.days.find((day) => day.date === date);
  }
  function findShift(date: string, person: SchedulePerson) {
    return findDay(date)?.shifts.find(
      (shift) => shift.staffMemberId === person.staffMemberId,
    );
  }

  /** The saved week, or null when it was not saved. */
  async function save(): Promise<ScheduleWeekView | null> {
    if (!week || saving) return null;
    const load = loads.current;
    setSaving(true);
    setError('');
    setChangedElsewhere(false);
    try {
      const saved = await saveScheduleWeek(week.weekStartDate, {
        version: week.version,
        days: week.days.map((day) => ({
          date: day.date,
          eventNote: day.eventNote,
          shifts: day.shifts.map(
            ({ staffMemberId, startMinute, endMinute }) => ({
              staffMemberId,
              startMinute,
              endMinute,
            }),
          ),
        })),
      });
      // A newer edit, or another week, is on screen by now: leave it there.
      if (latestWeek.current !== week) {
        // The newer edit now builds on the week that was just saved.
        if (loads.current === load)
          setWeek(
            (current) => current && { ...current, version: saved.version },
          );
        return null;
      }
      setWeek(saved);
      setDirty(false);
      setNotice('Schedule saved.');
      return saved;
    } catch (caught) {
      // Once a week has been left, its edits are gone and "Save week" saves
      // whatever is open now.
      setChangedElsewhere(
        loads.current === load &&
          caught instanceof ScheduleApiError &&
          caught.reason === 'SCHEDULE_WEEK_CHANGED',
      );
      setError(
        loads.current === load
          ? `Your changes are still here. ${saveFailure(caught)}`
          : `The week of ${formatDate(week.weekStartDate)} was not saved. Open that week and make the changes again.`,
      );
      return null;
    } finally {
      setSaving(false);
    }
  }

  function loadNewest() {
    if (!window.confirm(LOAD_NEWEST_WARNING)) return;
    setAskToSaveFor('');
    setAttempt((current) => current + 1);
  }

  function copy(key: string) {
    if (!week || saving) return;
    // Staff must not get a plan that is not kept.
    if (week.editable && (dirty || week.source !== 'SAVED')) {
      setError('');
      setAskToSaveFor(key);
    } else void copyText(messageFor(week, key), key);
  }
  async function saveAndCopy() {
    const key = askToSaveFor;
    await copyText(
      save().then((saved) => {
        // The window stays open and shows why.
        if (!saved) throw new Error('The week was not saved.');
        // Closed before a blocked copy opens the next window.
        setAskToSaveFor('');
        return messageFor(saved, key);
      }),
      key,
    );
  }
  async function copyText(text: string | Promise<string>, key: string) {
    try {
      await writeClipboard(text);
      setCopiedKey(key);
      window.setTimeout(
        () => setCopiedKey((current) => (current === key ? '' : current)),
        2000,
      );
    } catch {
      // Empty when the save failed: the window already says so.
      setFallback(await Promise.resolve(text).catch(() => ''));
    }
  }

  const editable = week?.editable ?? false;
  const loadNewestButton = changedElsewhere && (
    <Button onClick={loadNewest}>Load newest week</Button>
  );
  const picked = week?.days[pickedIndex] ?? week?.days[0];
  const dayProps = (day: ScheduleDayView) => ({
    className: `schedule-day${day === picked ? ' is-picked' : ''}`,
  });

  function noteCell(day: ScheduleDayView) {
    const note = day.eventNote?.trim();
    if (!editable)
      return (
        <span className={`schedule-cell${note ? ' is-note' : ''}`}>
          {note || 'None'}
        </span>
      );
    return (
      <button
        type="button"
        className={`schedule-cell${note ? ' is-note' : ''}`}
        aria-label={`Event note for ${formatDay(day.date)}, ${note || 'Add'}`}
        onClick={() => setNoteDate(day.date)}
      >
        <span className="schedule-note-text">{note || 'Add'}</span>
      </button>
    );
  }
  function shiftCell(day: ScheduleDayView, person: SchedulePerson) {
    const shift = findShift(day.date, person);
    const className = `schedule-cell${shift ? ' is-working' : ''}`;
    const start = shift && formatShiftTime(shift.startMinute);
    const end = shift && formatShiftTime(shift.endMinute);
    const text = shift ? (
      <>
        <span>{start}</span>
        <span className="sr-only"> to </span>
        <span>{end}</span>
      </>
    ) : (
      'Off'
    );
    if (!editable || person.isActive === false)
      return <span className={className}>{text}</span>;
    return (
      <button
        type="button"
        className={className}
        aria-label={`${person.displayName}, ${formatDay(day.date)}, ${
          shift ? `${start} to ${end}` : 'Off'
        }`}
        onClick={() => setEditing({ date: day.date, person })}
      >
        {text}
      </button>
    );
  }

  let copyStatus = '';
  if (copiedKey === WEEK_COPY_KEY) copyStatus = 'Week schedule copied';
  else if (copiedKey) copyStatus = `Message for ${formatDay(copiedKey)} copied`;

  return (
    <main className="catalog-page schedule-page">
      <header className="catalog-page-head">
        <div>
          <h1>Schedule</h1>
          <p>
            Plan one shift per person, Sunday to Saturday.
            {editable && ' Tap a shift or Off to change it.'}
          </p>
        </div>
        <div className="catalog-head-actions">
          <Button
            busy={saving}
            onClick={() => copy(WEEK_COPY_KEY)}
            disabled={!week}
          >
            {copiedKey === WEEK_COPY_KEY ? 'Copied' : 'Copy week'}
          </Button>
          {editable && (
            <Button kind="primary" onClick={() => void save()} busy={saving}>
              {saving ? 'Saving…' : 'Save week'}
            </Button>
          )}
        </div>
      </header>
      <span className="sr-only" aria-live="polite">
        {copyStatus}
      </span>
      <div className="schedule-week">
        <Button
          aria-label="Previous week"
          onClick={() => goToWeek(addDays(weekStart, -7))}
        >
          ‹
        </Button>
        <Button
          aria-label="Following week"
          onClick={() => goToWeek(addDays(weekStart, 7))}
        >
          ›
        </Button>
        <h2>
          {formatDate(weekStart)} – {formatDate(addDays(weekStart, 6))}
        </h2>
        <Button
          aria-current={weekStart === currentWeek ? 'page' : undefined}
          onClick={() => goToWeek(currentWeek)}
        >
          This week
        </Button>
        <Button
          aria-current={
            weekStart === addDays(currentWeek, 7) ? 'page' : undefined
          }
          onClick={() => goToWeek(addDays(currentWeek, 7))}
        >
          Next week
        </Button>
        <span className="schedule-unsaved" role="status">
          {dirty && <Badge tone="warning">Unsaved changes</Badge>}
        </span>
      </div>
      {notice && <Notice tone="success" title={notice} />}
      {loadFailed && (
        <Notice tone="danger" title="Schedule unavailable">
          <p>The schedule could not be loaded.</p>
          <Button onClick={() => setAttempt((current) => current + 1)}>
            Try again
          </Button>
        </Notice>
      )}
      {error && !askToSaveFor && (
        <Notice tone="danger" title="Schedule not saved">
          <p>{error}</p>
          {loadNewestButton}
        </Notice>
      )}
      {week?.source === 'COPIED' && (
        <p className="schedule-hint">
          Copied from the week of {formatDate(week.copiedFromWeekStartDate!)}.
          {editable && ' Save to keep changes.'}
        </p>
      )}
      {week && !editable && (
        <p className="schedule-hint">
          {readOnlyReason(week, weekStart < currentWeek)}
        </p>
      )}
      {editable && people.every((person) => person.isActive === false) && (
        <p className="schedule-hint">
          There are no active staff. Add people, or make them active again, on
          the <Link to="/staff">Staff</Link> page.
        </p>
      )}
      {loading && <p role="status">Loading schedule…</p>}
      {week && (
        <>
          <div className="schedule-picker" role="group" aria-label="Day">
            {week.days.map((day, index) => (
              <button
                key={day.date}
                type="button"
                aria-label={`${formatDay(day.date)}${
                  day.shifts.length === 0 ? ', nobody is on duty' : ''
                }`}
                aria-pressed={day === picked}
                aria-current={day.date === today ? 'date' : undefined}
                onClick={() => setPickedIndex(index)}
              >
                {formatDay(day.date)
                  .split(' ')
                  .slice(0, 2)
                  .map((part) => (
                    <span key={part}>{part}</span>
                  ))}
                {day.shifts.length === 0 && (
                  <span className="schedule-picker-none">None</span>
                )}
              </button>
            ))}
          </div>
          <div className="schedule-grid">
            <table>
              <thead>
                <tr>
                  <th scope="col">Staff</th>
                  {week.days.map((day) => (
                    <th
                      key={day.date}
                      scope="col"
                      {...dayProps(day)}
                      aria-current={day.date === today ? 'date' : undefined}
                    >
                      {formatDay(day.date)}
                      {day.shifts.length === 0 && (
                        <span className="schedule-nobody">
                          Nobody is on duty
                        </span>
                      )}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row">Event note</th>
                  {week.days.map((day) => (
                    <td key={day.date} {...dayProps(day)}>
                      {noteCell(day)}
                    </td>
                  ))}
                </tr>
                {people.map((person) => (
                  <tr key={person.staffMemberId}>
                    <th scope="row">
                      {person.displayName}
                      {editable && person.isActive === false && (
                        <>
                          {' '}
                          <Badge>Inactive</Badge>
                        </>
                      )}
                    </th>
                    {week.days.map((day) => (
                      <td key={day.date} {...dayProps(day)}>
                        {shiftCell(day, person)}
                      </td>
                    ))}
                  </tr>
                ))}
                <tr>
                  <th scope="row">Day message</th>
                  {week.days.map((day) => {
                    const copied = copiedKey === day.date;
                    return (
                      <td key={day.date} {...dayProps(day)}>
                        <button
                          type="button"
                          className="schedule-cell is-copy"
                          aria-label={`${copied ? 'Copied' : 'Copy'} message for ${formatDay(day.date)}`}
                          aria-disabled={saving || undefined}
                          onClick={() => copy(day.date)}
                        >
                          {copied ? 'Copied' : 'Copy'}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              </tbody>
            </table>
          </div>
        </>
      )}
      {editing && (
        <EditShiftWindow
          person={editing.person}
          date={editing.date}
          shift={findShift(editing.date, editing.person) ?? null}
          peopleOff={(findDay(editing.date)?.dayOff ?? []).filter(
            (person) => person.staffMemberId !== editing.person.staffMemberId,
          )}
          onClose={() => setEditing(null)}
          onSetDayOff={setDayOff}
          onUpdate={updateShift}
        />
      )}
      {noteDate && (
        <EventNoteWindow
          date={noteDate}
          note={findDay(noteDate)?.eventNote ?? null}
          onClose={() => setNoteDate('')}
          onUpdate={(eventNote) => {
            if (eventNote !== (findDay(noteDate)?.eventNote ?? null))
              updateDay(noteDate, (day) => ({ ...day, eventNote }));
            setNoteDate('');
          }}
        />
      )}
      {askToSaveFor && (
        <Dialog
          title="Save and copy?"
          description={`${
            dirty
              ? 'This week has changes that are not saved.'
              : 'This week is not saved yet.'
          } Save the whole week now, so the message you send matches the schedule.`}
          busy={saving}
          onClose={() => setAskToSaveFor('')}
          actions={
            <>
              <Button onClick={() => setAskToSaveFor('')} disabled={saving}>
                Cancel
              </Button>
              <Button
                kind="primary"
                busy={saving}
                onClick={() => void saveAndCopy()}
              >
                {saving ? 'Saving…' : 'Save and copy'}
              </Button>
            </>
          }
        >
          {error && (
            <>
              <p className="ui-field-error" role="alert">
                Not saved or copied. {error}
              </p>
              {loadNewestButton}
            </>
          )}
        </Dialog>
      )}
      {fallback && (
        <Dialog
          title="Copy schedule message"
          description="This browser blocked the copy. Copy the selected text instead."
          initialFocusRef={fallbackRef}
          onClose={() => setFallback('')}
        >
          <textarea
            ref={fallbackRef}
            className="ui-control"
            aria-label="Schedule message"
            readOnly
            value={fallback}
            rows={10}
            onFocus={(event) => event.currentTarget.select()}
          />
        </Dialog>
      )}
    </main>
  );
}
