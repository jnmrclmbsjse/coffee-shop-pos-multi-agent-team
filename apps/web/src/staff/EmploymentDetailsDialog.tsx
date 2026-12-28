import {
  EmploymentType,
  SeparationReason,
  StaffCustomFieldType,
  type StaffEmploymentDetails,
  type StaffGovernmentIds,
  type StaffMember,
  type StaffCommissionRate,
} from '@coffee-shop/shared';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { shopDate } from '../reporting/format';
import { deleteFailure, isRefusal, saveFailure } from '../saving/save-failure';
import { currencyToCents, formatCommissionRate } from '../compensation/money';
import {
  deleteStaffCommissionRate,
  listStaffCommissionRates,
  saveStaffCommissionRate,
} from '../compensation/api';
import { AmountInput } from '../ui/AmountInput';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { DataTable } from '../ui/DataTable';
import { Dialog } from '../ui/Dialog';
import { Field } from '../ui/Field';
import { formatDate } from '../ui/format';
import { Loading, Notice } from '../ui/Notice';
import {
  DELETING_WARNING,
  SAVING_WARNING,
  useLeaveWarning,
} from '../ui/use-leave-warning';
import { EMPLOYMENT_TYPE_LABELS } from './employmentLabels';
import {
  getStaffEmployment,
  revealStaffGovernmentIds,
  saveStaffCustomFieldValues,
  StaffApiError,
  updateStaffEmployment,
} from './api';

const EMPTY_IDS: StaffGovernmentIds = {
  sssNumber: null,
  philhealthNumber: null,
  pagibigNumber: null,
  tinNumber: null,
};

const ID_LABELS: Record<keyof StaffGovernmentIds, string> = {
  sssNumber: 'SSS number',
  philhealthNumber: 'PhilHealth number',
  pagibigNumber: 'Pag-IBIG number',
  tinNumber: 'TIN',
};

const FORM_ID = 'employment-form';

function focusField(key: string) {
  requestAnimationFrame(() =>
    document.getElementById(`employment-${key}`)?.focus(),
  );
}

/** A saved number stays masked until Show or Change. Only Remove clears it. */
function GovernmentIdField({
  id,
  label,
  saved,
  isEditing,
  isRemoved,
  value,
  error,
  onShow,
  onChange,
  onType,
  onRemove,
}: {
  id: string;
  label: string;
  saved: StaffEmploymentDetails['governmentIds'][keyof StaffGovernmentIds];
  isEditing: boolean;
  isRemoved: boolean;
  value: string;
  error?: string;
  onShow: () => void;
  onChange: () => void;
  onType: (value: string) => void;
  onRemove: (removed: boolean) => void;
}) {
  let help: string | undefined;
  if (isRemoved) help = 'This number is removed when you save.';
  else if (saved.isSet && isEditing)
    help = `Leave empty to keep the number ending in ${saved.last4}.`;

  return (
    <Field id={id} label={label} help={help} error={error}>
      {(control) => (
        <div className="staff-field-row">
          {isRemoved || (saved.isSet && !isEditing) ? (
            <input {...control} readOnly value={`•••• ${saved.last4}`} />
          ) : (
            <input
              {...control}
              value={value}
              onChange={(event) => onType(event.target.value)}
            />
          )}
          {isRemoved ? (
            <Button
              id={`${id}-undo`}
              aria-label={`Undo removing ${label}`}
              onClick={() => onRemove(false)}
            >
              Undo
            </Button>
          ) : (
            saved.isSet &&
            (isEditing ? (
              <Button
                aria-label={`Remove ${label}`}
                onClick={() => onRemove(true)}
              >
                Remove
              </Button>
            ) : (
              <>
                <Button aria-label={`Show ${label}`} onClick={onShow}>
                  Show
                </Button>
                <Button aria-label={`Change ${label}`} onClick={onChange}>
                  Change
                </Button>
              </>
            ))
          )}
        </div>
      )}
    </Field>
  );
}

/** The stored date of the last type change, when it is not the date sent. */
function otherStoredTypeDate(
  { employmentType, typeHistory }: StaffEmploymentDetails,
  sentDate: string,
): string | undefined {
  const changes = typeHistory
    .filter((entry) => entry.employmentType === employmentType)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const last = changes[0];
  return last && last.effectiveDate !== sentDate ? last.effectiveDate : undefined;
}

export function EmploymentDetailsDialog({
  member,
  onClose,
  onSaved,
}: {
  member: StaffMember;
  /** Both get the start dates of rates that may or may not be saved. */
  onClose: (ratesInDoubt: string[]) => void;
  onSaved: (ratesInDoubt: string[]) => void;
}) {
  const [details, setDetails] = useState<StaffEmploymentDetails | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [ids, setIds] = useState<StaffGovernmentIds>(EMPTY_IDS);
  const [revealed, setRevealed] = useState(false);
  const [changing, setChanging] = useState<Set<keyof StaffGovernmentIds>>(
    new Set(),
  );
  const [removingIds, setRemovingIds] = useState<Set<keyof StaffGovernmentIds>>(
    new Set(),
  );
  const [rates, setRates] = useState<StaffCommissionRate[]>([]);
  /** Start dates of saves without a clear answer, until the list is read. */
  const [ratesInDoubt, setRatesInDoubt] = useState<string[]>([]);
  /** Why there is no list. Empty when `rates` is what the server has. */
  const [ratesError, setRatesError] = useState('');
  const [readingRates, setReadingRates] = useState(false);
  /** A save of the type had no answer, so `details` can have an old type. */
  const [typeInDoubt, setTypeInDoubt] = useState(false);
  /** Set when the server had this type already, with an earlier typed date. */
  const [keptTypeDate, setKeptTypeDate] = useState('');
  /** All that the window shows is saved, until a field changes. */
  const [savedHere, setSavedHere] = useState(false);
  const [rateDate, setRateDate] = useState(shopDate());
  const [rateAmount, setRateAmount] = useState('');
  const [error, setError] = useState('');
  const [rateErrors, setRateErrors] = useState<{
    date?: string;
    amount?: string;
  }>({});
  const [rateToRemove, setRateToRemove] =
    useState<StaffCommissionRate | null>(null);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState('');
  /** The start date of the rate that is on its way. */
  const [addingRate, setAddingRate] = useState('');
  const [saving, setSaving] = useState(false);
  useLeaveWarning(
    saving || addingRate !== '' || removing,
    removing ? DELETING_WARNING : SAVING_WARNING,
  );
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    let current = true;
    void Promise.all([
      getStaffEmployment(member.id),
      listStaffCommissionRates(member.id),
    ])
      .then(([value, rateRows]) => {
        if (!current) return;
        setDetails(value);
        setRates(rateRows);
        const next: Record<string, string> = {};
        for (const [key, item] of Object.entries(value))
          if (typeof item === 'string' || item === null) next[key] = item ?? '';
        for (const field of value.customFields)
          next[`custom:${field.id}`] = field.value ?? '';
        setDraft(next);
      })
      .catch(() => {
        if (current) setError('Employment details could not be loaded.');
      });
    return () => {
      current = false;
    };
  }, [member.id]);

  const loaded = details !== null;
  useEffect(() => {
    if (loaded) document.getElementById('employment-employmentType')?.focus();
  }, [loaded]);

  /** Numbers the person has changed or removed by now, for a late Show. */
  const touchedIds = useRef<(keyof StaffGovernmentIds)[]>([]);
  touchedIds.current = [...changing, ...removingIds];

  async function reveal(key: keyof StaffGovernmentIds) {
    const focused = document.activeElement;
    try {
      const value = await revealStaffGovernmentIds(member.id);
      // A number typed before Show stays as typed.
      setIds((typed) => ({
        ...value,
        ...Object.fromEntries(touchedIds.current.map((id) => [id, typed[id]])),
      }));
      setRevealed(true);
      // Someone who went on to another field keeps it.
      if (document.activeElement === focused) focusField(key);
    } catch {
      setError('Government IDs could not be revealed.');
    }
  }

  function startChange(key: keyof StaffGovernmentIds) {
    setChanging((current) => new Set(current).add(key));
    focusField(key);
  }

  function setIdRemoval(key: keyof StaffGovernmentIds, removed: boolean) {
    setSavedHere(false);
    setRemovingIds((current) => {
      const next = new Set(current);
      if (removed) next.add(key);
      else next.delete(key);
      return next;
    });
    setIds((current) => ({ ...current, [key]: null }));
    setFieldErrors((current) => ({ ...current, [key]: '' }));
    focusField(removed ? `${key}-undo` : key);
  }

  function change(key: string, value: string) {
    setSavedHere(false);
    setDraft((current) => ({ ...current, [key]: value }));
    setFieldErrors((current) => ({ ...current, [key]: '' }));
    setError('');
  }

  const showsTypeDate =
    details !== null &&
    (typeInDoubt || draft.employmentType !== (details.employmentType ?? ''));

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!details || saving) return;
    setSaving(true);
    setError('');
    setKeptTypeDate('');
    setSavedHere(false);
    setFieldErrors({});
    let isRepeatSafe = false;
    try {
      const input: Record<string, unknown> = {};
      for (const key of [
        'startDate',
        'trainingEndDate',
        'probationEndDate',
        'thirdMonthReviewDate',
        'regularizationDate',
        'endDate',
        'birthDate',
        'contactNumber',
        'emergencyContactName',
        'emergencyContactNumber',
        'separationReason',
      ] as const)
        input[key] = draft[key] || null;
      input.employmentType = draft.employmentType || null;
      const setsType = draft.employmentType !== '' && showsTypeDate;
      if (setsType)
        input.employmentTypeEffectiveDate =
          draft.employmentTypeEffectiveDate || shopDate();
      // The server erases a number that is sent empty, so only Remove does that.
      for (const key of changing) if (ids[key]?.trim()) input[key] = ids[key];
      for (const key of removingIds) input[key] = null;
      isRepeatSafe = input.employmentTypeEffectiveDate === undefined;
      let stored: StaffEmploymentDetails;
      try {
        stored = await updateStaffEmployment(member.id, input);
      } catch (problem) {
        if (setsType && !isRefusal(problem)) setTypeInDoubt(true);
        throw problem;
      }
      // The type is stored now, so a repeat does not change it again.
      isRepeatSafe = true;
      setTypeInDoubt(false);
      const keptDate = setsType
        ? otherStoredTypeDate(stored, String(input.employmentTypeEffectiveDate))
        : undefined;
      if (keptDate)
        setKeptTypeDate(
          `The change to ${EMPLOYMENT_TYPE_LABELS[stored.employmentType!]} was already saved with the date ${formatDate(keptDate)}. That date stays.`,
        );
      // The next save compares with this. The fields are not saved yet.
      setDetails({ ...stored, customFields: details.customFields });
      setIds(EMPTY_IDS);
      setRevealed(false);
      setChanging(new Set());
      setRemovingIds(new Set());
      await saveStaffCustomFieldValues(
        member.id,
        details.customFields.map((field) => ({
          definitionId: field.id,
          value: draft[`custom:${field.id}`] ?? '',
        })),
      );
      if (keptDate) setSavedHere(true);
      else onSaved(openRates.current);
    } catch (caught) {
      if (caught instanceof StaffApiError && caught.field) {
        const key = details.customFields.some(
          (field) => field.id === caught.field,
        )
          ? `custom:${caught.field}`
          : caught.field;
        setFieldErrors({ [key]: caught.message });
        focusField(key);
      } else
        setError(
          saveFailure(caught, 'employment details', {
            isPlural: true,
            isRepeatSafe,
            place: `the employment details of ${member.displayName}`,
          }).text,
        );
    } finally {
      setSaving(false);
    }
  }

  /** Rates without a clear answer by now, for a save that ends later. */
  const openRates = useRef<string[]>([]);
  openRates.current = [
    ...new Set([...ratesInDoubt, ...(addingRate ? [addingRate] : [])]),
  ];
  const close = () => (savedHere ? onSaved : onClose)(openRates.current);

  // The message and the button that it names, both in view.
  const rateFormRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ratesInDoubt.length > 0 || ratesError)
      rateFormRef.current?.scrollIntoView?.({ block: 'center' });
  }, [ratesInDoubt, ratesError, readingRates]);

  async function addRate(event: FormEvent) {
    event.preventDefault();
    if (addingRate || readingRates) return;
    const parsed = currencyToCents(rateAmount, 'Rate');
    const refused = {
      date: rateDate ? undefined : 'Choose a start date.',
      amount: parsed.error,
    };
    setRateErrors(refused);
    if (refused.date || refused.amount) {
      focusField(refused.date ? 'rateDate' : 'rateAmount');
      return;
    }
    setAddingRate(rateDate);
    try {
      const saved = await saveStaffCommissionRate(member.id, {
        effectiveFrom: rateDate,
        ratePerBandCents: parsed.cents!,
      });
      setRateAmount('');
      // The server has one rate for each date, so this one is clear now.
      const inDoubt = ratesInDoubt.filter((date) => date !== rateDate);
      setRatesInDoubt(inDoubt);
      if (inDoubt.length > 0 || ratesError) {
        await readRates(`The rate from ${formatDate(rateDate)} is saved. `);
        return;
      }
      setRates((current) =>
        [
          ...current.filter(
            (rate) => rate.effectiveFrom !== saved.effectiveFrom,
          ),
          saved,
        ].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom)),
      );
    } catch (caught) {
      if (isRefusal(caught)) {
        setRateErrors({ amount: 'The commission rate could not be saved.' });
        if (ratesInDoubt.length > 0) await readRates();
      } else {
        setRatesInDoubt((dates) => [...new Set([...dates, rateDate])]);
      }
    } finally {
      setAddingRate('');
    }
  }

  /** Only this list can show whether a save without an answer was stored. */
  async function readRates(saved = '') {
    setReadingRates(true);
    try {
      setRates(await listStaffCommissionRates(member.id));
      setRatesError('');
      setRatesInDoubt([]);
    } catch {
      setRatesError(`${saved}The rates could not be loaded.`);
    } finally {
      setReadingRates(false);
    }
  }

  async function removeRate() {
    if (!rateToRemove) return;
    setRemoving(true);
    setRemoveError('');
    try {
      await deleteStaffCommissionRate(rateToRemove.id);
      setRates((current) =>
        current.filter((item) => item.id !== rateToRemove.id),
      );
      setRateToRemove(null);
    } catch (caught) {
      setRemoveError(
        deleteFailure(
          caught,
          'commission rate',
          `the employment details of ${member.displayName}`,
        ).text,
      );
    } finally {
      setRemoving(false);
    }
  }

  const title = `Employment · ${member.displayName}`;
  if (!details) {
    return (
      <Dialog wide title={title} onClose={() => onClose([])}>
        {error ? (
          <Notice tone="danger" title={error} />
        ) : (
          <Loading label="Loading employment details…" />
        )}
      </Dialog>
    );
  }

  const currentRate = [...rates]
    .filter((rate) => rate.effectiveFrom <= shopDate())
    .at(-1);
  const textField = (
    key: string,
    label: string,
    type = 'date',
    decimal = false,
  ) => (
    <Field
      key={key}
      id={`employment-${key}`}
      label={label}
      error={fieldErrors[key]}
    >
      {(control) => (
        <input
          {...control}
          type={type}
          inputMode={decimal ? 'decimal' : undefined}
          value={draft[key] ?? ''}
          onChange={(event) => change(key, event.target.value)}
        />
      )}
    </Field>
  );
  const choiceField = (
    key: string,
    label: string,
    options: readonly (readonly [value: string, text: string])[],
  ) => (
    <Field
      key={key}
      id={`employment-${key}`}
      label={label}
      error={fieldErrors[key]}
    >
      {(control) => (
        <select
          {...control}
          value={draft[key] ?? ''}
          onChange={(event) => change(key, event.target.value)}
        >
          <option value="">Not set</option>
          {options.map(([value, text]) => (
            <option key={value} value={value}>
              {text}
            </option>
          ))}
        </select>
      )}
    </Field>
  );

  return (
    <Dialog
      wide
      title={title}
      description="Employment, personal details, IDs, custom fields and personal commission."
      busy={saving}
      onClose={close}
      actions={
        <>
          <Button
            onClick={() => {
              if (!saving) close();
            }}
          >
            {savedHere ? 'Close' : 'Cancel'}
          </Button>
          <Button
            kind="primary"
            type="submit"
            form={FORM_ID}
            busy={saving}
            busyText="Saving…"
          >
            Save employment details
          </Button>
        </>
      }
    >
      {error && <Notice tone="danger" title={error} takeFocus />}
      {keptTypeDate && (
        <Notice
          key={String(savedHere)}
          tone="warning"
          title={`${savedHere ? 'The employment details are saved. ' : ''}${keptTypeDate}`}
          takeFocus={savedHere}
        />
      )}
      <form
        className="ui-page-stack"
        id={FORM_ID}
        noValidate
        onSubmit={save}
      >
        <section className="employment-section">
          <h3>Employment</h3>
          <div className="ui-form-grid">
            {choiceField(
              'employmentType',
              'Employment type',
              Object.values(EmploymentType).map((type) => [
                type,
                EMPLOYMENT_TYPE_LABELS[type],
              ]),
            )}
            {showsTypeDate &&
              textField('employmentTypeEffectiveDate', 'Type change date')}
            {textField('startDate', 'Start date')}
            {textField('trainingEndDate', 'End of training')}
            {textField('probationEndDate', 'End of probation')}
            {textField('thirdMonthReviewDate', '3rd month review')}
            {textField('regularizationDate', 'Regularisation')}
            {textField('endDate', 'End date')}
            {choiceField('separationReason', 'Separation reason', [
              [SeparationReason.RESIGNED, 'Resigned'],
              [SeparationReason.TERMINATED, 'Terminated'],
            ])}
          </div>
        </section>
        <section className="employment-section">
          <h3>Personal</h3>
          <div className="ui-form-grid">
            {textField('birthDate', 'Birthday')}
            {textField('contactNumber', 'Contact number', 'text')}
            {textField('emergencyContactName', 'Emergency contact name', 'text')}
            {textField(
              'emergencyContactNumber',
              'Emergency contact number',
              'text',
            )}
          </div>
        </section>
        <section className="employment-section">
          <h3>Government IDs</h3>
          <div className="ui-form-grid">
            {(Object.keys(EMPTY_IDS) as (keyof StaffGovernmentIds)[]).map(
              (key) => (
                <GovernmentIdField
                  key={key}
                  id={`employment-${key}`}
                  label={ID_LABELS[key]}
                  saved={details.governmentIds[key]}
                  isEditing={revealed || changing.has(key)}
                  isRemoved={removingIds.has(key)}
                  value={ids[key] ?? ''}
                  error={fieldErrors[key]}
                  onShow={() => void reveal(key)}
                  onChange={() => startChange(key)}
                  onType={(value) => {
                    setSavedHere(false);
                    setIds((current) => ({ ...current, [key]: value }));
                    setChanging((current) => new Set(current).add(key));
                    setFieldErrors((current) => ({ ...current, [key]: '' }));
                  }}
                  onRemove={(removed) => setIdRemoval(key, removed)}
                />
              ),
            )}
          </div>
        </section>
        {details.customFields.length > 0 && (
          <section className="employment-section">
            <h3>Custom fields</h3>
            <div className="ui-form-grid">
              {details.customFields.map((item) => {
                const key = `custom:${item.id}`;
                if (item.fieldType === StaffCustomFieldType.CHOICE) {
                  const removed =
                    item.value && !item.choices.includes(item.value)
                      ? [[item.value, `${item.value} (removed option)`] as const]
                      : [];
                  return choiceField(key, item.label, [
                    ...removed,
                    ...item.choices.map((choice) => [choice, choice] as const),
                  ]);
                }
                return textField(
                  key,
                  item.label,
                  item.fieldType === StaffCustomFieldType.DATE ? 'date' : 'text',
                  item.fieldType === StaffCustomFieldType.NUMBER,
                );
              })}
            </div>
          </section>
        )}
        <section className="employment-section">
          <h3>Type history</h3>
          {details.typeHistory.length ? (
            <ul>
              {details.typeHistory.map((entry) => (
                <li key={entry.id}>
                  {formatDate(entry.effectiveDate)} ·{' '}
                  {EMPLOYMENT_TYPE_LABELS[entry.employmentType]} · by{' '}
                  {entry.changedBy.displayName || entry.changedBy.username}
                </li>
              ))}
            </ul>
          ) : (
            <p className="staff-window-note">No type changes recorded.</p>
          )}
        </section>
      </form>

      <section className="employment-section">
        <h3>Personal commission</h3>
        <p>
          {!ratesError &&
            `${ratesInDoubt.length > 0 ? 'Last confirmed' : 'Current'} rate: ${
              currentRate
                ? `${formatCommissionRate(currentRate.ratePerBandCents)} per ₱1,000`
                : 'No personal rate'
            }. `}
          Rates are saved on their own.
        </p>
        {!ratesError && (
          <DataTable
            label="Personal commission rates"
            rows={rates}
            rowKey={(rate) => rate.id}
            columns={[
              {
                key: 'date',
                heading: 'Start date',
                cell: (rate) => formatDate(rate.effectiveFrom),
              },
              {
                key: 'rate',
                heading: 'Rate',
                numeric: true,
                cell: (rate) =>
                  `${formatCommissionRate(rate.ratePerBandCents)} per ₱1,000`,
              },
              {
                key: 'actions',
                heading: <span className="sr-only">Actions</span>,
                cell: (rate) => (
                  <div className="ui-row-actions">
                    <Button
                      aria-label={`Remove the rate from ${formatDate(rate.effectiveFrom)}`}
                      busy={addingRate !== '' || readingRates}
                      onClick={() => {
                        setRemoveError('');
                        setRateToRemove(rate);
                      }}
                    >
                      Remove
                    </Button>
                  </div>
                ),
              },
            ]}
          />
        )}
        <div className="employment-rate-area" ref={rateFormRef}>
          {ratesError && (
            <Notice tone="danger" title={ratesError}>
              <div>
                <Button busy={readingRates} onClick={() => void readRates()}>
                  Try again
                </Button>
              </div>
            </Notice>
          )}
          {ratesInDoubt.length > 0 && (
            <Notice
              tone="danger"
              title={`We could not confirm that the rate from ${ratesInDoubt.map(formatDate).join(' or ')} was saved. Tap Add rate again with the same start date: nothing is saved twice.`}
            />
          )}
          <form className="employment-rate-form" noValidate onSubmit={addRate}>
            <Field
              id="employment-rateDate"
              label="Start date"
              error={rateErrors.date}
            >
              {(control) => (
                <input
                  {...control}
                  type="date"
                  value={rateDate}
                  onChange={(event) => {
                    setRateDate(event.target.value);
                    setRateErrors({});
                  }}
                />
              )}
            </Field>
            <Field
              id="employment-rateAmount"
              label="Rate (PHP per ₱1,000)"
              error={rateErrors.amount}
            >
              {(control) => (
                <AmountInput
                  {...control}
                  value={rateAmount}
                  onChange={(event) => {
                    setRateAmount(event.target.value);
                    setRateErrors({});
                  }}
                />
              )}
            </Field>
            <Button type="submit" busy={addingRate !== ''} busyText="Saving…">
              Add rate
            </Button>
          </form>
        </div>
      </section>

      {rateToRemove && (
        <ConfirmDialog
          title="Remove this rate?"
          action="Remove rate"
          busy={removing}
          busyText="Removing…"
          error={removeError}
          onConfirm={() => void removeRate()}
          onClose={() => setRateToRemove(null)}
        >
          <p>
            The {formatCommissionRate(rateToRemove.ratePerBandCents)} per ₱1,000
            rate from {formatDate(rateToRemove.effectiveFrom)} is removed. Saved
            daily records do not change.
          </p>
        </ConfirmDialog>
      )}
    </Dialog>
  );
}
