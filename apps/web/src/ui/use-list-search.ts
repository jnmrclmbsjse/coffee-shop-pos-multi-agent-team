import { useEffect, useState, type ChangeEvent } from 'react';
import { useAddressOpened } from './use-address-opened';
import type { useAddress } from './useAddress';

/** Long enough to type a word without a request for each letter. */
const TYPING_PAUSE_MS = 250;

/**
 * The search field of a list, with its text in `?search=`. The page passes its
 * own address. `sought` follows the text after a pause, and `isSettled` says
 * that it has.
 */
export function useListSearch([params, update]: ReturnType<typeof useAddress>) {
  // The router can show an address a moment late, and a field that waits for it
  // would lose quick letters.
  const [typed, setTyped] = useState<string | null>(null);
  useAddressOpened(() => setTyped(null));
  const text = typed ?? params.get('search') ?? '';
  const wanted = text.trim();
  const [sought, setSought] = useState(wanted);

  useEffect(() => {
    const timer = window.setTimeout(() => setSought(wanted), TYPING_PAUSE_MS);
    return () => window.clearTimeout(timer);
  }, [wanted]);

  return {
    text,
    sought,
    isSettled: sought === wanted,
    /** At once, without the pause. The page takes it out of the address. */
    clear() {
      setTyped(null);
      setSought('');
    },
    field: {
      value: text,
      onChange(event: ChangeEvent<HTMLInputElement>) {
        setTyped(event.target.value);
        update({ search: event.target.value });
      },
      onBlur: () => setTyped(null),
    },
  };
}
