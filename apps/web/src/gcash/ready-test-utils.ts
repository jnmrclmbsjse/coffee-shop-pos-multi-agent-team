import { act, screen } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { expect } from 'vitest';

/**
 * Taps a choice of a form that may have just opened: it takes none for half a
 * second (`useReady`, `useSingleTap`). The timer here starts after the one of
 * the form, so it also ends after it on a slow computer.
 */
export async function tapChoice(user: UserEvent, name: RegExp | string) {
  await user.click(await screen.findByRole('radio', { name }));
  const choice = () => screen.getByRole<HTMLInputElement>('radio', { name });
  if (!choice().checked) {
    await act(() => new Promise<void>((done) => void setTimeout(done, 500)));
    await user.click(choice());
  }
  expect(choice()).toBeChecked();
}
