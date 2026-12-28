import { StockLevel } from '@coffee-shop/shared';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LevelChoice } from './LevelChoice';
import { LevelDrawing } from './LevelDrawing';
import { LevelViewSwitch, useLevelView } from './LevelViewSwitch';
import { LevelTargets, StockLevelValue } from './StockLevelValue';
import { STOCK_LEVEL_NAMES } from './stock-levels';

const EXPECTED: [StockLevel, string, string, number][] = [
  [StockLevel.EMPTY, 'Empty', 'Empty', 0],
  [StockLevel.LOW, 'Low', 'Low', 1 / 8],
  [StockLevel.QUARTER, 'Quarter', '¼', 1 / 4],
  [StockLevel.ONE_THIRD, 'One-third', '⅓', 1 / 3],
  [StockLevel.HALF, 'Half', '½', 1 / 2],
  [StockLevel.TWO_THIRDS, 'Two-thirds', '⅔', 2 / 3],
  [StockLevel.THREE_QUARTERS, 'Three-quarters', '¾', 3 / 4],
  [StockLevel.FULL, 'Full', 'Full', 1],
];

/** How much of the container is filled, measured on the drawing. */
function drawnShare(within: Element): number {
  const number = (part: string, name: string) =>
    Number(within.querySelector(`.level-drawing-${part}`)!.getAttribute(name));
  const bottom = number('inside', 'y') + number('inside', 'height');
  expect(number('fill', 'y') + number('fill', 'height')).toBeCloseTo(bottom);
  return number('fill', 'height') / number('inside', 'height');
}

describe('The drawing of a level', () => {
  it.each(EXPECTED)(
    'LevelDrawing_EachLevel_HasItsOwnFillAndName: %s',
    (level, name, _short, share) => {
      const { container } = render(<LevelDrawing level={level} />);

      expect(drawnShare(container)).toBeCloseTo(share);
      expect(STOCK_LEVEL_NAMES[level]).toBe(name);
      expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    },
  );

  it('has a mark at each quarter', () => {
    const { container } = render(<LevelDrawing level={StockLevel.EMPTY} />);
    const inside = container.querySelector('.level-drawing-inside')!;
    const [top, height] = ['y', 'height'].map((name) =>
      Number(inside.getAttribute(name)),
    ) as [number, number];

    const marks = [...container.querySelectorAll('.level-drawing-mark')].map(
      (mark) => (top + height - Number(mark.getAttribute('y1'))) / height,
    );
    expect(marks).toEqual([0.25, 0.5, 0.75]);
  });
});

describe('A level on an owner screen', () => {
  it('OwnerLevel_ShowsDrawingAndWords', () => {
    const { container } = render(
      <StockLevelValue level={StockLevel.THREE_QUARTERS} />,
    );
    expect(screen.getByText('Three-quarters')).toBeVisible();
    expect(drawnShare(container)).toBeCloseTo(3 / 4);
  });

  it('shows no drawing for a level that is not known', () => {
    const { container } = render(<StockLevelValue level={null} />);
    expect(container).toHaveTextContent(/^Unavailable$/);
    expect(container.querySelector('svg')).toBeNull();
  });

  it('shows the target of each kind of day, and none that is not set', () => {
    const target = {
      id: 'normal',
      inventoryItemId: 'syrup',
      parQty: null,
      lowThreshold: null,
      urgentThreshold: null,
    };
    const { container } = render(
      <LevelTargets
        targets={[
          { ...target, dayType: 'NORMAL' as never, parLevel: StockLevel.HALF },
          { ...target, id: 'peak', dayType: 'PEAK' as never, parLevel: null },
        ]}
      />,
    );
    expect(container).toHaveTextContent(/^Target, normal day Half$/);
    expect(container.querySelectorAll('svg')).toHaveLength(1);
  });
});

/** A small count: one switch, two items. */
function Count({ onSave }: { onSave?: (values: unknown) => void }) {
  const [view, setView] = useLevelView();
  const [values, setValues] = useState<Record<string, StockLevel>>({});
  return (
    <>
      <LevelViewSwitch value={view} onChange={setView} />
      {['Syrup', 'Milk'].map((name) => (
        <fieldset key={name}>
          <legend>{name}</legend>
          <LevelChoice
            idPrefix={name}
            view={view}
            value={values[name]}
            onChange={(level) => setValues((all) => ({ ...all, [name]: level }))}
          />
        </fieldset>
      ))}
      <button onClick={() => onSave?.(values)}>Save</button>
    </>
  );
}

const item = (name: string) => within(screen.getByRole('group', { name }));
const viewChoice = (name: string) => screen.getByRole('radio', { name });
/** Where a finger lands: the radio itself is 1 px and takes no tap. */
const tapTarget = (radio: HTMLElement) => (radio as HTMLInputElement).labels![0]!;

describe('Choosing a level in words or pictures', () => {
  const user = userEvent.setup();

  beforeEach(() => {
    window.localStorage.clear();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('starts on words, without drawings', () => {
    const { container } = render(<Count />);
    expect(viewChoice('Words')).toBeChecked();
    expect(container.querySelector('.level-drawing')).toBeNull();
    expect(item('Syrup').getByText('Two-thirds')).toBeInTheDocument();
  });

  it('gives each choice one name, the same in both views', async () => {
    render(<Count />);
    const names = () =>
      item('Syrup')
        .getAllByRole('radio')
        .map((radio) => (radio as HTMLInputElement).labels![0]!)
        .map((label) => {
          const read = label.cloneNode(true) as HTMLElement;
          read.querySelectorAll('[aria-hidden="true"]').forEach((node) => node.remove());
          return read.textContent;
        });
    const expected = EXPECTED.map(([, name]) => name);
    expect(names()).toEqual(expected);

    await user.click(viewChoice('Pictures'));

    expect(names()).toEqual(expected);
    for (const [, name, short] of EXPECTED) {
      expect(item('Syrup').getByRole('radio', { name })).toBeInTheDocument();
      expect(item('Syrup').getByText(short)).toBeInTheDocument();
    }
  });

  it('keeps every answer when the view changes, and saves the same level', async () => {
    const onSave = vi.fn();
    render(<Count onSave={onSave} />);
    await user.click(item('Syrup').getByRole('radio', { name: 'Half' }));
    await user.click(viewChoice('Pictures'));
    expect(item('Syrup').getByRole('radio', { name: 'Half' })).toBeChecked();

    await user.click(item('Milk').getByRole('radio', { name: 'Two-thirds' }));
    await user.click(viewChoice('Words'));
    expect(item('Milk').getByRole('radio', { name: 'Two-thirds' })).toBeChecked();

    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledWith({
      Syrup: StockLevel.HALF,
      Milk: StockLevel.TWO_THIRDS,
    });
  });

  it('saves a level that is chosen directly after the switch', async () => {
    const onSave = vi.fn();
    render(<Count onSave={onSave} />);
    await user.click(viewChoice('Pictures'));
    await user.click(tapTarget(item('Syrup').getByRole('radio', { name: 'Half' })));

    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledWith({ Syrup: StockLevel.HALF });
  });

  it('follows another tab, on every row at once', () => {
    render(<Count />);
    const [syrup, milk] = ['Syrup', 'Milk'].map((name) =>
      screen.getByRole('group', { name }),
    );
    window.localStorage.setItem('ucm.level-view.v1', 'pictures');
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'ucm.level-view.v1' }));
    });

    expect(viewChoice('Pictures')).toBeChecked();
    expect(syrup!.querySelectorAll('.level-drawing')).toHaveLength(8);
    expect(milk!.querySelectorAll('.level-drawing')).toHaveLength(8);
  });

  it('remembers pictures in this browser', async () => {
    const { unmount } = render(<Count />);
    await user.click(viewChoice('Pictures'));
    unmount();

    render(<Count />);
    expect(viewChoice('Pictures')).toBeChecked();
    await user.click(viewChoice('Words'));
    expect(viewChoice('Words')).toBeChecked();
  });

  it('starts on words when the browser holds something else', () => {
    window.localStorage.setItem('ucm.level-view.v1', 'drawings');
    render(<Count />);
    expect(viewChoice('Words')).toBeChecked();
  });

  it('LevelView_StorageBlocked_StartsOnWords', async () => {
    const refuse = () => {
      throw new DOMException('Refused', 'SecurityError');
    };
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(refuse);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(refuse);
    const { unmount } = render(<Count />);
    expect(viewChoice('Words')).toBeChecked();

    await user.click(viewChoice('Pictures'));
    expect(viewChoice('Pictures')).toBeChecked();

    // Another count on the same open page.
    unmount();
    render(<Count />);
    expect(viewChoice('Pictures')).toBeChecked();
    await act(async () => viewChoice('Words').click());
    expect(viewChoice('Words')).toBeChecked();
  });

  it('shows the drawing and the full name to the owner', () => {
    render(
      <fieldset>
        <legend>Peak day</legend>
        <LevelChoice idPrefix="peak" view="both" value={StockLevel.ONE_THIRD} onChange={() => {}} />
      </fieldset>,
    );
    const chosen = item('Peak day').getByRole<HTMLInputElement>('radio', { name: 'One-third' });
    expect(chosen).toBeChecked();
    expect(drawnShare(chosen.labels![0]!)).toBeCloseTo(1 / 3);
    expect(item('Peak day').getByText('One-third')).toBeInTheDocument();
  });

  it('can be locked while the count is saved', () => {
    render(
      <LevelChoice idPrefix="x" view="pictures" value={undefined} disabled onChange={() => {}} />,
    );
    screen.getAllByRole('radio').forEach((radio) => expect(radio).toBeDisabled());
  });
});
