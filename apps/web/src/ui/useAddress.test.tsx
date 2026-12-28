import { useLayoutEffect } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { MemoryRouter, NavigationType, useNavigate } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { lateRouter } from './late-router';
import { useAddress } from './useAddress';

function openLate(address: string) {
  const router = lateRouter(address);
  const { result } = renderHook(() => useAddress(), { wrapper: router.LateRouter });
  return {
    ...router,
    change: (changes: Parameters<(typeof result.current)[1]>[0]) =>
      act(() => result.current[1](changes)),
    shown: () => result.current[0].toString(),
  };
}

describe('useAddress', () => {
  it('changes only the names it is given, and removes empty ones', () => {
    const page = openLate('/list?a=1&b=2&c=3');
    page.change({ a: 9, b: '', c: undefined, d: 'new' });
    page.showNext();
    expect(page.shown()).toBe('a=9&d=new');
  });

  it('keeps quick changes when none has been shown yet', () => {
    const page = openLate('/list');
    page.change({ a: 1 });
    page.change({ b: 2 });
    page.change({ c: 3 });
    expect(page.waiting()).toEqual(['?a=1', '?a=1&b=2', '?a=1&b=2&c=3']);
  });

  it('keeps a change that was made before an older one was shown', () => {
    const page = openLate('/list');
    page.change({ a: 1 });
    page.change({ b: 2 });
    page.showNext();
    page.change({ c: 3 });
    expect(page.waiting().at(-1)).toBe('?a=1&b=2&c=3');
  });

  it('keeps the newest value when a choice is made and taken back', () => {
    const page = openLate('/list?a=1');
    page.change({ a: 2 });
    page.change({ a: 1 });
    page.showNext();
    page.change({ b: 2 });
    expect(page.waiting().at(-1)).toBe('?a=1&b=2');
  });

  it('keeps a change made as soon as the page is drawn', () => {
    const { LateRouter, waiting } = lateRouter('/list');
    const { result } = renderHook(
      () => {
        const address = useAddress();
        // Runs after the page is drawn and before the ordinary effects.
        useLayoutEffect(() => address[1]({ a: 1 }), []);
        return address;
      },
      { wrapper: LateRouter },
    );
    act(() => result.current[1]({ b: 2 }));
    expect(waiting().at(-1)).toBe('?a=1&b=2');
  });

  it('starts from the address of a link, also while a change was waiting', () => {
    const page = openLate('/list?a=1');
    page.change({ b: 2 });
    page.showOutside('/list?z=26', NavigationType.Push);
    page.change({ c: 3 });
    expect(page.waiting().at(-1)).toBe('?z=26&c=3');
  });

  it('starts from a link to the address that is already shown', () => {
    const page = openLate('/list?a=1');
    page.change({ b: 2 });
    page.showOutside('/list?a=1', NavigationType.Push);
    page.change({ c: 3 });
    expect(page.waiting().at(-1)).toBe('?a=1&c=3');
  });

  it('changes nothing once its page is gone', () => {
    const router = lateRouter('/list');
    const { result, unmount } = renderHook(() => useAddress(), {
      wrapper: router.LateRouter,
    });
    const [, update] = result.current;
    unmount();
    act(() => update({ a: 1 }));
    expect(router.waiting()).toEqual([]);
  });

  it('changes nothing while another page is on its way', () => {
    const page = openLate('/list');
    // A link was pressed: the browser has moved and the page is still drawn.
    window.history.pushState(null, '', '/other');
    page.change({ a: 1 });
    expect(page.waiting()).toEqual([]);

    window.history.replaceState(null, '', '/');
    page.change({ a: 2 });
    expect(page.waiting()).toEqual(['?a=2']);
  });

  it('starts from an older address of its own after Back', async () => {
    const { result } = renderHook(
      () => ({ address: useAddress(), navigate: useNavigate() }),
      {
        wrapper: ({ children }) => (
          <MemoryRouter initialEntries={['/list']}>{children}</MemoryRouter>
        ),
      },
    );
    const shows = (text: string) =>
      waitFor(() => expect(result.current.address[0].toString()).toBe(text));

    act(() => result.current.address[1]({ a: 1 }));
    await shows('a=1');
    act(() => void result.current.navigate('/list?z=26'));
    await shows('z=26');
    act(() => result.current.address[1]({ y: 25 }));
    await shows('z=26&y=25');

    act(() => void result.current.navigate(-1));
    await shows('a=1');
    act(() => result.current.address[1]({ b: 2 }));
    await shows('a=1&b=2');

    act(() => void result.current.navigate(1));
    await shows('z=26&y=25');
    act(() => result.current.address[1]({ x: 24 }));
    await shows('z=26&y=25&x=24');
  });
});
