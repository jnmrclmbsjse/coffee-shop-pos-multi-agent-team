import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { Outlet, useLocation, useNavigationType } from 'react-router-dom';
import {
  DayType,
  type CurrentOpenBusinessDay,
  type CurrentOpenBusinessDayWithReopening,
} from '@coffee-shop/shared';
import { CashierControl } from '../cashier/CashierControl';
import { UcmLogo } from '../Logo';
import { MaybePaidOrdersProvider } from '../orders/MaybePaidOrders';
import {
  getCurrentBusinessDay,
  refreshCurrentBusinessDay,
} from '../trading-day/api';
import { Button } from '../ui/Button';
import { formatDay } from '../ui/format';
import { OpenDayNotice } from './OpenDayNotice';
import { isCurrentDestination, PosMenu } from './PosMenu';
import { StaffTitleSlotContext } from './StaffPageTitle';
import './pos-header.css';

/** The answer to opening a day has no reopening: that day is new. */
export type TillBusinessDay = CurrentOpenBusinessDay &
  Partial<Pick<CurrentOpenBusinessDayWithReopening, 'reopening'>>;

/**
 * Changes when another day is open, and when the same day was closed and
 * opened again. Null without an open day.
 */
export function dayKeyOf(day: TillBusinessDay | null): string | null {
  if (!day?.isOpen) return null;
  return [day.id, day.openedAt, day.reopening?.id].join();
}

const NO_OPEN_BUSINESS_DAY: CurrentOpenBusinessDay = {
  isOpen: false,
  businessDate: null,
  dayType: null,
  openingFloatCents: null,
  openedByDisplayName: null,
  openedAt: null,
};

const DAY_REFRESH_MS = 60_000;

interface StaffWorkspaceContextValue {
  businessDay: TillBusinessDay | null;
  businessDayLoadError: boolean;
  retryBusinessDay: () => void;
  /** Asks again in the background. A failure keeps the last good answer. */
  refreshBusinessDay: () => void;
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
  onRetry,
}: {
  businessDay: CurrentOpenBusinessDay | null;
  loadError: boolean;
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
    refreshBusinessDay: context?.refreshBusinessDay ?? (() => undefined),
    setBusinessDay: context?.setBusinessDay ?? ignoreBusinessDayChange,
    clearBusinessDay: () => context?.setBusinessDay(NO_OPEN_BUSINESS_DAY),
  };
}

export function StaffWorkspaceLayout() {
  const location = useLocation();
  const isFittedWorkspace = isCurrentDestination(
    location.pathname,
    '/pos/order',
  );
  const [businessDay, setBusinessDayState] =
    useState<TillBusinessDay | null>(null);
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
    // Some answers have the day without its reopening.
    setBusinessDayState((current) =>
      'reopening' in day || !day.isOpen || current?.openedAt !== day.openedAt
        ? day
        : { ...day, reopening: current.reopening },
    );
  }, []);

  /** Call before a request. What it returns says if the result is still wanted. */
  const startDayRequest = useCallback(() => {
    const requests = dayRequestsRef.current;
    const request = ++requests.sent;
    const changes = dayChangesRef.current;
    // This tablet opened or closed the day, or a newer reply came first.
    const isWanted = () =>
      changes === dayChangesRef.current && request >= requests.shown;
    /** A failure does not count as shown, so an earlier reply can still come. */
    const markShown = () => {
      requests.shown = request;
    };
    return { isWanted, markShown };
  }, []);

  useEffect(() => {
    let active = true;
    const { isWanted, markShown } = startDayRequest();
    setLoadError(false);

    void getCurrentBusinessDay()
      .then((day) => {
        if (!active || !isWanted()) return;
        markShown();
        setBusinessDayState(day);
      })
      .catch(() => {
        if (active && isWanted()) setLoadError(true);
      });

    return () => {
      active = false;
    };
  }, [loadVersion, startDayRequest]);

  const refreshBusinessDay = useCallback(() => {
    if (document.hidden) return;
    const { isWanted, markShown } = startDayRequest();
    void refreshCurrentBusinessDay()
      .then((day) => {
        if (!isWanted()) return;
        markShown();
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
    const timer = window.setInterval(refreshBusinessDay, DAY_REFRESH_MS);
    document.addEventListener('visibilitychange', refreshBusinessDay);
    window.addEventListener('focus', refreshBusinessDay);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshBusinessDay);
      window.removeEventListener('focus', refreshBusinessDay);
    };
  }, [refreshBusinessDay]);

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
        refreshBusinessDay,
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
          <OpenDayNotice day={businessDay} />
        </header>
        <div
          className={`staff-workspace-content${isFittedWorkspace ? ' is-fitted' : ''}`}
        >
          <MaybePaidOrdersProvider>
            {/* Waits for its place in the header, so a title never moves. */}
            {titleSlot && (
              <StaffTitleSlotContext.Provider value={titleSlot}>
                <Outlet />
              </StaffTitleSlotContext.Provider>
            )}
          </MaybePaidOrdersProvider>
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
