import { useEffect, useRef } from 'react';

/** False once the page is gone, so a late answer does not move the person. */
export function useMounted() {
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return mounted;
}
