import { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { decimalNumber, NumberField, wholeNumber } from './NumberField';

const WRONG = 'A whole number, please.';

function Page() {
  const [value, setValue] = useState('');
  const [taps, setTaps] = useState(0);
  return (
    <>
      <NumberField
        label="Size (ml)"
        unit="ml"
        value={value}
        problem={(typed) =>
          (wholeNumber(typed) ?? 1) >= 1 ? null : WRONG
        }
        onChange={setValue}
      />
      <button type="button" onClick={() => setTaps(taps + 1)}>
        Tapped {taps}
      </button>
    </>
  );
}

function show() {
  render(<Page />);
  return { user: userEvent.setup(), box: screen.getByLabelText('Size (ml)') };
}

const afterTimers = () =>
  act(() => new Promise((done) => setTimeout(done)));

describe('decimalNumber', () => {
  it.each([
    ['4.5', 4.5],
    [' 18 ', 18],
    ['.5', 0.5],
    ['4.', 4],
    ['', null],
    ['4,5', Number.NaN],
    ['1e2', Number.NaN],
    ['-4', Number.NaN],
    ['.', Number.NaN],
  ])('reads "%s" as %s', (typed, number) => {
    expect(decimalNumber(typed)).toBe(number);
  });
});

describe('NumberField', () => {
  it('takes 4.5 with decimals, and says at once that 4,5 is wrong', async () => {
    function Decimals() {
      const [value, setValue] = useState('');
      return (
        <NumberField
          label="Shot (g)"
          decimals
          value={value}
          problem={(typed) => (Number.isNaN(decimalNumber(typed)) ? WRONG : null)}
          onChange={setValue}
        />
      );
    }
    render(<Decimals />);
    const user = userEvent.setup();
    const box = screen.getByLabelText('Shot (g)');
    expect(box).toHaveAttribute('inputmode', 'decimal');
    for (const letter of '4.5') {
      await user.type(box, letter);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    }
    await user.clear(box);
    await user.type(box, '4,5');
    expect(screen.getByRole('alert')).toHaveTextContent(WRONG);
  });

  it('keeps a typed letter out, and leaves the number as it was', async () => {
    const { user, box } = show();
    await user.type(box, '7a5é0m');
    expect(box).toHaveValue('750');
    expect(box).not.toBeInvalid();
    expect(box).toHaveAttribute('inputmode', 'numeric');
  });

  it.each(['1.5', '-5', '½'])('keeps %s and says at once it is wrong', async (typed) => {
    const { user, box } = show();
    await user.type(box, typed);
    expect(box).toHaveValue(typed);
    expect(box).toHaveFocus();
    expect(screen.getByRole('alert')).toHaveTextContent(WRONG);
  });

  it('keeps a paste as it is and says at once it is wrong', async () => {
    const { user, box } = show();
    await user.click(box);
    await user.paste('750 ml');
    expect(box).toHaveValue('750 ml');
    expect(screen.getByRole('alert')).toHaveTextContent(WRONG);
  });

  it('waits with 1,00 until the person leaves the box', async () => {
    const { user, box } = show();
    await user.click(box);
    for (const letter of '1,000') {
      await user.keyboard(letter);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    }
    await user.keyboard('{Backspace}');
    await user.tab();
    expect(await screen.findByRole('alert')).toHaveTextContent(WRONG);

    // It stays until the number is right.
    await user.type(box, '{Backspace}');
    expect(screen.getByRole('alert')).toBeInTheDocument();
    await user.type(box, '00');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('says nothing about an empty box', async () => {
    const { user, box } = show();
    await user.click(box);
    await user.tab();
    await afterTimers();
    expect(box).not.toBeInvalid();
  });

  it.each([
    ['1,000', '{Backspace}', '1,00'],
    ['', '0', '0'],
  ])('waits again after "%s" was right', async (first, keys, half) => {
    const { user, box } = show();
    await user.click(box);
    if (first) await user.keyboard(first);
    await user.tab();
    await afterTimers();

    await user.type(box, keys);
    expect(box).toHaveValue(half);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await user.tab();
    expect(await screen.findByRole('alert')).toHaveTextContent(WRONG);
  });

  it('waits for the click when the finger is already up', async () => {
    const { box } = show();
    fireEvent.change(box, { target: { value: '0' } });
    fireEvent.pointerDown(document.body);
    fireEvent.pointerUp(document.body);
    fireEvent.blur(box);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent(WRONG);
  });

  it('shows the message after the tap that left the box', async () => {
    const { user, box } = show();
    await user.type(box, '0');
    const button = screen.getByRole('button');
    await user.pointer({ keys: '[MouseLeft>]', target: button });
    // The page has not moved yet, so the tap still lands on its button.
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await user.pointer({ keys: '[/MouseLeft]', target: button });
    expect(button).toHaveTextContent('Tapped 1');
    expect(await screen.findByRole('alert')).toHaveTextContent(WRONG);
  });

  it('reads the unit exactly once', () => {
    const { box } = show();
    expect(box).toHaveAccessibleName('Size (ml)');
    expect(box).not.toHaveAccessibleDescription();
  });
});

describe('wholeNumber', () => {
  it.each([
    ['', null],
    ['  ', null],
    ['1000', 1000],
    ['1,000', 1000],
    [' 1,000,000 ', 1_000_000],
    ['0', 0],
    ['1,00', Number.NaN],
    ['1 000', Number.NaN],
    ['1.5', Number.NaN],
    ['750 ml', Number.NaN],
  ])('reads "%s"', (typed, number) => {
    expect(wholeNumber(typed)).toBe(number);
  });
});
