import type {
  JournalLedgerBalance,
  UpdateJournalSuggestionInput,
} from '@coffee-shop/shared';
import { sessionFetch } from '../auth/session-fetch';
import { JournalApiError } from '../journal/api';

export async function updateJournalSuggestion(
  ledgerId: string,
  input: UpdateJournalSuggestionInput,
): Promise<JournalLedgerBalance> {
  const response = await sessionFetch(
    `/journal/ledgers/${encodeURIComponent(ledgerId)}/suggestion`,
    {
      method: 'PUT',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(input),
    },
    { isRepeatSafe: true },
  );
  // Only the status is used: the server's words are not written for the owner.
  if (!response.ok) throw new JournalApiError(response.status, []);
  return (await response.json()) as JournalLedgerBalance;
}
