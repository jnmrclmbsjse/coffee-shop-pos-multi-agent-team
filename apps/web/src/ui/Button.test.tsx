import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Button } from './Button';

describe('Button with a busy text', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const pass = (ms: number) => act(() => vi.advanceTimersByTime(ms));
  const said = () =>
    Array.from(document.querySelectorAll('[aria-live]'))
      .map((one) => one.textContent)
      .filter(Boolean);
  const form = (busy: boolean) => (
    <>
      <Button busy={busy} busyText="Saving…">
        Save product
      </Button>
      <Button busy={busy} busyText="Saving…">
        Save product
      </Button>
    </>
  );

  it('SlowSave_ShowsTheTextAndKeepsTheNameAndTheLabelInPlace', () => {
    const { rerender } = render(form(false));
    rerender(form(true));
    pass(299);
    expect(screen.queryByText('Saving…')).toBeNull();
    pass(1);

    const buttons = screen.getAllByRole('button', { name: 'Save product' });
    expect(buttons).toHaveLength(2);
    for (const button of buttons) {
      expect(button.querySelector('.ui-button-busy')).toHaveTextContent('Saving…');
      expect(button.querySelector('.ui-button-label')).toHaveTextContent('Save product');
    }

    rerender(form(false));
    expect(screen.queryByText('Saving…')).toBeNull();
  });

  it('SlowSave_WithTwoButtons_IsReadOutOnceEachTime', () => {
    const { rerender, unmount } = render(form(false));
    for (let save = 0; save < 2; save += 1) {
      rerender(form(true));
      pass(300);
      expect(said()).toEqual(['Saving…']);
      rerender(form(false));
      expect(said()).toEqual([]);
    }
    rerender(form(true));
    pass(300);
    unmount();

    const next = render(form(false));
    next.rerender(form(true));
    pass(300);
    expect(said()).toEqual(['Saving…']);
  });

  it('ShortSave_ShowsNothing', () => {
    const { rerender } = render(form(true));
    pass(200);
    rerender(form(false));
    pass(1_000);
    expect(screen.queryByText('Saving…')).toBeNull();
    expect(said()).toEqual([]);
  });
});
