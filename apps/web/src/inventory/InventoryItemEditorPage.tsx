import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import {
  atMostPieces,
  CountMethod,
  DayType,
  guideSizes,
  isMeasure,
  MAX_STOCK_COUNT,
  StockLevel,
  type InventoryItem,
} from '@coffee-shop/shared';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  deleteFailure,
  isRefusal,
  saveFailure,
} from '../saving/save-failure';
import { Button, buttonClass } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Field, focusFirstError } from '../ui/Field';
import { Icon } from '../ui/Icon';
import { Loading, Notice } from '../ui/Notice';
import { NumberField, wholeNumber } from '../ui/NumberField';
import { PageHeader } from '../ui/PageHeader';
import { Panel } from '../ui/Panel';
import { SwitchSetting } from '../ui/Switch';
import { withArrivalNotice } from '../ui/use-arrival-notice';
import {
  DELETING_WARNING,
  SAVING_WARNING,
  useLeaveWarning,
} from '../ui/use-leave-warning';
import { useMounted } from '../ui/use-mounted';
import { useWayBack } from '../ui/use-list-place';
import { WordField } from '../ui/WordField';
import {
  createInventoryItem,
  deleteInventoryItem,
  getInventoryItem,
  InventoryApiError,
  listStockCategories,
  saveParLevel,
  updateInventoryItem,
  type InventoryItemInput,
  type ParLevelInput,
} from './api';
import { unitWord } from './delivery-words';
import { choiceOf, isSameWord, UNIT_WORDS } from './item-words';
import { ItemSizeFields } from './ItemSizeFields';
import { LevelChoice } from './LevelChoice';
import { useItemSizes } from './use-item-sizes';
import './inventory.css';

interface ParDraft {
  parQty: string;
  parLevel: string;
  lowThreshold: string;
  urgentThreshold: string;
}

interface ItemDraft {
  categoryId: string;
  name: string;
  unit: string;
  /** "Another word…" is chosen in the list of units. */
  unitIsOwn: boolean;
  size: string;
  countMethod: CountMethod;
  critical: boolean;
  reconciled: boolean;
  active: boolean;
  suggestAtClosing: boolean;
  normal: ParDraft;
  peak: ParDraft;
}

interface FormErrors {
  summary?: string;
  categoryId?: string;
  name?: string;
  unit?: string;
  normal?: Partial<Record<keyof ParDraft, string>>;
  peak?: Partial<Record<keyof ParDraft, string>>;
}

const EMPTY_PAR: ParDraft = {
  parQty: '0',
  parLevel: '',
  lowThreshold: '',
  urgentThreshold: '',
};

const STOCK_LEVELS = new Set<string>(Object.values(StockLevel));

const EMPTY_ITEM: ItemDraft = {
  categoryId: '',
  name: '',
  unit: 'pcs',
  unitIsOwn: false,
  size: '',
  countMethod: CountMethod.QUANTITY,
  critical: false,
  reconciled: false,
  active: true,
  suggestAtClosing: true,
  normal: { ...EMPTY_PAR },
  peak: { ...EMPTY_PAR },
};

function parFromItem(item: InventoryItem, dayType: DayType): ParDraft {
  const par = item.parLevels.find((level) => level.dayType === dayType);
  return par
      ? {
        parQty: par.parQty === null ? '' : String(par.parQty),
        parLevel: par.parLevel ?? '',
        lowThreshold: par.lowThreshold === null ? '' : String(par.lowThreshold),
        urgentThreshold:
          par.urgentThreshold === null ? '' : String(par.urgentThreshold),
      }
    : { ...EMPTY_PAR };
}

function draftFromItem(item: InventoryItem): ItemDraft {
  return {
    categoryId: item.categoryId,
    name: item.name,
    unit: item.unit,
    unitIsOwn: choiceOf(UNIT_WORDS, item.unit) === undefined,
    size: item.size ?? '',
    countMethod: item.countMethod,
    critical: item.critical,
    reconciled: item.reconciled,
    active: item.active,
    // An older API has no such setting.
    suggestAtClosing: item.suggestAtClosing ?? true,
    normal: parFromItem(item, DayType.NORMAL),
    peak: parFromItem(item, DayType.PEAK),
  };
}

/** What a par box alone can be wrong about. */
function parProblem(name: string, value: string): string | null {
  const amount = wholeNumber(value);
  if (Number.isNaN(amount)) return `${name} must be a whole number, 0 or more.`;
  return (amount ?? 0) > MAX_STOCK_COUNT ? atMostPieces(name) : null;
}

export function validateParDraft(
  draft: ParDraft,
  label: string,
  countMethod: CountMethod,
): { input?: ParLevelInput; errors: Partial<Record<keyof ParDraft, string>> } {
  const errors: Partial<Record<keyof ParDraft, string>> = {};

  if (countMethod === CountMethod.LEVEL) {
    if (!STOCK_LEVELS.has(draft.parLevel)) {
      errors.parLevel = `Choose a level for ${label}.`;
      return { errors };
    }
    return {
      input: { parLevel: draft.parLevel as StockLevel },
      errors,
    };
  }

  const [parQty, lowThreshold, urgentThreshold] = [
    draft.parQty,
    draft.lowThreshold,
    draft.urgentThreshold,
  ].map((typed) => {
    const amount = wholeNumber(typed);
    return Number.isNaN(amount) ? null : amount;
  }) as [number | null, number | null, number | null];

  if (parQty === null) {
    errors.parQty = `${label} par must be a whole number, 0 or more.`;
  }
  if (draft.lowThreshold.trim() !== '' && lowThreshold === null) {
    errors.lowThreshold = `${label} Low must be a whole number, 0 or more.`;
  }
  if (draft.urgentThreshold.trim() !== '' && urgentThreshold === null) {
    errors.urgentThreshold = `${label} Urgent must be a whole number, 0 or more.`;
  }
  if (urgentThreshold !== null && draft.lowThreshold.trim() === '') {
    errors.urgentThreshold = `Enter ${label} Low before adding Urgent.`;
  }
  if (
    parQty !== null &&
    lowThreshold !== null &&
    lowThreshold > parQty
  ) {
    errors.lowThreshold = `${label} Low must be less than or equal to Par.`;
  }
  if (
    lowThreshold !== null &&
    urgentThreshold !== null &&
    urgentThreshold > lowThreshold
  ) {
    errors.urgentThreshold = `${label} Urgent must be less than or equal to Low.`;
  }
  // Low and Urgent are never more than Par.
  if (parQty !== null && parQty > MAX_STOCK_COUNT) {
    errors.parQty = atMostPieces(`${label} par`);
  }

  return Object.keys(errors).length > 0
    ? { errors }
    : {
        input: {
          parQty: parQty!,
          lowThreshold,
          urgentThreshold,
        },
        errors,
      };
}

export function InventoryItemEditorPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const list = useWayBack('/inventory');
  const isEditing = Boolean(id);
  const [categories, setCategories] = useState<
    Awaited<ReturnType<typeof listStockCategories>>
  >([]);
  const [original, setOriginal] = useState<InventoryItem | null>(null);
  /** The form is about this new item already. Its address follows a moment later. */
  const justCreatedId = useRef<string | null>(null);
  const [draft, setDraft] = useState<ItemDraft>(EMPTY_ITEM);
  const [errors, setErrors] = useState<FormErrors>({});
  const [pageError, setPageError] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [countMethodSwitched, setCountMethodSwitched] = useState(false);
  const sizes = useItemSizes();
  const validationRef = useRef<HTMLDivElement>(null);
  const mounted = useMounted();

  useEffect(() => {
    const createdId = justCreatedId.current;
    justCreatedId.current = null;
    if (id && id === createdId) {
      document.title = `Edit ${original?.name} · UCM Coffee Studio`;
      return;
    }
    let active = true;
    setLoading(true);
    Promise.all([
      listStockCategories(),
      id ? getInventoryItem(id) : Promise.resolve(null),
    ])
      .then(([categoryResult, item]) => {
        if (!active) return;
        setCategories(categoryResult);
        sizes.load(item);
        if (item) {
          setOriginal(item);
          setDraft(draftFromItem(item));
          setCountMethodSwitched(false);
          document.title = `Edit ${item.name} · UCM Coffee Studio`;
        } else {
          setDraft(EMPTY_ITEM);
          setCountMethodSwitched(false);
          document.title = 'Add stock item · UCM Coffee Studio';
        }
      })
      .catch(() => {
        if (active) {
          setPageError(
            'The stock item editor could not be loaded. Return to Inventory and try again.',
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [id]);

  const saved = original ? draftFromItem(original) : EMPTY_ITEM;
  useLeaveWarning(
    saving ||
      deleting ||
      (!loading &&
        (sizes.changed || JSON.stringify(draft) !== JSON.stringify(saved))),
    deleting
      ? DELETING_WARNING
      : saving
        ? SAVING_WARNING
        : 'Leave this stock item without saving? Your changes will be lost.',
  );

  function setField<K extends keyof ItemDraft>(key: K, value: ItemDraft[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: undefined, summary: undefined }));
    setPageError('');
  }

  function setParField(
    day: 'normal' | 'peak',
    field: keyof ParDraft,
    value: string,
  ) {
    setDraft((current) => ({
      ...current,
      [day]: { ...current[day], [field]: value },
    }));
    setErrors((current) => ({
      ...current,
      [day]: { ...current[day], [field]: undefined },
      summary: undefined,
    }));
  }

  function setCountMethod(countMethod: CountMethod) {
    if (countMethod !== draft.countMethod) setCountMethodSwitched(true);
    setField('countMethod', countMethod);
  }

  function validate(form: HTMLFormElement): {
    item: InventoryItemInput;
    normal: ParLevelInput;
    peak: ParLevelInput;
  } | null {
    const nextErrors: FormErrors = {};
    const name = draft.name.trim();
    const unit = draft.unit.trim();
    if (!draft.categoryId) nextErrors.categoryId = 'Choose a stock category.';
    if (!name) nextErrors.name = 'Enter a stock item name.';
    if (!unit) nextErrors.unit = 'Enter the unit used when counting this item.';
    if (draft.reconciled && draft.countMethod !== CountMethod.QUANTITY) {
      nextErrors.summary =
        'Reconciled items must use Quantity as their count method.';
    }

    const normal = validateParDraft(draft.normal, 'Normal day', draft.countMethod);
    const peak = validateParDraft(draft.peak, 'Peak day', draft.countMethod);
    if (Object.keys(normal.errors).length > 0) nextErrors.normal = normal.errors;
    if (Object.keys(peak.errors).length > 0) nextErrors.peak = peak.errors;
    const sizeInput = sizes.validate(draft);

    if (
      nextErrors.categoryId ||
      nextErrors.name ||
      nextErrors.unit ||
      nextErrors.summary ||
      nextErrors.normal ||
      nextErrors.peak ||
      !sizeInput
    ) {
      nextErrors.summary ??=
        'Check the marked fields before saving.';
      setErrors(nextErrors);
      requestAnimationFrame(() => {
        validationRef.current?.focus();
        focusFirstError(form);
      });
      return null;
    }

    setErrors({});
    return {
      item: {
        categoryId: draft.categoryId,
        name,
        unit,
        size: draft.size.trim() || null,
        countMethod: draft.countMethod,
        critical: draft.critical,
        reconciled: draft.reconciled,
        active: draft.active,
        // Only a change is sent: an older API refuses the field.
        ...(draft.suggestAtClosing !== saved.suggestAtClosing && {
          suggestAtClosing: draft.suggestAtClosing,
        }),
        ...sizeInput,
      },
      normal: normal.input!,
      peak: peak.input!,
    };
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const input = validate(event.currentTarget);
    if (!input) return;

    const itemId = id ?? justCreatedId.current;
    setSaving(true);
    setPageError('');
    try {
      const saved = itemId
        ? await updateInventoryItem(itemId, input.item)
        : await createInventoryItem(input.item);
      const parResults = await Promise.allSettled([
        saveParLevel(saved.id, DayType.NORMAL, input.normal),
        saveParLevel(saved.id, DayType.PEAK, input.peak),
      ]);
      const dayKeys = ['normal', 'peak'] as const;
      const parErrors: Pick<FormErrors, 'normal' | 'peak'> = {};
      const unconfirmed: string[] = [];
      parResults.forEach((result, index) => {
        if (result.status === 'fulfilled') return;
        const day = dayKeys[index]!;
        const label = day === 'normal' ? 'Normal day' : 'Peak day';
        const error = result.reason;
        if (!isRefusal(error)) {
          unconfirmed.push(label);
          return;
        }
        const quantityField =
          error instanceof InventoryApiError &&
          (error.field === 'lowThreshold' || error.field === 'urgentThreshold')
            ? error.field
            : 'parQty';
        const field =
          draft.countMethod === CountMethod.LEVEL ? 'parLevel' : quantityField;
        const reason = saveFailure(error, 'par setting').text;
        parErrors[day] = { [field]: `${label}: ${reason}` };
      });
      const isRefused = Boolean(parErrors.normal || parErrors.peak);
      if (isRefused || unconfirmed.length > 0) {
        if (!mounted.current) return;
        if (!id) {
          // Saving again, or a reload, is then about the stored item.
          setOriginal(saved);
          justCreatedId.current = saved.id;
          navigate(`/inventory/items/${saved.id}/edit`, { replace: true });
        }
        if (unconfirmed.length > 0) {
          setPageError(
            `The item is saved. We could not confirm its ${unconfirmed.join(' and ')} par ${unconfirmed.length > 1 ? 'settings' : 'setting'}. ` +
              `Tap Save stock item again: ${itemId ? 'nothing is saved twice' : 'the item will not be added twice'}.`,
          );
        }
        if (isRefused) {
          setErrors({
            ...parErrors,
            summary: 'Check the marked fields before saving.',
          });
        }
        setSaving(false);
        requestAnimationFrame(() => validationRef.current?.focus());
        return;
      }
      if (!mounted.current) return;
      // The form stays locked: it is still on screen until the list shows.
      // A new item may not match the search, so it shows in the whole list.
      const notice = withArrivalNotice(`${saved.name} was saved.`);
      navigate(id ? list.to : '/inventory', {
        replace: true,
        state: id ? { ...list.state, ...notice } : notice,
      });
    } catch (error) {
      setPageError(
        saveFailure(error, 'stock item', { place: 'the Inventory list' }).text,
      );
      setSaving(false);
      requestAnimationFrame(() => validationRef.current?.focus());
    }
  }

  async function removeItem() {
    if (!id || deleting) return;
    setDeleting(true);
    setDeleteError('');
    setPageError('');
    try {
      await deleteInventoryItem(id);
      if (!mounted.current) return;
      navigate(list.to, {
        replace: true,
        state: {
          ...list.state,
          ...withArrivalNotice(
            `${original?.name ?? 'The stock item'} was deleted.`,
          ),
        },
      });
    } catch (error) {
      setDeleteError(
        deleteFailure(error, 'stock item', 'the Inventory list').text,
      );
    } finally {
      setDeleting(false);
    }
  }

  // Never for a cup or lid: staff must count those without knowing.
  const canBeSuggested =
    !draft.reconciled && guideSizes(sizes.values(draft)) !== null;

  if (loading) {
    return (
      <main className="ui-page">
        <Loading label="Loading stock item editor…" />
      </main>
    );
  }

  return (
    <main className="ui-page">
      <PageHeader
        title={
          isEditing
            ? `Edit ${original?.name ?? 'stock item'}`
            : 'Add stock item'
        }
        help="Define how the item is counted and when it needs attention."
        actions={
          <div className="ui-actions">
            <Link className={buttonClass()} {...list}>
              Cancel
            </Link>
            <Button
              kind="primary"
              type="submit"
              form="inventory-item-form"
              busy={saving}
              busyText="Saving…"
              disabled={Boolean(pageError && !original && isEditing)}
            >
              Save stock item
            </Button>
          </div>
        }
      />

      {(pageError || errors.summary) && (
        <div ref={validationRef} tabIndex={-1}>
          {pageError && <Notice tone="danger" title={pageError} />}
          {errors.summary && <Notice tone="danger" title={errors.summary} />}
        </div>
      )}

      <form
        className="ui-page-stack"
        id="inventory-item-form"
        noValidate
        // What is typed during a save would be lost without a word.
        inert={saving}
        onSubmit={submit}
      >
        <Panel
          title="Item details"
          help="Category, name, and unit are required."
        >
          <div className="ui-panel-body">
            <div className="ui-form-grid">
              <Field
                id="inventory-item-category"
                label="Category"
                required
                error={errors.categoryId}
              >
                {(control) => (
                  <select
                    {...control}
                    value={draft.categoryId}
                    onChange={(event) =>
                      setField('categoryId', event.target.value)
                    }
                  >
                    <option value="">Choose a category</option>
                    {categories.map((category) => (
                      <option key={category.id} value={category.id}>
                        {category.name}
                        {category.active ? '' : ' (Inactive)'}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <Field
                id="inventory-item-name"
                label="Item name"
                required
                error={errors.name}
              >
                {(control) => (
                  <input
                    {...control}
                    value={draft.name}
                    onChange={(event) => setField('name', event.target.value)}
                  />
                )}
              </Field>
              <WordField
                id="inventory-item-unit"
                label="Unit"
                ownWordLabel="Your word for the unit"
                required
                help={
                  draft.countMethod === CountMethod.LEVEL
                    ? 'Staff see this word under the item name. Beside the storage number they see the pack name.'
                    : 'The word staff see beside the number.'
                }
                note={unitNote(draft.unit, original?.unit)}
                error={errors.unit}
                words={UNIT_WORDS}
                chosen={choiceOf(UNIT_WORDS, draft.unit) ?? ''}
                value={draft.unit}
                isOwnWord={draft.unitIsOwn}
                onChange={(unit, unitIsOwn) => {
                  setField('unit', unit);
                  setField('unitIsOwn', unitIsOwn);
                }}
              />
              <Field
                id="inventory-item-size"
                label="Size"
                help="Shown beside the name, for example 16oz. The app does not calculate with it."
              >
                {(control) => (
                  <input
                    {...control}
                    value={draft.size}
                    onChange={(event) => setField('size', event.target.value)}
                  />
                )}
              </Field>
            </div>
            <fieldset className="inventory-count-method">
              <legend>Count method</legend>
              <label>
                <input
                  type="radio"
                  name="count-method"
                  checked={draft.countMethod === CountMethod.QUANTITY}
                  onChange={() => setCountMethod(CountMethod.QUANTITY)}
                />
                <span>
                  <strong>Quantity</strong>
                  <small>
                    Staff enter a number. For cups, straws and cartons.
                  </small>
                </span>
              </label>
              <label className={draft.reconciled ? 'is-disabled' : ''}>
                <input
                  type="radio"
                  name="count-method"
                  checked={draft.countMethod === CountMethod.LEVEL}
                  disabled={draft.reconciled}
                  onChange={() => setCountMethod(CountMethod.LEVEL)}
                />
                <span>
                  <strong>Level</strong>
                  <small>
                    Staff choose how full the open one is. For syrups, sauces
                    and powders.
                  </small>
                </span>
              </label>
              {draft.reconciled && (
                <p>Reconciled items always use Quantity.</p>
              )}
              {countMethodSwitched && !draft.reconciled && (
                <p className="inventory-count-method-notice" role="status">
                  {draft.countMethod ===
                  (original?.countMethod ?? EMPTY_ITEM.countMethod)
                    ? `Not saved yet. The ${draft.countMethod === CountMethod.QUANTITY ? 'quantity' : 'level'} entries from before the method change are restored.`
                    : `Not saved yet. No ${draft.countMethod === CountMethod.LEVEL ? 'quantity' : 'level'} values were converted. Switching back restores the entries from before this change.`}
                </p>
              )}
            </fieldset>
          </div>
        </Panel>

        <Panel
          title="Sizes and storage"
          help="With these, the app can add storage to the counter. Without them, the Buy list often cannot tell what to buy."
        >
          <div className="ui-panel-body">
            <ItemSizeFields sizes={sizes} item={draft} />
          </div>
        </Panel>

        <Panel
          title="Item settings"
          help="These change when you save the stock item."
        >
          <div className="ui-panel-body ui-settings">
            <SwitchSetting
              title="Reconciled"
              help="For cups and lids. The app compares the count with what was sold."
              checked={draft.reconciled}
              onChange={(checked) => {
                setDraft((current) => ({
                  ...current,
                  reconciled: checked,
                  countMethod: checked
                    ? CountMethod.QUANTITY
                    : current.countMethod,
                }));
                if (checked && draft.countMethod === CountMethod.LEVEL) {
                  setCountMethodSwitched(true);
                }
                setErrors((current) => ({ ...current, summary: undefined }));
              }}
            />
            {canBeSuggested && (
              <SwitchSetting
                title="Show a suggestion at closing"
                help="Staff see what should be left and check it. Switch it off until the recipe is right."
                checked={draft.suggestAtClosing}
                onChange={(checked) => setField('suggestAtClosing', checked)}
              />
            )}
            <SwitchSetting
              title="Critical"
              help="Include in critical-item filters."
              checked={draft.critical}
              onChange={(checked) => setField('critical', checked)}
            />
            <SwitchSetting
              title="Active"
              help="Available for current inventory setup."
              checked={draft.active}
              onChange={(checked) => setField('active', checked)}
            />
          </div>
        </Panel>

        <Panel
          title="Par levels"
          help={`Set independent targets for normal and peak days.${draft.countMethod === CountMethod.QUANTITY ? ' Zero is valid.' : ''}`}
        >
          <div className="ui-panel-body par-level-grid">
            {(['normal', 'peak'] as const).map((day) => {
              const title = day === 'normal' ? 'Normal day' : 'Peak day';
              return draft.countMethod === CountMethod.LEVEL ? (
                <LevelParFields
                  key={day}
                  idPrefix={day}
                  title={title}
                  value={draft[day].parLevel}
                  error={errors[day]?.parLevel}
                  onChange={(value) => setParField(day, 'parLevel', value)}
                />
              ) : (
                <ParFields
                  key={day}
                  idPrefix={day}
                  title={title}
                  draft={draft[day]}
                  unit={unitWord(draft.unit.trim())}
                  errors={errors[day]}
                  onChange={(field, value) => setParField(day, field, value)}
                />
              );
            })}
          </div>
        </Panel>

        {isEditing && (
          <Panel
            title="Delete stock item"
            help="Items used as a Cup or Lid cannot be deleted."
            actions={
              <Button
                kind="danger"
                onClick={() => {
                  setDeleteError('');
                  setConfirmingDelete(true);
                }}
              >
                <Icon name="trash" />
                Delete stock item
              </Button>
            }
          />
        )}
      </form>

      {confirmingDelete && (
        <ConfirmDialog
          title={`Delete ${original?.name ?? 'this stock item'}?`}
          action="Delete stock item"
          busy={deleting}
          error={deleteError}
          onConfirm={() => void removeItem()}
          onClose={() => setConfirmingDelete(false)}
        >
          <p>The item and its par levels are deleted. This cannot be undone.</p>
        </ConfirmDialog>
      )}
    </main>
  );
}

/** What the owner should know about the unit he chose. */
function unitNote(unit: string, savedUnit: string | undefined) {
  const isOther =
    savedUnit !== undefined && unit.trim() !== '' && !isSameWord(unit, savedUnit);
  if (!isMeasure(unit) && !isOther) return null;
  const readsOldAmountsAnew =
    isOther && (isMeasure(unit) || isMeasure(savedUnit));
  return (
    <>
      {isMeasure(unit) && (
        <p className="item-unit-note is-warning">
          This is a measure, not a thing staff can count. Choose ml or g at
          &quot;Measured in&quot;. Here, choose a word such as bottle, bag or
          container.
        </p>
      )}
      {readsOldAmountsAnew && (
        <p className="item-unit-note is-warning">
          Old deliveries and wastage can then be read as {unitWord(unit)}, not{' '}
          {unitWord(savedUnit)}: 500 {unitWord(savedUnit)} become 500{' '}
          {unitWord(unit)}. Check them on the Deliveries page before you save.
        </p>
      )}
      {isOther && !readsOldAmountsAnew && (
        <p className="item-unit-note">
          Old deliveries and wastage of this item can show the new word too.
          Their numbers do not change.
        </p>
      )}
    </>
  );
}

function LevelParFields({
  idPrefix,
  title,
  value,
  error,
  onChange,
}: {
  idPrefix: string;
  title: string;
  value: string;
  error?: string;
  onChange: (value: StockLevel) => void;
}) {
  const hintId = `${idPrefix}-level-hint`;
  const errorId = `${idPrefix}-level-error`;
  return (
    <fieldset
      className={`par-level-group par-level-group--level${error ? ' is-invalid' : ''}`}
      aria-invalid={Boolean(error)}
      aria-describedby={`${hintId}${error ? ` ${errorId}` : ''}`}
    >
      <legend>{title}</legend>
      <p className="level-scale-hint" id={hintId}>
        Choose one target from Empty to Full.
      </p>
      <LevelChoice
        idPrefix={`${idPrefix}-level`}
        view="both"
        value={value}
        onChange={onChange}
      />
      {error && (
        <p className="ui-field-error" id={errorId} role="alert">
          {error}
        </p>
      )}
    </fieldset>
  );
}

function ParFields({
  idPrefix,
  title,
  draft,
  unit,
  errors = {},
  onChange,
}: {
  idPrefix: string;
  title: string;
  draft: ParDraft;
  unit: string;
  errors?: Partial<Record<keyof ParDraft, string>>;
  onChange: (field: keyof ParDraft, value: string) => void;
}) {
  const field = (
    name: 'parQty' | 'lowThreshold' | 'urgentThreshold',
    id: string,
    label: string,
    nameInMessage: string,
  ) => (
    <NumberField
      id={`${idPrefix}-${id}`}
      label={label}
      required={name === 'parQty'}
      error={errors[name]}
      placeholder={name === 'parQty' ? undefined : 'Optional'}
      value={draft[name]}
      problem={(value) => parProblem(`${title} ${nameInMessage}`, value)}
      onChange={(value) => onChange(name, value)}
    />
  );
  return (
    <fieldset className="par-level-group">
      <legend>{unit ? `${title} (${unit})` : title}</legend>
      {field('parQty', 'par', 'Par quantity', 'par')}
      {field('lowThreshold', 'low', 'Low threshold', 'Low')}
      {field('urgentThreshold', 'urgent', 'Urgent threshold', 'Urgent')}
    </fieldset>
  );
}
