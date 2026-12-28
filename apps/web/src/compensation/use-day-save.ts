import { useRef } from 'react';
import { useSaveId } from '../saving/save-id';
import { formatDate } from '../ui/format';

/**
 * The save ID of one window, and the days that its tries were for. The date can
 * change between two tries, so the entry can be on any of those days.
 */
export function useDaySave() {
  const saveId = useSaveId();
  const days = useRef<string[]>([]);
  return {
    /** An earlier try got no clear answer. */
    isPending: () => saveId.pending() !== null,
    idFor: (day: string) => {
      if (!days.current.includes(day)) days.current.push(day);
      return saveId.current();
    },
    daysText: () => days.current.map(formatDate).join(' or '),
    /** The next save is another entry. */
    renew: () => {
      saveId.renew();
      days.current = [];
    },
  };
}
