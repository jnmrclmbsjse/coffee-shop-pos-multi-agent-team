import { fireEvent, render } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { confirmLeave, useLeaveWarning } from './use-leave-warning';

afterEach(() => vi.unstubAllGlobals());

function Guard({ active, message }: { active: boolean; message: string }) {
  useLeaveWarning(active, message);
  return null;
}

it('Warning_OnceTheSaveIsDrawnAsDone_IsGone', () => {
  const confirm = vi.fn().mockReturnValue(true);
  vi.stubGlobal('confirm', confirm);
  /** Runs right after the page is drawn, so before any tap on it. */
  function Page({ saving }: { saving: boolean }) {
    useLayoutEffect(() => {
      if (!saving) confirmLeave();
    }, [saving]);
    return <Guard active={saving} message="Still saving. Leave?" />;
  }
  const { rerender } = render(<Page saving />);
  rerender(<Page saving={false} />);
  expect(confirm).not.toHaveBeenCalled();
});

it('Warning_OfAWindow_AsksInPlaceOfThePageAndGivesItBack', () => {
  const confirm = vi.fn().mockReturnValue(false);
  vi.stubGlobal('confirm', confirm);
  const page = (saving: boolean) => (
    <>
      <a href="/other">Other page</a>
      <Guard active message="Typed amounts will be lost. Leave?" />
      <Guard active={saving} message="Still saving. Leave?" />
    </>
  );
  const { getByRole, rerender } = render(page(true));
  fireEvent.click(getByRole('link'));
  expect(confirm.mock.calls).toEqual([['Still saving. Leave?']]);

  confirm.mockClear();
  rerender(page(false));
  fireEvent.click(getByRole('link'));
  expect(confirm.mock.calls).toEqual([['Typed amounts will be lost. Leave?']]);
});
