import { useEffect, useRef, useState } from 'react';
import { isDate } from '../ui/format';
import { useAddressOpened } from '../ui/use-address-opened';
import type { useAddress } from '../ui/useAddress';
import { rangeError, reportingDefaultRange } from './format';

/** Long enough to type a year without asking for each digit's report. */
const TYPING_PAUSE_MS = 300;

function rangeInAddress(params: URLSearchParams) {
  const from = params.get('from');
  const to = params.get('to');
  return isDate(from) && isDate(to) && !rangeError(from, to)
    ? { from, to }
    : reportingDefaultRange();
}

/**
 * A report that follows its two dates. It loads when both are valid, and a
 * slow reply for dates that are no longer on screen is ignored. `?from=` and
 * `?to=` hold the dates, so a link and a reload open the same report. The page
 * passes its own address, because a second copy could drop a quick choice.
 */
export function useReportRange<Report>(
  [params, update]: ReturnType<typeof useAddress>,
  load: (from: string, to: string) => Promise<Report>,
  failure: string,
) {
  const [range, setRange] = useState(() => rangeInAddress(params));
  const latestRange = useRef(range);
  useAddressOpened(() => {
    latestRange.current = rangeInAddress(params);
    setRange(latestRange.current);
  });
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const opened = useRef(false);
  const loadRef = useRef(load);
  loadRef.current = load;
  const { from, to } = range;
  const invalid = rangeError(from, to);

  useEffect(() => {
    setError('');
    if (invalid) {
      setLoading(false);
      return;
    }
    let current = true;
    setLoading(true);
    const timer = window.setTimeout(
      () => {
        opened.current = true;
        loadRef
          .current(from, to)
          .then((result) => {
            if (current) setReport(result);
          })
          .catch(() => {
            if (current) setError(failure);
          })
          .finally(() => {
            if (current) setLoading(false);
          });
      },
      opened.current ? TYPING_PAUSE_MS : 0,
    );
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [attempt, failure, from, invalid, to]);

  function change(part: Partial<typeof range>) {
    const next = { ...latestRange.current, ...part };
    latestRange.current = next;
    setRange(next);
    if (!rangeError(next.from, next.to)) update(next);
  }

  return {
    from,
    to,
    setFrom: (value: string) => change({ from: value }),
    setTo: (value: string) => change({ to: value }),
    invalid,
    report,
    loading,
    error,
    retry: () => setAttempt((now) => now + 1),
  };
}
