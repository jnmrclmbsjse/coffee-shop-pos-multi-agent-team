import { useState } from 'react';
import { act, createEvent, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Dialog } from './Dialog';
import { Field } from './Field';
import { SearchSelect, type SearchOption, type UnfinishedText } from './SearchSelect';

const OPTIONS: SearchOption[] = [
  { id: 'cup12', label: 'Cup · 12oz', name: 'Cup', detail: '12oz · Cups' },
  { id: 'cup16', label: 'Cup · 16oz', name: 'Cup', detail: '16oz · Cups' },
  { id: 'milk', label: 'Oat milk', name: 'Oat milk', detail: 'Dairy' },
  { id: 'puree', label: 'Purée', name: 'Purée', detail: 'Syrups' },
];

function Example({
  options = OPTIONS,
  start = '',
  onChoose = () => undefined,
  onSubmit = () => undefined,
  isFilter = false,
  readOnly,
}: {
  options?: SearchOption[];
  start?: string;
  onChoose?: (id: string) => void;
  onSubmit?: () => void;
  isFilter?: boolean;
  readOnly?: boolean;
}) {
  const [value, setValue] = useState(start);
  const [text, setText] = useState<UnfinishedText>(null);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <Field label="Item">
        {(control) => (
          <SearchSelect
            readOnly={readOnly}
            onUnfinished={isFilter ? undefined : setText}
            control={control}
            options={options}
            value={value}
            clearLabel="Clear item"
            noMatch="No item matches."
            onChange={(id) => {
              onChoose(id);
              setValue(id);
            }}
          />
        )}
      </Field>
      <p data-testid="chosen">{value}</p>
      <p data-testid="text">{text}</p>
      <button>Save</button>
    </form>
  );
}

const box = () => screen.getByRole('combobox', { name: 'Item' });
const rows = () => screen.queryAllByRole('option').map((row) => row.textContent);
const chosen = () => screen.getByTestId('chosen').textContent;
const text = () => screen.getByTestId('text').textContent;
const spoken = () => document.querySelector('[aria-live]')!;
const popup = () => document.querySelector('.ui-search-popup');
const marked = () => {
  const id = box().getAttribute('aria-activedescendant');
  return id ? document.getElementById(id)!.textContent : null;
};

describe('SearchSelect', () => {
  it('finds and takes an item with the keyboard alone', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<Example onSubmit={onSubmit} />);

    await user.tab();
    expect(box()).toHaveFocus();
    expect(box()).toHaveAttribute('aria-expanded', 'false');
    await user.keyboard('cup');
    expect(box()).toHaveAttribute('aria-expanded', 'true');
    expect(box()).toHaveAttribute(
      'aria-controls',
      screen.getByRole('listbox', { name: 'Item' }).id,
    );
    expect(rows()).toEqual(['Cup12oz · Cups', 'Cup16oz · Cups']);

    // Two match, so Enter must not guess.
    expect(marked()).toBeNull();
    await user.keyboard('{Enter}');
    expect(chosen()).toBe('');
    expect(spoken()).toHaveTextContent(
      '2 matches. Use the arrow keys to choose one.',
    );

    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(marked()).toBe('Cup16oz · Cups');
    await user.keyboard('{ArrowDown}');
    expect(marked()).toBe('Cup12oz · Cups');
    await user.keyboard('{ArrowUp}{Enter}');
    expect(chosen()).toBe('cup16');
    expect(box()).toHaveValue('Cup · 16oz');
    expect(box()).toHaveFocus();
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();

    await user.keyboard('{Enter}');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('marks the only match, for Enter or Tab', async () => {
    const user = userEvent.setup();
    render(<Example />);

    await user.click(box());
    await user.keyboard('MILK oat');
    expect(marked()).toBe('Oat milkDairy');
    await user.tab();
    expect(chosen()).toBe('milk');
    expect(box()).toHaveValue('Oat milk');
  });

  it('takes a tapped row, and keeps the focus and the keyboard', async () => {
    const user = userEvent.setup();
    render(<Example />);

    await user.pointer({ keys: '[TouchA]', target: box() });
    expect(rows()).toHaveLength(4);
    const row = screen.getByRole('option', { name: /Oat milk/ });
    const press = createEvent.mouseDown(row);
    fireEvent(row, press);
    expect(press.defaultPrevented).toBe(true);
    await user.pointer({ keys: '[TouchA]', target: row });

    expect(chosen()).toBe('milk');
    expect(box()).toHaveFocus();
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('finds pasted text, without capitals or accents', async () => {
    const user = userEvent.setup();
    render(<Example />);

    await user.click(box());
    await user.paste('  puree ');
    expect(rows()).toEqual(['PuréeSyrups']);
    await user.keyboard('{Enter}');
    expect(chosen()).toBe('puree');
  });

  it('says when nothing matches, and never chooses the text', async () => {
    const user = userEvent.setup();
    const onChoose = vi.fn();
    render(<Example onChoose={onChoose} />);

    await user.click(box());
    await user.paste('Oat milk, 2 cases');
    expect(rows()).toEqual([]);
    expect(spoken()).toHaveTextContent('No item matches.');
    await user.keyboard('{Enter}');
    await user.tab();

    expect(chosen()).toBe('');
    expect(onChoose).not.toHaveBeenCalled();
    expect(box()).toHaveValue('Oat milk, 2 cases');
  });

  it('says that its text is no item, first while typing and then on leaving', async () => {
    const user = userEvent.setup();
    const onChoose = vi.fn();
    render(<Example start="cup16" onChoose={onChoose} />);
    expect(box()).toHaveValue('Cup · 16oz');

    box().focus();
    await user.keyboard('{End}{Backspace}');
    expect(box()).toHaveValue('Cup · 16o');
    expect(text()).toBe('typing');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(text()).toBe('left');
    expect(box()).toHaveValue('Cup · 16o');

    // The same item again changes nothing, so typed amounts stay.
    await user.click(box());
    await user.click(screen.getByRole('option', { name: /16oz/ }));
    expect(text()).toBe('');
    expect(box()).toHaveValue('Cup · 16oz');
    expect(onChoose).not.toHaveBeenCalled();
  });

  it('puts the exact name first, and marks it only when there is one', async () => {
    const user = userEvent.setup();
    const extra = [
      { id: 'a', label: 'Cup lid', name: 'Cup lid' },
      ...OPTIONS,
      { id: 'b', label: 'Oat milk, barista', name: 'Oat milk, barista' },
      { id: 'c', label: 'Lid', name: 'Lid' },
    ];
    render(<Example options={extra} />);

    await user.click(box());
    await user.keyboard('lid');
    expect(rows()).toEqual(['Lid', 'Cup lid']);
    expect(marked()).toBe('Lid');
    await user.clear(box());
    await user.keyboard('cup');
    expect(rows()[0]).toBe('Cup12oz · Cups');
    expect(marked()).toBeNull();
  });

  it('keeps a second tap away from what is under the list', () => {
    vi.useFakeTimers();
    try {
      render(<Example />);
      fireEvent.click(box());
      const row = screen.getByRole('option', { name: /Oat milk/ });
      fireEvent.click(row);
      expect(chosen()).toBe('milk');
      expect(row).toBeInTheDocument();
      fireEvent.click(screen.getByText('Purée'));
      expect(chosen()).toBe('milk');
      act(() => vi.advanceTimersByTime(500));
      expect(row).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('opens with its own button, and not by focus alone', async () => {
    const user = userEvent.setup();
    render(<Example start="milk" />);

    act(() => box().focus());
    expect(screen.queryByRole('listbox')).toBeNull();
    const open = screen.getByRole('button', { name: 'Show the list' });
    await user.click(open);
    expect(marked()).toBe('Oat milkDairy');
    expect(box()).toHaveFocus();
    await user.click(open);
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('turns off what a browser would fill in or change', () => {
    render(<Example />);
    expect(box()).toHaveAttribute('autocomplete', 'off');
    expect(box()).toHaveAttribute('autocorrect', 'off');
    expect(box()).toHaveAttribute('autocapitalize', 'none');
    expect(box()).toHaveAttribute('spellcheck', 'false');
  });

  it('shows every item again after a choice, with the choice marked', async () => {
    const user = userEvent.setup();
    render(<Example start="milk" />);

    await user.click(box());
    expect(rows()).toHaveLength(4);
    expect(
      screen.getByRole('option', { name: /Oat milk/, selected: true }),
    ).toBeInTheDocument();
    await user.keyboard('cup');
    expect(rows()).toHaveLength(2);
  });

  it('closes with Escape, before the window around it', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <Dialog title="Window" onClose={onClose}>
        <Example start="milk" />
      </Dialog>,
    );

    await user.click(box());
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(chosen()).toBe('milk');
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('can be cleared', async () => {
    const user = userEvent.setup();
    render(<Example start="milk" />);

    await user.click(screen.getByRole('button', { name: 'Clear item' }));
    expect(chosen()).toBe('');
    expect(box()).toHaveValue('');
    expect(box()).toHaveFocus();
    expect(screen.queryByRole('button', { name: 'Clear item' })).toBeNull();
  });

  it('is empty when its item is not offered any more', () => {
    const { rerender } = render(<Example start="milk" />);
    expect(box()).toHaveValue('Oat milk');

    rerender(
      <Example start="milk" options={OPTIONS.filter(({ id }) => id !== 'milk')} />,
    );
    expect(box()).toHaveValue('');
  });

  it('does not change while the form saves', async () => {
    const user = userEvent.setup();
    const onChoose = vi.fn();
    render(<Example start="milk" readOnly onChoose={onChoose} />);

    await user.click(box());
    await user.keyboard('cup{ArrowDown}{Enter}');
    expect(box()).toHaveValue('Oat milk');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(onChoose).not.toHaveBeenCalled();
  });

  it('as a filter, goes back to the item in use when the text is no item', async () => {
    const user = userEvent.setup();
    const onChoose = vi.fn();
    render(<Example start="milk" isFilter onChoose={onChoose} />);

    await user.click(box());
    await user.keyboard('zzz');
    expect(onChoose).not.toHaveBeenCalled();
    await user.tab();
    expect(box()).toHaveValue('Oat milk');

    await user.clear(box());
    expect(onChoose).toHaveBeenLastCalledWith('');
  });

  it('reads out how many items match', async () => {
    const user = userEvent.setup();
    render(<Example />);

    await user.click(box());
    await user.keyboard('cup');
    expect(spoken()).toHaveTextContent('2 matches.');
    await user.keyboard(' 16');
    expect(spoken()).toHaveTextContent('1 match.');
  });

  it('shows how to choose when Enter cannot tell which one', async () => {
    const user = userEvent.setup();
    render(<Example />);
    const hint = () => popup()?.querySelector('p');

    await user.click(box());
    await user.keyboard('cup');
    expect(hint()).toBeNull();
    await user.keyboard('{Enter}');
    expect(hint()).toHaveTextContent('Use the arrow keys to choose one.');
    await user.keyboard(' 16');
    expect(hint()).toBeNull();
  });

  it('takes the hint away when an arrow key marks a row', async () => {
    const user = userEvent.setup();
    render(<Example />);
    await user.click(box());
    await user.keyboard('cup{Enter}');
    expect(popup()).toHaveTextContent('Use the arrow keys');
    await user.keyboard('{ArrowDown}');
    expect(marked()).toBe('Cup12oz · Cups');
    expect(popup()).not.toHaveTextContent('Use the arrow keys');
  });

  it('gives no hint when nothing matches', async () => {
    const user = userEvent.setup();
    render(<Example />);
    await user.click(box());
    await user.keyboard('zz{Enter}');
    expect(popup()).toHaveTextContent(/^No item matches\.$/);
    expect(spoken()).toHaveTextContent(/^No item matches\.$/);
  });

  it('reads the hint out when nothing is typed', async () => {
    const user = userEvent.setup();
    render(<Example />);
    await user.click(box());
    await user.keyboard('{Enter}');
    expect(spoken()).toHaveTextContent(/^Use the arrow keys to choose one\.$/);
  });

  describe('with places', () => {
    afterEach(() => vi.restoreAllMocks());
    const at = (top: number) =>
      vi
        .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
        .mockReturnValue(new DOMRect(0, top, 300, 44));

    it('stays above the field while it closes', () => {
      at(700);
      render(<Example />);
      fireEvent.click(box());
      expect(popup()).toHaveClass('is-above');
      fireEvent.click(screen.getByRole('option', { name: /Oat milk/ }));
      expect(popup()).toHaveClass('is-above', 'is-closing');
    });

    it('is no higher than the room when there is little', () => {
      vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(240);
      at(90);
      render(<Example />);
      fireEvent.click(box());
      expect(popup()).toHaveStyle({ maxHeight: '98px' });
    });

    it('shows the whole choice under a field that cuts it', async () => {
      const width = vi
        .spyOn(HTMLElement.prototype, 'scrollWidth', 'get')
        .mockReturnValue(400);
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(300);
      const user = userEvent.setup();
      const { unmount } = render(<Example start="cup16" />);
      expect(screen.getByText('Cup · 16oz')).toBeInTheDocument();
      await user.type(box(), 'x');
      expect(screen.queryByText('Cup · 16oz')).toBeNull();
      unmount();

      width.mockReturnValue(300);
      render(<Example start="cup16" />);
      expect(screen.queryByText('Cup · 16oz')).toBeNull();
    });
  });
});
