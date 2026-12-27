import { useEffect, useRef, useState } from 'react';
import { rangeError, reportingDefaultRange } from './format';

/** Long enough to type a year without asking for each digit's report. */
const TYPING_PAUSE_MS = 300;

/**
 * A report that follows its two dates. It loads when both are valid, and a
 * slow reply for dates that are no longer on screen is ignored.
 */
export function useReportRange<Report>(
  load: (from: string, to: string) => Promise<Report>,
  failure: string,
) {
  const [range, setRange] = useState(() => reportingDefaultRange());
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

  return {
    from,
    to,
    setFrom: (value: string) => setRange((now) => ({ ...now, from: value })),
    setTo: (value: string) => setRange((now) => ({ ...now, to: value })),
    invalid,
    report,
    loading,
    error,
    retry: () => setAttempt((now) => now + 1),
  };
}
