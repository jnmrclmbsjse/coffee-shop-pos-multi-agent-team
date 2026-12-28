import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

interface ArrivalState {
  arrivalNotice?: string;
}

/** For `navigate`: what the next page says about what was just done. */
export function withArrivalNotice(arrivalNotice: string): ArrivalState {
  return { arrivalNotice };
}

/** The sentence the last page sent along, shown once. */
export function useArrivalNotice(): string {
  const location = useLocation();
  const navigate = useNavigate();
  const sent = (location.state as ArrivalState | null)?.arrivalNotice ?? '';
  const [notice] = useState(sent);

  // The browser keeps this state, so a refresh would say it again. The number
  // tells `useAddress` that this is no newer address than a quick first choice.
  useEffect(() => {
    if (sent) {
      navigate(
        { pathname: location.pathname, search: location.search },
        { replace: true, state: { addressChange: 0 } },
      );
    }
  }, [sent, location.pathname, location.search, navigate]);
  return notice;
}
