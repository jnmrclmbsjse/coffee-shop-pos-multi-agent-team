export interface SaveFailure {
  title: string;
  text: string;
}

/** The server said no, so it stored nothing. After any other error it may have. */
export function isRefusal(error: unknown): boolean {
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
 * For a save without a save ID, where a second try could store it twice.
 * `refused` replaces the server's own words.
 */
export function saveFailure(
  error: unknown,
  what: string,
  {
    refused = reasonOf(error),
    isPlural = false,
    place = 'the list',
  }: { refused?: string; isPlural?: boolean; place?: string } = {},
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
      `${It} may already be saved. When the connection is back, ` +
      `reload the page and check ${place} before you save ${it} again.`,
  };
}

export function deleteFailure(error: unknown, what: string): SaveFailure {
  const label = labelOf(what);
  return isRefusal(error)
    ? { title: `${label} not deleted`, text: reasonOf(error) }
    : {
        title: `${label} may be deleted`,
        text: `We could not confirm that the ${what} was deleted. When the connection is back, reload the page and check the list.`,
      };
}
