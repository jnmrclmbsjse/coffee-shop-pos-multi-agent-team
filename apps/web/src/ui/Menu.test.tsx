import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { Menu } from './Menu';

function setup() {
  const onFirst = vi.fn();
  render(
    <Menu
      label="More actions for Mara"
      items={[
        { label: 'First', onSelect: onFirst },
        { label: 'Second', note: 'Not now' },
        { label: 'Third', onSelect: vi.fn() },
      ]}
    />,
  );
  return { onFirst, button: screen.getByRole('button') };
}

it('Menu_WhenOpened_MovesWithTheArrowKeys', async () => {
  const user = userEvent.setup();
  const { button } = setup();
  await user.click(button);
  const [first, second, third] = screen.getAllByRole('menuitem');
  expect(first).toHaveFocus();
  await user.keyboard('{ArrowDown}');
  expect(second).toHaveFocus();
  await user.keyboard('{End}');
  expect(third).toHaveFocus();
  await user.keyboard('{ArrowDown}');
  expect(first).toHaveFocus();
});

it('Menu_WhenAnItemIsChosen_GivesFocusBackAndRunsIt', async () => {
  const user = userEvent.setup();
  const { button, onFirst } = setup();
  await user.click(button);
  await user.click(screen.getByRole('menuitem', { name: 'First' }));
  expect(onFirst).toHaveBeenCalledTimes(1);
  expect(button).toHaveFocus();
  expect(screen.queryByRole('menu')).not.toBeInTheDocument();
});

it('Menu_WhenThePageStillScrolls_StaysOpen', async () => {
  const user = userEvent.setup();
  const { button } = setup();
  await user.click(button);
  fireEvent.scroll(window);
  expect(screen.getByRole('menu')).toBeInTheDocument();
  await user.click(document.body);
  expect(screen.queryByRole('menu')).not.toBeInTheDocument();
});
