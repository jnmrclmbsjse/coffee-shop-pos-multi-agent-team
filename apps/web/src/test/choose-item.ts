import { screen } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { expect } from 'vitest';

/** Types in an item search and picks the one row that starts with `row`. */
export async function chooseItem(
  user: UserEvent,
  field: HTMLElement,
  text: string,
  row = text,
) {
  await user.click(field);
  // Over the old text. Emptying the field first would empty the choice too.
  (field as HTMLInputElement).select();
  await user.keyboard(text);
  const rows = screen
    .getAllByRole('option')
    .filter((option) => option.closest('[role="listbox"]')?.id === field.getAttribute('aria-controls'))
    .filter((option) => option.textContent!.startsWith(row));
  expect(rows).toHaveLength(1);
  await user.click(rows[0]!);
}
