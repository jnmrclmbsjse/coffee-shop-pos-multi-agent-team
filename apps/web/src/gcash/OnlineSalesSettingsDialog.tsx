import {
  JournalSuggestionKind,
  type JournalLedgerBalance,
} from '@coffee-shop/shared';
import { useState, type FormEvent } from 'react';
import { JournalApiError } from '../journal/api';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { ChoiceCards } from './ChoiceCards';
import { LateButton } from './LateButton';
import { updateJournalSuggestion } from './api';

type Choice = JournalSuggestionKind.NONE | JournalSuggestionKind.ONLINE_SALES;

const CHOICES: ReadonlyArray<{ value: Choice; label: string; text: string }> = [
  {
    value: JournalSuggestionKind.NONE,
    label: 'Type every amount',
    text: 'Nothing is suggested.',
  },
  {
    value: JournalSuggestionKind.ONLINE_SALES,
    label: 'Suggest from online sales',
    text: 'Online sales, plus GCash received, less GCash sent.',
  },
];

/** For a ledger without a rule of its own. Rent and Chair keep theirs. */
export function OnlineSalesSettingsDialog({
  ledger,
  onClose,
  onSaved,
}: {
  ledger: JournalLedgerBalance;
  onClose: () => void;
  onSaved: (ledgerName: string) => void;
}) {
  const [kind, setKind] = useState<Choice>(
    ledger.suggestionKind === JournalSuggestionKind.ONLINE_SALES
      ? JournalSuggestionKind.ONLINE_SALES
      : JournalSuggestionKind.NONE,
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      await updateJournalSuggestion(ledger.id, { suggestionKind: kind });
      onSaved(ledger.name);
    } catch (failure) {
      setSaving(false);
      setError(
        failure instanceof JournalApiError && failure.status < 500
          ? 'Not saved. Reload the page, then try again.'
          : 'We could not confirm that this was saved. Save again.',
      );
    }
  }

  return (
    <Dialog
      title="Suggestion settings"
      description={`How amounts are suggested for ${ledger.name}. Saved deposits do not change.`}
      onClose={onClose}
      onSubmit={save}
      busy={saving}
      actions={
        <>
          <Button onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <LateButton kind="primary" type="submit" busy={saving}>
            {saving ? 'Saving…' : 'Save settings'}
          </LateButton>
        </>
      }
    >
      <ChoiceCards
        legend="Amounts for days without a deposit"
        choices={CHOICES}
        value={kind}
        onChange={(next) => {
          setKind(next);
          setError('');
        }}
        disabled={saving}
        wide
      />
      <p className="gcash-dialog-message" role="alert">
        {error}
      </p>
    </Dialog>
  );
}
