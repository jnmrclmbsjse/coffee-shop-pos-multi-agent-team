import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { Outlet, useLocation, useNavigationType } from 'react-router-dom';
import { DayType, type CurrentOpenBusinessDay } from '@coffee-shop/shared';
import { CashierControl } from '../cashier/CashierControl';
import type { ConnectionNotice } from '../connection/connection-state';
import { useConnectionWatch } from '../connection/use-connection-watch';
import { UcmLogo } from '../Logo';
import {
  getCurrentBusinessDay,
  refreshCurrentBusinessDay,
} from '../trading-day/api';
import { Button } from '../ui/Button';
import { PageBoundary } from '../ui/ErrorBoundary';
import { formatDay } from '../ui/format';
import { isCurrentDestination, PosMenu } from './PosMenu';
import { StaffTitleSlotContext } from './StaffPageTitle';
import './pos-header.css';

const NO_OPEN_BUSINESS_DAY: CurrentOpenBusinessDay = {
  isOpen: false,
  businessDate: null,
  dayType: null,
  openingFloatCents: null,
  openedByDisplayName: null,
  openedAt: null,
};

const DAY_REFRESH_MS = 60_000;

const WAYS_BACK = [
  { to: '/pos/order', label: 'Take Order' },
  { to: '/pos/orders', label: 'Order History' },
];

/** Shown in place of the day, so no button moves and none is covered. */
const CONNECTION_TEXT: Record<NonNullable<ConnectionNotice>, [string, string]> = {
  noConnection: ['No connection', 'Waiting for a reply'],
  saveIsWaiting: ['Still saving', 'Do not save again yet'],
};

interface StaffWorkspaceContextValue {
  businessDay: CurrentOpenBusinessDay | null;
  businessDayLoadError: boolean;
  retryBusinessDay: () => void;
  setBusinessDay: (businessDay: CurrentOpenBusinessDay) => void;
}

const StaffWorkspaceContext = createContext<StaffWorkspaceContextValue | null>(
  null,
);
const ignoreBusinessDayChange = (businessDay: CurrentOpenBusinessDay) => {
  void businessDay;
};

function dayTypeLabel(dayType: DayType | null): string {
  if (dayType === DayType.PEAK) return 'Peak day';
  if (dayType === DayType.NORMAL) return 'Normal day';
  return '';
}

/** The day in one sentence, for the menu. */
function dayStatus(
  businessDay: CurrentOpenBusinessDay | null,
  loadError: boolean,
): string {
  if (businessDay?.isOpen && businessDay.businessDate) {
    return `${formatDay(businessDay.businessDate)} · ${dayTypeLabel(businessDay.dayType)}`;
  }
  if (loadError) {
    return 'Could not check the business day. Check the connection, then try again.';
  }
  if (businessDay === null) return 'Checking business day…';
  return 'No business day open.';
}

function BusinessDayContext({
  businessDay,
  loadError,
  connection,
  onRetry,
}: {
  businessDay: CurrentOpenBusinessDay | null;
  loadError: boolean;
  connection: ConnectionNotice;
  onRetry: () => void;
}) {
  if (loadError) {
    return (
      <div
        className="staff-workspace-day-context is-unavailable"
        aria-label="Business day context"
        aria-live="polite"
      >
        <div>
          <strong>Business day unavailable</strong>
          <span>Check the connection, then try again</span>
        </div>
        <Button onClick={onRetry}>Try again</Button>
      </div>
    );
  }

  if (connection) {
    const [title, text] = CONNECTION_TEXT[connection];
    return (
      <div
        className="staff-workspace-day-context is-connection"
        aria-label="Business day context"
        aria-live="polite"
      >
        <div>
          <strong>{title}</strong>
          <span>{text}</span>
        </div>
      </div>
    );
  }

  if (businessDay === null) {
    return (
      <div
        className="staff-workspace-day-context"
        aria-label="Business day context"
        aria-live="polite"
      >
        <div>
          <strong>Checking business day…</strong>
        </div>
      </div>
    );
  }

  if (!businessDay.isOpen || !businessDay.businessDate) {
    return (
      <div
        className="staff-workspace-day-context is-closed"
        aria-label="Business day context"
        aria-live="polite"
      >
        <div>
          <strong>No business day open</strong>
          <span>Open a day to record sales</span>
        </div>
      </div>
    );
  }

  return (
    <div
      className="staff-workspace-day-context"
      aria-label="Business day context"
      aria-live="polite"
    >
      <div>
        <strong>{formatDay(businessDay.businessDate)}</strong>
        <span>{dayTypeLabel(businessDay.dayType)}</span>
      </div>
    </div>
  );
}

export function useStaffWorkspaceBusinessDay() {
  const context = useContext(StaffWorkspaceContext);
  return {
    businessDay: context?.businessDay ?? null,
    businessDayLoadError: context?.businessDayLoadError ?? false,
    retryBusinessDay: context?.retryBusinessDay ?? (() => undefined),
    setBusinessDay: context?.setBusinessDay ?? ignoreBusinessDayChange,
    clearBusinessDay: () => context?.setBusinessDay(NO_OPEN_BUSINESS_DAY),
  };
}

export function StaffWorkspaceLayout() {
  const location = useLocation();
  const connection = useConnectionWatch();
  const isFittedWorkspace = isCurrentDestination(
    location.pathname,
    '/pos/order',
  );
  const [businessDay, setBusinessDayState] =
    useState<CurrentOpenBusinessDay | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [loadVersion, setLoadVersion] = useState(0);
  const dayChangesRef = useRef(0);
  const dayRequestsRef = useRef({ sent: 0, shown: 0 });
  const [titleSlot, setTitleSlot] = useState<HTMLElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const navigationType = useNavigationType();
  const menuPathRef = useRef(location.pathname);

  const setBusinessDay = useCallback((day: CurrentOpenBusinessDay) => {
    dayChangesRef.current += 1;
    setBusinessDayState(day);
  }, []);

  /** Call before a request. What it returns says if the reply is still wanted. */
  const startDayRequest = useCallback(() => {
    const requests = dayRequestsRef.current;
    const request = ++requests.sent;
    const changes = dayChangesRef.current;
    return () => {
      // This tablet opened or closed the day, or a newer reply came first.
      if (changes !== dayChangesRef.current || request < requests.shown) return false;
      requests.shown = request;
      return true;
    };
  }, []);

  useEffect(() => {
    let active = true;
    const isWanted = startDayRequest();
    setLoadError(false);

    void getCurrentBusinessDay()
      .then((day) => {
        if (active && isWanted()) setBusinessDayState(day);
      })
      .catch(() => {
        if (active && isWanted()) setLoadError(true);
      });

    return () => {
      active = false;
    };
  }, [loadVersion, startDayRequest]);

  const refreshDay = useCallback(() => {
    if (document.hidden) return;
    const isWanted = startDayRequest();
    void refreshCurrentBusinessDay()
      .then((day) => {
        if (!isWanted()) return;
        setBusinessDayState((current) =>
          JSON.stringify(current) === JSON.stringify(day) ? current : day,
        );
        setLoadError(false);
      })
      .catch(() => {
        // Keep the last good status. The next refresh tries again.
      });
  }, [startDayRequest]);

  // Another tablet may open or close the day.
  useEffect(() => {
    const timer = window.setInterval(refreshDay, DAY_REFRESH_MS);
    document.addEventListener('visibilitychange', refreshDay);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshDay);
    };
  }, [refreshDay]);

  // A day that could not load comes back with the connection.
  const wasOffline = useRef(false);
  useEffect(() => {
    if (connection === 'noConnection') wasOffline.current = true;
    if (connection !== null || !wasOffline.current) return;
    wasOffline.current = false;
    if (loadError) refreshDay();
  }, [connection, loadError, refreshDay]);

  // Back and Forward change the screen behind the menu. A filter in the address
  // does not, and a redirect only finishes the move that came before it.
  useEffect(() => {
    if (menuPathRef.current === location.pathname) return;
    menuPathRef.current = location.pathname;
    if (navigationType !== 'REPLACE') setMenuOpen(false);
  }, [location.pathname, navigationType]);

  const retryBusinessDay = () => setLoadVersion((version) => version + 1);

  return (
    <StaffWorkspaceContext.Provider
      value={{
        businessDay,
        businessDayLoadError: loadError,
        retryBusinessDay,
        setBusinessDay,
      }}
    >
      <div className="staff-inventory-shell">
        <a className="staff-skip-link" href="#staff-main">
          Skip to staff workspace
        </a>
        <header className="staff-workspace-header">
          <div className="staff-workspace-header-inner">
            <div className="staff-workspace-brand">
              <UcmLogo size="inline" />
              <div className="staff-workspace-title" ref={setTitleSlot} />
            </div>
            <CashierControl />
            <BusinessDayContext
              businessDay={businessDay}
              loadError={loadError}
              connection={connection}
              onRetry={retryBusinessDay}
            />
            <Button
              className="pos-menu-button"
              aria-haspopup="dialog"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen(true)}
            >
              Menu
            </Button>
          </div>
        </header>
        <div
          className={`staff-workspace-content${isFittedWorkspace ? ' is-fitted' : ''}`}
        >
          {/* Waits for its place in the header, so a title never moves. */}
          {titleSlot && (
            <StaffTitleSlotContext.Provider value={titleSlot}>
              <PageBoundary id="staff-main" waysBack={WAYS_BACK}>
                <Outlet />
              </PageBoundary>
            </StaffTitleSlotContext.Provider>
          )}
        </div>
        {menuOpen && (
          <PosMenu
            dayStatus={dayStatus(businessDay, loadError)}
            dayIsOpen={businessDay?.isOpen ?? false}
            dayCheck={
              businessDay?.isOpen
                ? 'done'
                : loadError
                  ? 'failed'
                  : businessDay === null
                    ? 'checking'
                    : 'done'
            }
            onRetry={retryBusinessDay}
            onClose={() => setMenuOpen(false)}
          />
        )}
      </div>
    </StaffWorkspaceContext.Provider>
  );
}
