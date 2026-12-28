import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  JournalSuggestionKind,
  cents,
  type JournalLedgerBalance,
} from '@coffee-shop/shared';
import { SuggestionSettingsDialog } from '../journal/SuggestionSettingsDialog';

const ledger = (
  suggestionKind = JournalSuggestionKind.NONE,
): JournalLedgerBalance => ({
  id: 'gcash',
  name: 'Gcash',
  startDate: '2026-12-01',
  startingBalanceCents: cents(0),
  suggestionKind,
  isBuiltIn: false,
  locationId: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  balanceCents: cents(0),
});

describe('suggestion settings of a ledger without its own rule', () => {
  const user = userEvent.setup();
  const onSaved = vi.fn();
  const onClose = vi.fn();
  const fetchMock = vi.fn<typeof fetch>();
  const online = () =>
    screen.getByRole('radio', { name: /^Suggest from online sales/ });
  const byHand = () => screen.getByRole('radio', { name: /^Type every amount/ });
  const saveButton = () => screen.getByRole('button', { name: 'Save settings' });
  const save = async () => {
    await waitFor(() =>
      expect(saveButton()).not.toHaveAttribute('aria-disabled', 'true'),
    );
    await user.click(saveButton());
  };

  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  const open = (kind?: JournalSuggestionKind) =>
    render(
      <SuggestionSettingsDialog
        ledger={ledger(kind)}
        onClose={onClose}
        onSaved={onSaved}
      />,
    );

  it('shows the saved setting, and says what the suggestion is', async () => {
    open();
    expect(byHand()).toBeChecked();
    expect(online()).toHaveAccessibleName(
      'Suggest from online sales Online sales, plus GCash received, less GCash sent.',
    );
    expect(screen.getByRole('dialog')).toHaveTextContent(
      'Saved deposits do not change.',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    [JournalSuggestionKind.NONE, online, 'ONLINE_SALES'],
    [JournalSuggestionKind.ONLINE_SALES, byHand, 'NONE'],
  ])('switches from %s', async (kind, choice, next) => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify(ledger())));
    open(kind);
    await user.click(choice());
    await save();
    expect(onSaved).toHaveBeenCalledWith('Gcash');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(new URL(String(url)).pathname).toBe(
      '/journal/ledgers/gcash/suggestion',
    );
    expect(init).toMatchObject({
      method: 'PUT',
      body: JSON.stringify({ suggestionKind: next }),
    });
  });

  it('does not save with the second half of a double tap', async () => {
    open();
    await user.click(saveButton());
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('stays open after a lost answer and says that nobody knows', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(ledger())));
    open();
    await user.click(online());
    await save();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'We could not confirm that this was saved. Save again.',
    );
    expect(onSaved).not.toHaveBeenCalled();
    expect(online()).toBeChecked();
    await save();
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('says that a refused change was not saved', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ message: 'x' }), { status: 400 }),
    );
    open();
    await user.click(online());
    await save();
    expect(await screen.findByRole('alert')).toHaveTextContent(/^Not saved/);
  });
});
