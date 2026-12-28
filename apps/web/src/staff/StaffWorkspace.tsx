import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { DayType, type CurrentOpenBusinessDay } from '@coffee-shop/shared';
import { useAuth } from '../auth/AuthContext';
import { StaffLogoutControl } from '../auth/LogoutControls';
import { CashierControl } from '../cashier/CashierControl';
import { UcmLogo } from '../Logo';
import { MaybePaidOrdersProvider } from '../orders/MaybePaidOrders';
import {
  getCurrentBusinessDay,
  refreshCurrentBusinessDay,
} from '../trading-day/api';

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

interface StaffDestination {
  label: string;
  to: string;
  requiresOpenDay: boolean;
  separatorAfter?: boolean;
}

const STAFF_DESTINATIONS: readonly StaffDestination[] = [
  {
    label: 'Take Order',
    to: '/pos/order',
    requiresOpenDay: false,
    separatorAfter: true,
  },
  {
    label: 'Open Day',
    to: '/pos/open',
    requiresOpenDay: false,
    separatorAfter: true,
  },
  { label: 'Opening', to: '/pos/opening', requiresOpenDay: true },
  { label: 'Restock', to: '/pos/restock', requiresOpenDay: false },
  {
    label: 'Deliveries & Wastage',
    to: '/pos/movements',
    requiresOpenDay: true,
  },
  { label: 'Order History', to: '/pos/orders', requiresOpenDay: false },
  { label: 'Cash & Expenses', to: '/pos/cash', requiresOpenDay: true },
  {
    label: 'Closing',
    to: '/pos/closing',
    requiresOpenDay: true,
    separatorAfter: true,
  },
  { label: 'Close Day', to: '/pos/close', requiresOpenDay: false },
] as const;

function formatBusinessDate(value: string): string {
  const [year, month, day] = value.split('-').map(Number);
  return new Intl.DateTimeFormat('en-PH', {
    dateStyle: 'medium',
    timeZone: 'Asia/Manila',
  }).format(new Date(Date.UTC(year!, month! - 1, day)));
}

function dayTypeLabel(dayType: DayType | null): string {
  if (dayType === DayType.PEAK) return 'Peak day';
  if (dayType === DayType.NORMAL) return 'Normal day';
  return '';
}

function LockIcon() {
  return (
    <svg className="staff-nav-lock" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M8.5 10V7.5a3.5 3.5 0 0 1 7 0V10M7 10h10a1 1 0 0 1 1 1v8H6v-8a1 1 0 0 1 1-1Z" />
    </svg>
  );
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
        <button type="button" onClick={onRetry}>
          Try again
        </button>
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
        <strong>{formatBusinessDate(businessDay.businessDate)}</strong>
        <span>{dayTypeLabel(businessDay.dayType)}</span>
      </div>
    </div>
  );
}

function isCurrentDestination(pathname: string, destination: string): boolean {
  return pathname === destination || pathname.startsWith(`${destination}/`);
}

const NAV_VISIBILITY_KEY = 'ucm.pos.nav-visible.v1';

/**
 * Remembers whether the workspace chrome is showing so a device set up for
 * service keeps the extra screen space across reloads. Storage is best-effort:
 * a device that refuses it simply starts with the chrome showing.
 */
function useNavVisibility(): [boolean, (visible: boolean) => void] {
  const [visible, setVisible] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(NAV_VISIBILITY_KEY) !== 'false';
    } catch {
      return true;
    }
  });

  const update = (next: boolean) => {
    setVisible(next);
    try {
      window.localStorage.setItem(NAV_VISIBILITY_KEY, String(next));
    } catch {
      // Preference persistence is optional; the toggle still works this session.
    }
  };

  return [visible, update];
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
  const auth = useAuth();
  const location = useLocation();
  const isFittedWorkspace = isCurrentDestination(
    location.pathname,
    '/pos/order',
  );
  const navigationRef = useRef<HTMLElement>(null);
  const [businessDay, setBusinessDayState] =
    useState<CurrentOpenBusinessDay | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [loadVersion, setLoadVersion] = useState(0);
  const dayChangesRef = useRef(0);
  const dayRequestsRef = useRef({ sent: 0, shown: 0 });
  const [navVisible, setNavVisible] = useNavVisibility();

  const setBusinessDay = useCallback((day: CurrentOpenBusinessDay) => {
    dayChangesRef.current += 1;
    setBusinessDayState(day);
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

  // Another tablet may open or close the day.
  useEffect(() => {
    let active = true;
    const refresh = () => {
      if (document.hidden) return;
      const { isWanted, markShown } = startDayRequest();
      void refreshCurrentBusinessDay()
        .then((day) => {
          if (!active || !isWanted()) return;
          markShown();
          setBusinessDayState((current) =>
            JSON.stringify(current) === JSON.stringify(day) ? current : day,
          );
          setLoadError(false);
        })
        .catch(() => {
          // Keep the last good status. The next refresh tries again.
        });
    };
    const timer = window.setInterval(refresh, DAY_REFRESH_MS);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [startDayRequest]);

  useEffect(() => {
    // A collapsed navigation has no layout to scroll; this reruns when it
    // comes back so the current destination is still brought into view.
    if (!navVisible) return;
    const navigation = navigationRef.current;
    const current = navigation?.querySelector<HTMLElement>(
      '[aria-current="page"]',
    );
    if (!navigation || !current) return;

    const itemStart = current.offsetLeft;
    const itemEnd = itemStart + current.offsetWidth;
    const visibleStart = navigation.scrollLeft;
    const visibleEnd = visibleStart + navigation.clientWidth;

    if (itemStart < visibleStart) {
      navigation.scrollLeft = itemStart;
    } else if (itemEnd > visibleEnd) {
      navigation.scrollLeft = itemEnd - navigation.clientWidth;
    }
  }, [location.pathname, navVisible]);

  return (
    <StaffWorkspaceContext.Provider
      value={{
        businessDay,
        businessDayLoadError: loadError,
        retryBusinessDay: () => setLoadVersion((version) => version + 1),
        setBusinessDay,
      }}
    >
      <div className="staff-inventory-shell">
        <a className="staff-skip-link" href="#staff-main">
          Skip to staff workspace
        </a>
        <header className="staff-workspace-header">
          <div className="staff-workspace-header-inner">
            <div className="staff-workspace-top-bar">
              <div className="staff-workspace-context-row">
                <div className="staff-workspace-brand">
                  <UcmLogo size="inline" />
                  <div>
                    <div className="staff-workspace-brand-title">
                      <strong>UCM Coffee Studio</strong>
                      <span className="staff-workspace-brand-role">Staff</span>
                    </div>
                    <small>
                      Signed in as {auth.user?.displayName ?? auth.user?.username}
                    </small>
                  </div>
                </div>
                <div className="staff-context-actions">
                  <BusinessDayContext
                    businessDay={businessDay}
                    loadError={loadError}
                    onRetry={() => setLoadVersion((version) => version + 1)}
                  />
                  <StaffLogoutControl />
                </div>
              </div>
              <button
                className="staff-workspace-nav-toggle"
                type="button"
                aria-expanded={navVisible}
                aria-controls="staff-workspace-chrome"
                onClick={() => setNavVisible(!navVisible)}
              >
                {navVisible ? 'Hide menu' : 'Show menu'}
              </button>
            </div>
            <div
              className="staff-workspace-chrome"
              id="staff-workspace-chrome"
              hidden={!navVisible}
            >
              <CashierControl />
              <nav
                className="staff-inventory-nav"
                aria-label="Staff workspace"
                ref={navigationRef}
              >
                <ul>
                  {STAFF_DESTINATIONS.map((destination) => {
                    const isUnavailable =
                      destination.requiresOpenDay && !businessDay?.isOpen;
                    const isCurrent = isCurrentDestination(
                      location.pathname,
                      destination.to,
                    );
                    return (
                      <li key={destination.to}>
                        {isUnavailable ? (
                          <span
                            className="staff-nav-item is-unavailable"
                            role="link"
                            aria-disabled="true"
                            aria-current={isCurrent ? 'page' : undefined}
                            aria-label={`${destination.label}, unavailable until a business day is open`}
                          >
                            <LockIcon />
                            <span>{destination.label}</span>
                          </span>
                        ) : (
                          <NavLink
                            className="staff-nav-item"
                            to={destination.to}
                            end={destination.to === '/pos'}
                          >
                            {destination.label}
                          </NavLink>
                        )}
                        {destination.separatorAfter && (
                          <span
                            className="staff-nav-separator"
                            role="separator"
                            aria-hidden="true"
                          />
                        )}
                      </li>
                    );
                  })}
                </ul>
              </nav>
            </div>
          </div>
        </header>
        <div
          className={`staff-workspace-content${isFittedWorkspace ? ' is-fitted' : ''}`}
        >
          <MaybePaidOrdersProvider>
            <Outlet />
          </MaybePaidOrdersProvider>
        </div>
      </div>
    </StaffWorkspaceContext.Provider>
  );
}
