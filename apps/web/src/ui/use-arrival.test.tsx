import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  BrowserRouter,
  Link,
  MemoryRouter,
  NavigationType,
  Router,
  useNavigate,
} from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Panel } from './Panel';
import { useAddress } from './useAddress';
import { useArrival } from './use-arrival';

function Page({ ready }: { ready: boolean }) {
  const [, update] = useAddress();
  const navigate = useNavigate();
  return (
    <>
      <Panel title="Sales" headingRef={useArrival('sales', ready)} />
      <Panel title="Gaps" headingRef={useArrival('gaps', ready)} />
      <button onClick={() => update({ date: '2026-12-26' })}>Other date</button>
      <button onClick={() => navigate(-1)}>Back</button>
      <Link to="/report#gaps">Gaps again</Link>
      <Link to="/report#sales">Sales part</Link>
    </>
  );
}

const pageAt = (address: string, ready: boolean) => (
  <MemoryRouter initialEntries={[address]}>
    <Page ready={ready} />
  </MemoryRouter>
);

describe('useArrival', () => {
  const scrolledTo: Element[] = [];

  beforeEach(() => {
    scrolledTo.length = 0;
    window.history.replaceState(null, '', '/');
    Element.prototype.scrollIntoView = vi.fn(function (this: Element) {
      scrolledTo.push(this);
    });
  });
  afterEach(() => {
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  });

  const heading = (name: string) => screen.getByRole('heading', { name });
  const press = (name: string) =>
    userEvent.click(screen.getByRole('button', { name }));

  it('Arrival_AfterDataLoads_HappensOnce', async () => {
    const { rerender } = render(pageAt('/report#gaps', false));
    expect(scrolledTo).toEqual([]);
    expect(document.body).toHaveFocus();

    rerender(pageAt('/report#gaps', true));
    expect(scrolledTo).toEqual([screen.getByRole('region', { name: 'Gaps' })]);
    expect(heading('Gaps')).toHaveFocus();

    heading('Gaps').blur();
    rerender(pageAt('/report#gaps', false));
    rerender(pageAt('/report#gaps', true));
    expect(scrolledTo).toHaveLength(1);

    await press('Other date');
    rerender(pageAt('/report#gaps', false));
    rerender(pageAt('/report#gaps', true));
    expect(scrolledTo).toHaveLength(1);
    expect(heading('Gaps')).not.toHaveFocus();
  });

  it('Arrival_OnTheFirstPageOfATab_HappensOnce_AlsoAfterReloadAndBack', async () => {
    window.history.replaceState(null, '', '/report#gaps');
    const open = () =>
      render(
        <BrowserRouter>
          <Page ready />
        </BrowserRouter>,
      );
    open();
    expect(heading('Gaps')).toHaveFocus();

    cleanup();
    open();
    expect(scrolledTo).toHaveLength(1);
    expect(document.body).toHaveFocus();

    await userEvent.click(screen.getByRole('link', { name: 'Sales part' }));
    expect(heading('Sales')).toHaveFocus();
    await press('Back');
    await waitFor(() => expect(window.location.hash).toBe('#gaps'));
    expect(scrolledTo).toHaveLength(2);
    expect(heading('Gaps')).not.toHaveFocus();
  });

  it('Arrival_AfterAReload_DoesNotHappen', () => {
    const navigator = {
      createHref: String,
      go: () => {},
      push: () => {},
      replace: () => {},
    };
    render(
      <Router
        location={{ pathname: '/report', hash: '#gaps', key: 'kept' }}
        navigationType={NavigationType.Pop}
        navigator={navigator}
      >
        <Page ready />
      </Router>,
    );
    expect(scrolledTo).toEqual([]);
    expect(document.body).toHaveFocus();
  });

  it('Arrival_WithASecondLink_ShowsItsPart_AndBackMovesNothing', async () => {
    render(pageAt('/report#gaps', true));
    await userEvent.click(screen.getByRole('link', { name: 'Sales part' }));
    expect(heading('Sales')).toHaveFocus();
    await userEvent.click(screen.getByRole('link', { name: 'Gaps again' }));
    expect(heading('Gaps')).toHaveFocus();
    expect(scrolledTo).toHaveLength(3);

    await press('Back');
    expect(scrolledTo).toHaveLength(3);
  });

  it('Arrival_AfterThePersonMovedOn_LeavesTheFocus', async () => {
    const { rerender } = render(pageAt('/report#gaps', false));
    const button = screen.getByRole('button', { name: 'Other date' });
    button.focus();

    rerender(pageAt('/report#gaps', true));
    expect(button).toHaveFocus();
    expect(scrolledTo).toEqual([]);
  });

  it('Arrival_WithoutAPart_StaysAtTheTop', () => {
    render(pageAt('/report', true));
    expect(scrolledTo).toEqual([]);
    expect(document.body).toHaveFocus();
  });
});
