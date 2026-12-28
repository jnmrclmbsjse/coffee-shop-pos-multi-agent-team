import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { ChoiceGroup } from './ChoiceGroup';

it('ChoiceGroup_WithAnError_TiesItToEveryChoiceAndReportsTheAnswer', async () => {
  const onChange = vi.fn();
  render(
    <ChoiceGroup
      name="size"
      legend="Size"
      choices={[
        { value: 'small', label: 'Small', help: 'For one' },
        { value: 'large', label: 'Large' },
      ]}
      value=""
      required
      error="Choose a size."
      onChange={onChange}
    />,
  );

  const group = screen.getByRole('group', { name: /^Size/ });
  expect(group).toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent('Choose a size.');
  for (const choice of screen.getAllByRole('radio')) {
    expect(choice).toBeRequired();
    expect(choice).toBeInvalid();
    expect(choice).toHaveAccessibleDescription('Choose a size.');
  }

  await userEvent.click(screen.getByRole('radio', { name: 'Large' }));
  expect(onChange).toHaveBeenCalledWith('large');
});
