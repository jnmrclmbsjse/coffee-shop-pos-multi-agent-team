import {
  formatScheduleDayMessage,
  formatScheduleWeekMessage,
  formatShiftTime,
  weekStartFor,
  type ScheduleDayView,
  type ScheduleWeekView,
} from '@coffee-shop/shared';
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Link } from 'react-router-dom';
import { Notice } from '../catalog/components';
import { isRefusal } from '../saving/save-failure';
import { shopDate } from '../reporting/format';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { formatDate, formatDay } from '../ui/format';
import { SAVING_WARNING, useLeaveWarning } from '../ui/use-leave-warning';
import { getScheduleWeek, saveScheduleWeek, ScheduleApiError } from './api';
import {
  changesBetween,
  changesMissingFrom,
  changeText,
  mergeChanges,
  removedShifts,
  type ScheduleChange,
} from './changes';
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
const LOAD_SAVED_QUESTION =
  'Load the saved schedule? Your changes stay listed on this page, so that you can make them again.';
// The last case is a save whose answer did not reach this page.
const SAVED_ELSEWHERE =
  'This week was saved again after you opened it, by someone else, on another device or by your own last try.';

function addDays(value: string, amount: number) {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

/** From the week itself, so worked days keep staff who have left. */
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
function whatToDo(error: unknown) {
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

function ChangeList({ changes }: { changes: ScheduleChange[] }) {
  return (
    <ul className="schedule-changes">
      {changes.map((change) => (
        <li key={`${change.date} ${change.staffMemberId}`}>
          {changeText(change)}
        </li>
      ))}
    </ul>
  );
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
  /** The last save got no clear answer, so it can be stored. */
  const [isUnconfirmed, setIsUnconfirmed] = useState(false);
  // The week as it was opened or last saved, to see what changed since.
  const [opened, setOpened] = useState(week);
  // Saving again cannot help until the saved schedule is loaded.
  const [savedElsewhere, setSavedElsewhere] = useState(false);
  const [loadingSaved, setLoadingSaved] = useState(false);
  // After that load: the changes to make again.
  const [toRedo, setToRedo] = useState<ScheduleChange[] | null>(null);
  const [askToRemoveList, setAskToRemoveList] = useState(false);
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
  const redoRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  // Where focus goes once the page is drawn, when the pressed control is gone.
  const focusNext = useRef<RefObject<HTMLElement | null> | null>(null);
  const loads = useRef(0);
  const latestWeek = useRef(week);
  latestWeek.current = week;
  const changes = useMemo(
    () => (opened && week ? changesBetween(opened, week) : []),
    [opened, week],
  );
  const notRedone = useMemo(
    () => (week && toRedo ? changesMissingFrom(week, toRedo) : []),
    [week, toRedo],
  );
  const allChanges = mergeChanges(notRedone, changes);
  const latestChanges = useRef(allChanges);
  latestChanges.current = allChanges;
  const hasUnsaved = dirty || notRedone.length > 0;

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
    setSavedElsewhere(false);
    setToRedo(null);
    setNotice('');
    setDirty(false);
    void getScheduleWeek(weekStart)
      .then((result) => {
        if (!alive) return;
        setWeek(result);
        setOpened(result);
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
  const leaveWarning = saving ? SAVING_WARNING : LEAVE_WARNING;
  useLeaveWarning(hasUnsaved, leaveWarning);
  useEffect(() => {
    const target = focusNext.current?.current;
    if (!target) return;
    focusNext.current = null;
    target.focus();
  });
  const people = useMemo(() => peopleIn(week), [week]);

  function goToWeek(next: string) {
    if (next === weekStart) return;
    if (hasUnsaved && !window.confirm(leaveWarning)) return;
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
    // Without a list it only said what was on screen then.
    setToRedo((current) => (current?.length ? current : null));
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
    if (worker.staffMemberId !== person.staffMemberId) leaveCellOf(person);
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
    leaveCellOf(person);
    updateShifts(date, (shifts) =>
      shifts.filter((shift) => shift.staffMemberId !== person.staffMemberId),
    );
  }
  /** Without its shift, the cell of an inactive person is no longer a button. */
  function leaveCellOf(person: SchedulePerson) {
    if (person.isActive === false) focusNext.current = headingRef;
  }
  function removeList() {
    setAskToRemoveList(false);
    setToRedo(null);
    focusNext.current = headingRef;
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
    if (!week || saving || loadingSaved) return null;
    const load = loads.current;
    setSaving(true);
    setError('');
    setNotice('');
    setSavedElsewhere(false);
    setIsUnconfirmed(false);
    const removed = removedShifts(changes);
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
        // An older shop system sends no version and does not know this list.
        ...(week.version !== undefined && removed.length > 0
          ? { removedShifts: removed }
          : {}),
      });
      // A newer edit, or another week, is on screen by now: leave it there.
      if (latestWeek.current !== week) {
        // The newer edit now builds on the week that was just saved.
        if (loads.current === load) {
          setOpened(week);
          keepListed(week);
          setWeek(
            (current) => current && { ...current, version: saved.version },
          );
        }
        return null;
      }
      setWeek(saved);
      setOpened(saved);
      keepListed(saved);
      setDirty(false);
      setNotice('Schedule saved.');
      return saved;
    } catch (caught) {
      // Once a week has been left, its edits are gone and "Save week" saves
      // whatever is open now.
      if (
        loads.current === load &&
        caught instanceof ScheduleApiError &&
        caught.reason === 'SCHEDULE_WEEK_CHANGED'
      ) {
        setSavedElsewhere(true);
        return null;
      }
      const date = formatDate(week.weekStartDate);
      const isHere = loads.current === load;
      if (isRefusal(caught))
        setError(
          isHere
            ? `Your changes are still here. ${whatToDo(caught)}`
            : `The week of ${date} was not saved. Open that week and make the changes again.`,
        );
      else {
        setIsUnconfirmed(true);
        setError(
          isHere
            ? `We could not confirm that this week was saved. Your changes are still here. ${whatToDo(caught)}`
            : `We could not confirm that the week of ${date} was saved. Open that week and check your changes.`,
        );
      }
      return null;
    } finally {
      setSaving(false);
    }
  }

  /** After a save, only what the saved week does not have is left to do. */
  function keepListed(saved: ScheduleWeekView) {
    setToRedo((current) => {
      const left = changesMissingFrom(saved, current ?? []);
      return left.length > 0 ? left : null;
    });
  }

  /** The page keeps the changes until the saved schedule is really here. */
  async function loadSaved() {
    if (allChanges.length > 0 && !window.confirm(LOAD_SAVED_QUESTION)) return;
    const load = loads.current;
    setLoadingSaved(true);
    setError('');
    try {
      const saved = await getScheduleWeek(weekStart);
      if (loads.current !== load) return;
      setWeek(saved);
      setOpened(saved);
      setDirty(false);
      setSavedElsewhere(false);
      setAskToSaveFor('');
      setToRedo(changesMissingFrom(saved, latestChanges.current));
      focusNext.current = redoRef;
    } catch {
      if (loads.current === load)
        setError(
          'The saved schedule could not be loaded. Nothing on this page has changed. Wait a moment, then try again.',
        );
    } finally {
      setLoadingSaved(false);
    }
  }

  function copy(key: string) {
    if (!week || saving || loadingSaved) return;
    // Staff must not get a plan that is not kept.
    if (
      week.editable &&
      (dirty || savedElsewhere || week.source !== 'SAVED')
    ) {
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
  const inactive = people.filter((person) => person.isActive === false);
  const savedElsewhereText =
    allChanges.length > 0
      ? `${SAVED_ELSEWHERE} Your changes cannot be saved on top of it. Load the saved schedule, then make your changes again. They are listed here:`
      : `${SAVED_ELSEWHERE} Load the saved schedule to see it.`;
  // An empty list from the start still says which schedule this is.
  const showRedo =
    !savedElsewhere && (notRedone.length > 0 || toRedo?.length === 0);
  const loadSavedLabel = loadingSaved ? 'Loading…' : 'Load saved schedule';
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
    // Today's shift can still go, for someone who left before working it.
    const isFixed =
      person.isActive === false && !(shift && day.date === today);
    if (!editable || isFixed)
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
            {editable &&
              inactive.length > 0 &&
              ` Rows marked Inactive cannot be changed${
                inactive.some((person) => findShift(today, person))
                  ? ', except today’s shift'
                  : ''
              }.`}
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
        <h2 ref={headingRef} tabIndex={-1}>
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
      {notice && notRedone.length === 0 && (
        <Notice tone="success" title={notice} />
      )}
      {loadFailed && (
        <Notice tone="danger" title="Schedule unavailable">
          <p>The schedule could not be loaded.</p>
          <Button onClick={() => setAttempt((current) => current + 1)}>
            Try again
          </Button>
        </Notice>
      )}
      {(error || savedElsewhere) && !askToSaveFor && (
        <Notice
          tone="danger"
          title={isUnconfirmed ? 'Schedule not confirmed' : 'Schedule not saved'}
        >
          {savedElsewhere && (
            <>
              <p>{savedElsewhereText}</p>
              <ChangeList changes={allChanges} />
            </>
          )}
          {error && <p>{error}</p>}
          {savedElsewhere && (
            <Button busy={loadingSaved} onClick={() => void loadSaved()}>
              {loadSavedLabel}
            </Button>
          )}
        </Notice>
      )}
      {showRedo && (
        <div ref={redoRef} tabIndex={-1}>
          <Notice
            tone={notice ? 'success' : 'info'}
            title={
              notice
                ? `${notice} These changes are not in it yet:`
                : 'This is the saved schedule.'
            }
          >
            {notRedone.length > 0 && (
              <>
                {!notice && (
                  <p>Make your changes again, then press Save week.</p>
                )}
                <ChangeList changes={notRedone} />
              </>
            )}
            <Button
              onClick={() =>
                notRedone.length > 0 ? setAskToRemoveList(true) : removeList()
              }
            >
              Dismiss
            </Button>
          </Notice>
        </div>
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
      {editable && people.length === inactive.length && (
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
      {askToRemoveList && (
        <Dialog
          role="alertdialog"
          title="Remove this list?"
          description="You will not see these changes again."
          onClose={() => setAskToRemoveList(false)}
          actions={
            <>
              <Button onClick={() => setAskToRemoveList(false)}>Keep it</Button>
              <Button kind="danger" onClick={removeList}>
                Remove list
              </Button>
            </>
          }
        />
      )}
      {askToSaveFor && (
        <Dialog
          title={savedElsewhere ? 'Schedule not saved' : 'Save and copy?'}
          description={
            savedElsewhere
              ? undefined
              : `${
                  dirty
                    ? 'This week has changes that are not saved.'
                    : 'This week is not saved yet.'
                } Save the whole week now, so the message you send matches the schedule.`
          }
          busy={saving || loadingSaved}
          onClose={() => setAskToSaveFor('')}
          actions={
            <>
              <Button
                onClick={() => setAskToSaveFor('')}
                disabled={saving || loadingSaved}
              >
                Cancel
              </Button>
              {savedElsewhere ? (
                <Button
                  kind="primary"
                  busy={loadingSaved}
                  onClick={() => void loadSaved()}
                >
                  {loadSavedLabel}
                </Button>
              ) : (
                <Button
                  kind="primary"
                  busy={saving}
                  onClick={() => void saveAndCopy()}
                >
                  {saving ? 'Saving…' : 'Save and copy'}
                </Button>
              )}
            </>
          }
        >
          {savedElsewhere && (
            <div role="alert">
              <p>Not saved or copied. {savedElsewhereText}</p>
              <ChangeList changes={allChanges} />
            </div>
          )}
          {error && (
            <p className="ui-field-error" role="alert">
              {!savedElsewhere &&
                (isUnconfirmed ? 'Nothing was copied. ' : 'Not saved or copied. ')}
              {error}
            </p>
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
