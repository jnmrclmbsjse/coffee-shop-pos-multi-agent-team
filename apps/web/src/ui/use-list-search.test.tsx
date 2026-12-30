import { act, fireEvent, render, screen } from '@testing-library/react';
import { NavigationType } from 'react-router-dom';
import { expect, it } from 'vitest';
import { lateRouter } from './late-router';
import { useAddress } from './useAddress';
import { useListSearch } from './use-list-search';

function SearchField() {
  const search = useListSearch(useAddress());
  return <input aria-label="Search" {...search.field} />;
}

function open(address: string) {
  const router = lateRouter(address);
  render(<SearchField />, { wrapper: router.LateRouter });
  const field = screen.getByLabelText<HTMLInputElement>('Search');
  /** As a keyboard does: it adds to what the field shows. */
  const press = (letter: string) =>
    fireEvent.change(field, { target: { value: field.value + letter } });
  return { ...router, field, press };
}

it('ListSearch_WhenTheAddressIsLate_KeepsEveryLetter', () => {
  const { field, press, waiting } = open('/list');
  act(() => field.focus());
  for (const letter of 'cup') press(letter);
  expect(field).toHaveValue('cup');
  expect(waiting()).toEqual(['?search=c', '?search=cu', '?search=cup']);
});

it('ListSearch_WhenALinkOpensTheListWhileTyping_FollowsTheLink', () => {
  const { field, press, showOutside } = open('/list?search=lid');
  act(() => field.focus());
  press('s');
  showOutside('/list', NavigationType.Push);
  expect(field).toHaveValue('');
});
