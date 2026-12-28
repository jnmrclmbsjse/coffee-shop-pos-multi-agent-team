export interface SaveFailure {
  title: string;
  text: string;
}

/** The server said no, so it stored nothing. After any other error it may have. */
export function isRefusal(
  error: unknown,
): error is Error & { status: number } {
  const status =
    error instanceof Error && 'status' in error ? error.status : undefined;
  return typeof status === 'number' && status >= 400 && status < 500;
}

function labelOf(what: string): string {
  return what[0]!.toUpperCase() + what.slice(1);
}

function reasonOf(error: unknown): string {
  const { messages } = error as { messages?: string[] };
  return messages?.join(' ') ?? '';
}

/**
 * For a save without a save ID, where a second try could store it twice unless
 * `isRepeatSafe`. `refused` replaces the server's own words.
 */
export function saveFailure(
  error: unknown,
  what: string,
  {
    refused = reasonOf(error),
    isPlural = false,
    isRepeatSafe = false,
    place = 'the list',
  }: {
    refused?: string;
    isPlural?: boolean;
    isRepeatSafe?: boolean;
    place?: string;
  } = {},
): SaveFailure {
  const label = labelOf(what);
  if (isRefusal(error)) return { title: `${label} not saved`, text: refused };
  const [was, It, it] = isPlural
    ? ['were', 'They', 'them']
    : ['was', 'It', 'it'];
  return {
    title: `${label} not confirmed`,
    text:
      `We could not confirm that the ${what} ${was} saved. ` +
      (isRepeatSafe
        ? 'Your changes are still here. Save again: nothing is saved twice.'
        : `${It} may already be saved. When the connection is back, ` +
          `reload the page and check ${place} before you save ${it} again.`),
  };
}

/**
 * For a new entry that is sent with a save ID, so a second try in the same
 * window cannot store it twice. `isRetry`: an earlier try got no answer, so
 * that one can still be saved. `place`: where the person finds the entry.
 */
export function newEntryFailure(
  error: unknown,
  what: string,
  {
    isRetry,
    isWindowOpen = true,
    place = 'the list',
  }: { isRetry: boolean; isWindowOpen?: boolean; place?: string },
): SaveFailure {
  if ((error as { reason?: string } | null)?.reason === 'ALREADY_SAVED_DIFFERENTLY') {
    return {
      title: 'Your first try was saved',
      text:
        'It has the values you entered then. Your later changes were not saved. ' +
        `${isWindowOpen ? 'Close this window and edit it' : 'Edit it'} in ${place}.`,
    };
  }
  const label = labelOf(what);
  // A 409 comes from the look at the earlier try. Any other refusal can come
  // before the server looks for it.
  const isConflict = (error as { status?: number } | null)?.status === 409;
  if (isRefusal(error) && (!isRetry || isConflict)) {
    return { title: `${label} not saved`, text: reasonOf(error) };
  }
  const words = isRefusal(error) ? `${reasonOf(error)} ` : '';
  return {
    title: `${label} not confirmed`,
    text:
      `${words}We could not confirm that this ${what} was saved. ` +
      (isWindowOpen
        ? 'You can save it again in this window: it will not be recorded twice. ' +
          `If you close the window, check ${place} before you record it again.`
        : `Check ${place} before you record it again.`),
  };
}

export function deleteFailure(
  error: unknown,
  what: string,
  place = 'the list',
): SaveFailure {
  const label = labelOf(what);
  return isRefusal(error)
    ? { title: `${label} not deleted`, text: reasonOf(error) }
    : {
        title: `${label} may be deleted`,
        text: `We could not confirm that the ${what} was deleted. When the connection is back, reload the page and check ${place}.`,
      };
}
