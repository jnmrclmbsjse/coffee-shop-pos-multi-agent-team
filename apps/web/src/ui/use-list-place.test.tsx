import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter, Link, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useListPlace, useWayBack } from './use-list-place';

/** jsdom has no layout, so the page is as long as the test says. */
const scrollTo = vi.fn((_x: number, y: number) => {
  Object.defineProperty(window, 'scrollY', { value: y, configurable: true });
});
/** What stands above the table, such as a notice. */
let aboveTable: number;
let finishLoading: () => void;
let rows: string[];

function List({ ready }: { ready: boolean }) {
  const visit = useListPlace(ready);
  return (
    <main>
      <table>
        <tbody>
          {ready &&
            rows.map((row) => (
              <tr key={row}>
                <td>
                  <Link to={`/list/${row}`} state={visit}>
                    {row}
                  </Link>
                </td>
              </tr>
            ))}
        </tbody>
      </table>
    </main>
  );
}

function Editor() {
  const navigate = useNavigate();
  const list = useWayBack('/list');
  return (
    <main>
      <Link {...list}>Cancel</Link>
      <button
        type="button"
        onClick={() => navigate(list.to, { replace: true, state: list.state })}
      >
        Save
      </button>
    </main>
  );
}

function App({ ready }: { ready: boolean }) {
  return (
    <BrowserRouter>
      <Link to="/list">Menu</Link>
      <Routes>
        <Route path="/list" element={<List ready={ready} />} />
        <Route path="/list/:id" element={<Editor />} />
      </Routes>
    </BrowserRouter>
  );
}

const scrollBy = (y: number) => {
  scrollTo(0, y);
  scrollTo.mockClear();
  window.dispatchEvent(new Event('scroll'));
};
const frame = () =>
  act(
    () =>
      new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
  );

/** Opens a row far down the list, and leaves the list to load on the way back. */
async function openRowFarDown() {
  const user = userEvent.setup();
  const { rerender } = render(<App ready />);
  await user.click(screen.getByText('Menu'));
  scrollBy(500);
  await user.click(screen.getByText('two'));
  rerender(<App ready={false} />);
  finishLoading = () => rerender(<App ready />);
  return user;
}

beforeEach(() => {
  rows = ['one', 'two', 'three'];
  aboveTable = 0;
  vi.spyOn(HTMLTableElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => ({ top: aboveTable - window.scrollY }) as DOMRect,
  );
  vi.stubGlobal('scrollTo', scrollTo);
  scrollTo(0, 0);
  scrollTo.mockClear();
  window.history.pushState(null, '', '/list');
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.pushState(null, '', '/');
});

describe('the place in a list', () => {
  it.each(['Cancel', 'Save', 'Back'])(
    'ListPlace_After%s_ReturnsOnceTheListIsLoaded',
    async (leave) => {
      const user = await openRowFarDown();
      if (leave === 'Back') act(() => window.history.back());
      else await user.click(screen.getByText(leave));
      await waitFor(() => expect(screen.getByRole('table')).toBeInTheDocument());
      await frame();
      // The browser itself keeps the place on the way Back.
      if (leave === 'Back') expect(scrollTo).not.toHaveBeenCalled();
      else expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 0);
      finishLoading();
      await waitFor(() => expect(scrollTo).toHaveBeenCalledWith(0, 500));
      expect(screen.getByText('two')).toHaveFocus();
    },
  );

  it('ListPlace_AfterAMenuLink_IsTheTop', async () => {
    const user = await openRowFarDown();
    await user.click(screen.getByText('Menu'));
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 0);
    finishLoading();
    await frame();
    expect(scrollTo).toHaveBeenCalledOnce();
    expect(screen.getByText('two')).not.toHaveFocus();
  });

  it.each([
    ['scrolls', new WheelEvent('wheel', { deltaY: 40 })],
    ['taps', new Event('pointerdown')],
    ['types', new KeyboardEvent('keydown', { key: 'a' })],
  ])('ListPlace_WhenThePerson%sFirst_StaysPut', async (_, action) => {
    const user = await openRowFarDown();
    await user.click(screen.getByText('Cancel'));
    scrollTo.mockClear();
    window.dispatchEvent(action);
    finishLoading();
    await frame();
    expect(scrollTo).not.toHaveBeenCalled();
    expect(document.body).toHaveFocus();
  });

  it('ListPlace_SavedFarDownTheEditor_ReturnsToTheTopOfTheList', async () => {
    const user = userEvent.setup();
    render(<App ready />);
    await user.click(screen.getByText('Menu'));
    await user.click(screen.getByText('one'));
    scrollBy(900);
    await user.click(screen.getByText('Save'));
    await waitFor(() => expect(screen.getByText('one')).toHaveFocus());
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 0);
  });

  it('ListPlace_WithANewNoticeAboveTheTable_KeepsTheRowsInPlace', async () => {
    const user = await openRowFarDown();
    await user.click(screen.getByText('Save'));
    aboveTable = 60;
    finishLoading();
    await waitFor(() => expect(scrollTo).toHaveBeenLastCalledWith(0, 560));
  });

  it('ListPlace_AfterASidewaysSwipe_StillReturns', async () => {
    const user = await openRowFarDown();
    await user.click(screen.getByText('Cancel'));
    window.dispatchEvent(new WheelEvent('wheel', { deltaX: 40, deltaY: 2 }));
    finishLoading();
    await waitFor(() => expect(scrollTo).toHaveBeenLastCalledWith(0, 500));
  });

  it('ListPlace_ScrolledByTheNextAddress_IsNotForgotten', async () => {
    const user = userEvent.setup();
    render(<App ready />);
    await user.click(screen.getByText('Menu'));
    scrollBy(500);
    const list = window.history.state as { key: string };
    // The next page has its address before the list is gone from the screen.
    window.history.replaceState({ key: 'next' }, '');
    scrollBy(120);
    window.history.replaceState(list, '');
    act(() => window.history.back());
    await waitFor(() => expect(window.history.state).not.toEqual(list));
    await frame();
    act(() => window.history.forward());
    await waitFor(() => expect(scrollTo).toHaveBeenLastCalledWith(0, 500));
  });

  it('ListPlace_WhenTheRowIsGone_StillReturns', async () => {
    const user = await openRowFarDown();
    await user.click(screen.getByText('Save'));
    rows = ['one', 'three'];
    finishLoading();
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith(0, 500));
    expect(document.body).toHaveFocus();
  });
});
