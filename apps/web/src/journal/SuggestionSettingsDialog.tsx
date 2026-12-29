import {
  JournalSuggestionKind,
  type JournalLedgerBalance,
  type JournalSuggestionRate,
  type UpdateJournalSuggestionRateInput,
} from '@coffee-shop/shared';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { OnlineSalesSettingsDialog } from '../gcash/OnlineSalesSettingsDialog';
import { saveFailure, type SaveFailure } from '../saving/save-failure';
import { AmountInput } from '../ui/AmountInput';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Field } from '../ui/Field';
import { Loading, Notice } from '../ui/Notice';
import { SAVING_WARNING, useLeaveWarning } from '../ui/use-leave-warning';
import {
  getJournalSuggestionRate,
  updateJournalSuggestionRate,
} from './api';
import {
  amountForInput,
  basisPointsForInput,
  currencyToCents,
  percentToBasisPoints,
} from './domain';

type RateDraft = {
  rentPercent: string;
  chairAmount: string;
  chairThreshold: string;
};

type RateErrors = Partial<Record<keyof RateDraft, string>>;

const EMPTY_DRAFT: RateDraft = {
  rentPercent: '',
  chairAmount: '',
  chairThreshold: '',
};

function draftFromRate(rate: JournalSuggestionRate | null): RateDraft {
  if (!rate) return EMPTY_DRAFT;
  return {
    rentPercent:
      rate.rentPercentBasisPoints === null
        ? ''
        : basisPointsForInput(rate.rentPercentBasisPoints),
    chairAmount:
      rate.chairAmountCents === null ? '' : amountForInput(rate.chairAmountCents),
    chairThreshold:
      rate.chairThresholdCents === null
        ? ''
        : amountForInput(rate.chairThresholdCents),
  };
}

type SettingsProps = {
  ledger: JournalLedgerBalance;
  onClose: () => void;
  onSaved: (ledgerName: string) => void;
};

export function SuggestionSettingsDialog(props: SettingsProps) {
  const kind = props.ledger.suggestionKind;
  return kind === JournalSuggestionKind.NONE ||
    kind === JournalSuggestionKind.ONLINE_SALES ? (
    <OnlineSalesSettingsDialog {...props} />
  ) : (
    <RateSettingsDialog {...props} />
  );
}

/**
 * The rate of a Rent or Chair ledger. There is deliberately no effective-date
 * field: the server stamps the current calendar date and backdating is not
 * available (ADR 0018 §4). The Rent rounding rule is fixed and is explained as
 * text, never rendered as a control.
 */
function RateSettingsDialog({ ledger, onClose, onSaved }: SettingsProps) {
  const isRent =
    ledger.suggestionKind === JournalSuggestionKind.RENT_PERCENT_OF_ROUNDED_GROSS;
  const [draft, setDraft] = useState<RateDraft>(EMPTY_DRAFT);
  const [errors, setErrors] = useState<RateErrors>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [formError, setFormError] = useState<SaveFailure | null>(null);
  const [saving, setSaving] = useState(false);
  useLeaveWarning(saving, SAVING_WARNING);
  const firstFieldRef = useRef<HTMLInputElement>(null);

  // The field is not there until the settings have loaded.
  useEffect(() => {
    if (!loading) firstFieldRef.current?.focus();
  }, [loading]);

  useEffect(() => {
    let current = true;
    setLoading(true);
    setLoadError('');
    void getJournalSuggestionRate(ledger.id)
      .then((rate) => {
        if (!current) return;
        setDraft(draftFromRate(rate));
      })
      .catch(() => {
        if (current) {
          setLoadError(
            'The current suggestion settings could not be loaded. Close this dialog and try again.',
          );
        }
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [ledger.id]);

  function change(field: keyof RateDraft, value: string) {
    setDraft((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
    setFormError(null);
  }

  function validate(): { errors: RateErrors; input?: UpdateJournalSuggestionRateInput } {
    const nextErrors: RateErrors = {};
    if (isRent) {
      const percent = percentToBasisPoints(draft.rentPercent);
      if (percent.error) {
        nextErrors.rentPercent = percent.error;
        return { errors: nextErrors };
      }
      return {
        errors: nextErrors,
        input: { rentPercentBasisPoints: percent.basisPoints },
      };
    }

    const amount = currencyToCents(draft.chairAmount, 'Chair amount', {
      allowZero: true,
    });
    if (amount.error) nextErrors.chairAmount = amount.error;
    const threshold = currencyToCents(
      draft.chairThreshold,
      'Chair gross threshold',
      { allowZero: true },
    );
    if (threshold.error) nextErrors.chairThreshold = threshold.error;
    if (Object.keys(nextErrors).length) return { errors: nextErrors };

    return {
      errors: nextErrors,
      input: {
        chairAmountCents: amount.cents,
        chairThresholdCents: threshold.cents,
      },
    };
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading || loadError) return;
    const { errors: nextErrors, input } = validate();
    if (!input) {
      setErrors(nextErrors);
      const first = (['rentPercent', 'chairAmount', 'chairThreshold'] as const).find(
        (field) => nextErrors[field],
      );
      document.getElementById(`journal-rate-${first}`)?.focus();
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      await updateJournalSuggestionRate(ledger.id, input);
      onSaved(ledger.name);
    } catch (error) {
      setFormError(
        saveFailure(error, 'settings', {
          isPlural: true,
          place: 'Suggestion settings',
        }),
      );
      setSaving(false);
    }
  }

  const amountField = (
    field: keyof RateDraft,
    label: string,
    help: string,
    unit?: '%',
  ) => (
    <Field
      id={`journal-rate-${field}`}
      label={label}
      required
      help={help}
      error={errors[field]}
    >
      {(control) => (
        <AmountInput
          {...control}
          ref={field === 'chairThreshold' ? undefined : firstFieldRef}
          unit={unit}
          value={draft[field]}
          onChange={(event) => change(field, event.target.value)}
        />
      )}
    </Field>
  );

  return (
    <Dialog
      title="Suggestion settings"
      description={`${ledger.name} ledger`}
      busy={saving}
      onClose={onClose}
      onSubmit={save}
      actions={
        <>
          <Button
            onClick={() => {
              if (!saving) onClose();
            }}
          >
            Cancel
          </Button>
          <Button
            kind="primary"
            type="submit"
            busy={saving}
            busyText="Saving…"
            disabled={loading || Boolean(loadError)}
          >
            Save settings
          </Button>
        </>
      }
    >
      {loadError && (
        <Notice tone="danger" title="Settings could not be loaded">
          <p>{loadError}</p>
        </Notice>
      )}
      {formError && (
        <Notice tone="danger" title={formError.title}>
          <p>{formError.text}</p>
        </Notice>
      )}
      <p>
        Changes apply to business days on or after the calendar date of the
        change. Settings cannot be backdated, so earlier business days keep the
        suggestion that was in force on the day itself.
      </p>
      {loading ? (
        <Loading label="Loading the current settings…" />
      ) : isRent ? (
        amountField(
          'rentPercent',
          'Rent percentage',
          'Up to 2 decimal places, from 0% to 100%. The Rent rounding rule is fixed and is not a setting.',
          '%',
        )
      ) : (
        <div className="ui-form-grid">
          {amountField(
            'chairAmount',
            'Chair amount',
            'Suggested on a day whose gross reaches the threshold.',
          )}
          {amountField(
            'chairThreshold',
            'Chair gross threshold',
            'A day below this gross suggests ₱0.00, which is still a real suggestion.',
          )}
        </div>
      )}
    </Dialog>
  );
}
