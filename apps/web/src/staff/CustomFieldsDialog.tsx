import {
  StaffCustomFieldType,
  type StaffCustomFieldDefinition,
} from '@coffee-shop/shared';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { saveFailure } from '../saving/save-failure';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Field } from '../ui/Field';
import { Notice } from '../ui/Notice';
import { SAVING_WARNING, useLeaveWarning } from '../ui/use-leave-warning';
import {
  createStaffCustomField,
  listStaffCustomFields,
  reorderStaffCustomFields,
  updateStaffCustomField,
} from './api';

type FieldDraft = {
  label: string;
  fieldType: StaffCustomFieldType;
  choices: string;
};

const emptyDraft = (): FieldDraft => ({
  label: '',
  fieldType: StaffCustomFieldType.TEXT,
  choices: '',
});

/** The button that opens this window. A reload closes it. */
const FIELDS = 'Employment fields';

export function CustomFieldsDialog({ onClose }: { onClose: () => void }) {
  const [fields, setFields] = useState<StaffCustomFieldDefinition[]>([]);
  const [draft, setDraft] = useState<FieldDraft>(emptyDraft);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<{
    label?: string;
    choices?: string;
  }>({});
  const [saving, setSaving] = useState(false);
  useLeaveWarning(saving, SAVING_WARNING);
  const labelRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void listStaffCustomFields(true)
      .then(setFields)
      .catch(() => setError('Employment fields could not be loaded.'));
  }, []);

  function edit(field: StaffCustomFieldDefinition) {
    setEditingId(field.id);
    setDraft({
      label: field.label,
      fieldType: field.fieldType,
      choices: field.choices.join('\n'),
    });
    setError('');
    setFieldErrors({});
    labelRef.current?.focus();
  }

  function resetForm() {
    setEditingId(null);
    setDraft(emptyDraft());
    setError('');
    setFieldErrors({});
    labelRef.current?.focus();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const isChoice = draft.fieldType === StaffCustomFieldType.CHOICE;
    const refused = {
      label: draft.label.trim() ? undefined : 'Enter a label.',
      choices:
        isChoice && !draft.choices.trim()
          ? 'Enter at least one option.'
          : undefined,
    };
    setFieldErrors(refused);
    if (refused.label || refused.choices) {
      document
        .getElementById(`staff-field-${refused.label ? 'label' : 'choices'}`)
        ?.focus();
      return;
    }
    setSaving(true);
    setError('');
    const input = {
      label: draft.label,
      fieldType: draft.fieldType,
      choices:
        draft.fieldType === StaffCustomFieldType.CHOICE
          ? draft.choices.split('\n')
          : undefined,
    };
    try {
      const saved = editingId
        ? await updateStaffCustomField(editingId, input)
        : await createStaffCustomField(input);
      setFields((current) =>
        editingId
          ? current.map((field) => (field.id === saved.id ? saved : field))
          : [...current, saved],
      );
      resetForm();
    } catch (caught) {
      setError(saveFailure(caught, 'field', { place: FIELDS }).text);
    } finally {
      setSaving(false);
    }
  }

  async function move(index: number, delta: number) {
    const next = [...fields];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target]!, next[index]!];
    setFields(next);
    try {
      await reorderStaffCustomFields(next.map((field) => field.id));
    } catch (caught) {
      setFields(fields);
      setError(
        saveFailure(caught, 'new field order', {
          refused: 'The field order could not be saved.',
          place: FIELDS,
        }).text,
      );
    }
  }

  async function toggleArchive(field: StaffCustomFieldDefinition) {
    try {
      const saved = await updateStaffCustomField(field.id, {
        isArchived: !field.isArchived,
      });
      setFields((current) =>
        current.map((item) => (item.id === saved.id ? saved : item)),
      );
    } catch (caught) {
      setError(
        saveFailure(caught, 'field', {
          refused: 'The field could not be updated.',
          place: FIELDS,
        }).text,
      );
    }
  }

  const editing = fields.find((field) => field.id === editingId);
  return (
    <Dialog
      wide
      title="Employment fields"
      description="Define extra fields shown for every staff member."
      busy={saving}
      initialFocusRef={labelRef}
      onClose={onClose}
      onSubmit={submit}
      actions={
        <>
          {editingId ? (
            <Button onClick={resetForm}>Cancel edit</Button>
          ) : (
            <Button onClick={onClose}>Done</Button>
          )}
          <Button
            kind="primary"
            type="submit"
            busy={saving}
            busyText="Saving…"
          >
            {editingId ? 'Save field' : 'Add field'}
          </Button>
        </>
      }
    >
      {error && <Notice tone="danger" title={error} takeFocus />}

      {fields.length > 0 && (
        <ul className="staff-field-list">
          {fields.map((field, index) => (
            <li key={field.id}>
              <div>
                <strong>{field.label}</strong>
                <small>{field.fieldType.toLowerCase()}</small>
                {field.isArchived && <Badge>Archived</Badge>}
              </div>
              <div className="ui-actions">
                <Button
                  onClick={() => void move(index, -1)}
                  disabled={index === 0}
                  aria-label={`Move ${field.label} up`}
                >
                  Up
                </Button>
                <Button
                  onClick={() => void move(index, 1)}
                  disabled={index === fields.length - 1}
                  aria-label={`Move ${field.label} down`}
                >
                  Down
                </Button>
                <Button
                  aria-label={`Edit ${field.label}`}
                  onClick={() => edit(field)}
                >
                  Edit
                </Button>
                <Button
                  aria-label={`${field.isArchived ? 'Restore' : 'Archive'} ${field.label}`}
                  onClick={() => void toggleArchive(field)}
                >
                  {field.isArchived ? 'Restore' : 'Archive'}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <h3 className="staff-window-heading">
        {editingId ? 'Edit field' : 'Add field'}
      </h3>
      <div className="ui-form-grid">
        <Field
          id="staff-field-label"
          label="Label"
          required
          error={fieldErrors.label}
        >
          {(control) => (
            <input
              {...control}
              ref={labelRef}
              maxLength={60}
              value={draft.label}
              onChange={(event) => {
                setDraft((current) => ({ ...current, label: event.target.value }));
                setFieldErrors((current) => ({ ...current, label: undefined }));
              }}
            />
          )}
        </Field>
        <Field
          label="Type"
          help={editing?.hasValues && 'Type is locked after values are saved.'}
        >
          {(control) => (
            <select
              {...control}
              value={draft.fieldType}
              disabled={Boolean(editing?.hasValues)}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  fieldType: event.target.value as StaffCustomFieldType,
                }))
              }
            >
              {Object.values(StaffCustomFieldType).map((value) => (
                <option key={value} value={value}>
                  {value.toLowerCase()}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
      {draft.fieldType === StaffCustomFieldType.CHOICE && (
        <Field
          id="staff-field-choices"
          label="Options, one per line"
          required
          error={fieldErrors.choices}
        >
          {(control) => (
            <textarea
              {...control}
              rows={4}
              value={draft.choices}
              onChange={(event) => {
                setDraft((current) => ({
                  ...current,
                  choices: event.target.value,
                }));
                setFieldErrors((current) => ({ ...current, choices: undefined }));
              }}
            />
          )}
        </Field>
      )}
    </Dialog>
  );
}
