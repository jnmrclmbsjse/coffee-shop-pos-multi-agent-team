import { render } from '@testing-library/react';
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
