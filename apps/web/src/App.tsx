import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent,
  type RefObject,
} from 'react';
import {
  BrowserRouter,
  Link,
  Navigate,
  NavLink,
  Outlet,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useSearchParams,
} from 'react-router-dom';
import { Role } from '@coffee-shop/shared';
import { AdminPhoneMenu } from './AdminPhoneMenu';
import { AuthProvider, useAuth } from './auth/AuthContext';
import { AdminLogoutControl, useAdminSignOut } from './auth/LogoutControls';
import { SessionCheck } from './auth/SessionCheck';
import { SessionNotice } from './auth/SessionNotice';
import { login } from './auth/api';
import { signInErrorMessage } from './auth/sign-in-error';
import { StaffSignInPage } from './StaffSignIn';
import { CategoriesPage } from './catalog/CategoriesPage';
import { CompensationPage } from './compensation/CompensationPage';
import { SortOldExpensesPage } from './expenses/SortOldExpensesPage';
import { JournalPage } from './journal/JournalPage';
import { ProductEditorPage } from './catalog/ProductEditorPage';
import { ProductsPage } from './catalog/ProductsPage';
import { InventoryItemEditorPage } from './inventory/InventoryItemEditorPage';
import { InventoryPage } from './inventory/InventoryPage';
import { ConnectionBanner } from './connection/ConnectionBanner';
import { BuyListPage } from './inventory/BuyListPage';
import { DeliveriesPage } from './inventory/DeliveriesPage';
import { UcmLogo, type UcmLogoSize } from './Logo';
import {
  ClosingCountPage,
  OpeningCountPage,
  RestockStatusPage,
  StockMovementsPage,
} from './inventory/StaffInventoryPages';
import { StaffPage } from './staff/StaffPage';
import { StaffWorkspaceLayout } from './staff/StaffWorkspace';
import { DashboardPage } from './reporting/DashboardPage';
import { ReportsPage } from './reporting/ReportsPage';
import { ExpensesReportPage } from './reporting/ExpensesReportPage';
import { DailyInventoryReportPage } from './reporting/DailyInventoryReportPage';
import { OrderHistoryPage } from './pages/OrderHistoryPage';
import { OrderHistoryDetailPage } from './pages/OrderHistoryDetailPage';
import {
  CloseBusinessDayPage,
  OpenBusinessDayPage,
} from './trading-day/StaffTradingDayPages';
import { CashAndExpensesPage } from './trading-day/CashAndExpensesPage';
import { StaffOrderHistoryPage } from './orders/StaffOrderHistoryPage';
import { TakeOrderPage } from './orders/TakeOrderPage';
import { SchedulePage } from './scheduling/SchedulePage';
import { Button } from './ui/Button';
import { deviceChoice } from './ui/device-choice';
import { AppBoundary, PageBoundary } from './ui/ErrorBoundary';
import { Icon } from './ui/Icon';
import { AppearanceButton } from './ui/ThemeChoice';
import { useMediaQuery } from './ui/useMediaQuery';

const DEFAULT_ADMIN_PATH = '/dashboard';
const WAYS_BACK = [
  { to: DEFAULT_ADMIN_PATH, label: 'Dashboard' },
  { to: '/order-history', label: 'Order History' },
];
const INVALID_CREDENTIALS_MESSAGE = 'Invalid username or password.';

const ADMIN_NAV_GROUPS = [
  {
    label: 'Sales',
    destinations: [
      { to: '/dashboard', label: 'Dashboard', icon: 'bars' },
      { to: '/order-history', label: 'Order History', icon: 'receipt' },
      { to: '/reports', label: 'Reports', icon: 'document' },
    ],
  },
  {
    label: 'Menu and stock',
    destinations: [
      { to: '/catalog/categories', label: 'Categories', icon: 'folder' },
      { to: '/catalog/products', label: 'Products', icon: 'box' },
      { to: '/inventory', label: 'Inventory', icon: 'clipboard' },
      { to: '/buy-list', label: 'Buy list', icon: 'basket' },
      { to: '/deliveries', label: 'Deliveries', icon: 'truck' },
    ],
  },
  {
    label: 'Team',
    destinations: [
      { to: '/staff', label: 'Staff', icon: 'users' },
      { to: '/schedule', label: 'Schedule', icon: 'calendar' },
      { to: '/compensation', label: 'Compensation', icon: 'wallet' },
    ],
  },
  {
    label: 'Money',
    destinations: [{ to: '/journal', label: 'Journal', icon: 'book' }],
  },
] as const;

function requestedPath(pathname: string, search: string): string {
  return `${pathname}${search}`;
}

export function safeReturnPath(candidate: string | null): string {
  if (!candidate || !candidate.startsWith('/')) {
    return DEFAULT_ADMIN_PATH;
  }

  try {
    const destination = new URL(candidate, window.location.origin);
    if (
      destination.origin !== window.location.origin ||
      destination.pathname === '/sign-in' ||
      destination.pathname.startsWith('/sign-in/')
    ) {
      return DEFAULT_ADMIN_PATH;
    }

    return `${destination.pathname}${destination.search}${destination.hash}`;
  } catch {
    return DEFAULT_ADMIN_PATH;
  }
}

function destinationName(path: string): string {
  const [pathname = ''] = path.split('?');
  const names: Record<string, string> = {
    '/dashboard': 'Dashboard',
    '/catalog/categories': 'Categories',
    '/catalog/products': 'Products',
    '/inventory': 'Inventory',
    '/buy-list': 'Buy list',
    '/deliveries': 'Deliveries and wastage',
    '/staff': 'Staff',
    '/schedule': 'Schedule',
    '/reports': 'Reports',
    '/reports/expenses': 'Expenses Report',
    '/reports/expenses/sort': 'Sort old expenses',
    '/reports/daily-inventory': 'Daily Inventory Report',
    '/compensation': 'Compensation',
    '/journal': 'Journal',
    '/order-history': 'Order History',
  };

  return names[pathname] ?? 'the requested admin page';
}

function Brand({ logoSize = 'inline' }: { logoSize?: UcmLogoSize }) {
  return (
    <div className="brand">
      <UcmLogo size={logoSize} />
      <span className="brand-name">UCM Coffee Studio</span>
    </div>
  );
}

function SessionLoading({ label }: { label: string }) {
  return (
    <main className="session-loading" aria-live="polite">
      <Brand logoSize="hero" />
      <SessionCheck label={label} />
    </main>
  );
}

function ProtectedRoute({
  role,
  signInPath,
}: {
  role: Role;
  signInPath: string;
}) {
  const auth = useAuth();
  const location = useLocation();

  if (auth.status === 'checking') {
    return (
      <SessionLoading
        label={
          role === Role.STAFF
            ? 'Opening the app…'
            : 'Checking administrator access…'
        }
      />
    );
  }

  if (auth.status === 'authenticated' && auth.user?.role !== role) {
    return (
      <Navigate
        replace
        to={auth.user?.role === Role.STAFF ? '/pos' : DEFAULT_ADMIN_PATH}
      />
    );
  }

  if (auth.status === 'signedOut') {
    if (auth.notice) {
      return (
        <Navigate
          replace
          to={auth.signedOutPath ?? signInPath}
          state={{ authNotice: auth.notice }}
        />
      );
    }
    const returnTo = requestedPath(location.pathname, location.search);
    return (
      <Navigate
        replace
        to={`${signInPath}?returnTo=${encodeURIComponent(returnTo)}`}
      />
    );
  }

  return <Outlet />;
}

function SignInPage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const returnToParam = searchParams.get('returnTo');
  const returnTo = safeReturnPath(returnToParam);
  const cameFromProtectedRoute = returnToParam !== null;
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [usernameError, setUsernameError] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [formError, setFormError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const formAlertRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (
      auth.status === 'authenticated' &&
      auth.user?.role === Role.ADMIN
    ) {
      navigate(returnTo, { replace: true });
    }
  }, [auth.status, auth.user?.role, navigate, returnTo]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting) {
      return;
    }

    const nextUsernameError =
      username.trim().length === 0 ? 'Username is required' : '';
    const nextPasswordError =
      password.length === 0 ? 'Password is required' : '';
    setUsernameError(nextUsernameError);
    setPasswordError(nextPasswordError);
    setFormError('');

    if (nextUsernameError || nextPasswordError) {
      const firstInvalidField = nextUsernameError
        ? event.currentTarget.elements.namedItem('username')
        : event.currentTarget.elements.namedItem('password');
      if (firstInvalidField instanceof HTMLElement) {
        firstInvalidField.focus();
      }
      return;
    }

    setIsSubmitting(true);
    try {
      const user = await login({ username, password });
      auth.completeLogin(user);
      navigate(returnTo, { replace: true });
    } catch (error) {
      setFormError(signInErrorMessage(error, INVALID_CREDENTIALS_MESSAGE));
      requestAnimationFrame(() => formAlertRef.current?.focus());
    } finally {
      setIsSubmitting(false);
    }
  }

  if (auth.status === 'checking') {
    return <SessionLoading label="Checking administrator access…" />;
  }

  return (
    <div className="app-shell">
      <header className="site-header">
        <Brand />
        <nav className="header-access" aria-label="Access options">
          <span className="access-label">Administrator access</span>
          <Link className="staff-sign-in-link" to="/staff/sign-in">
            Staff sign-in
          </Link>
        </nav>
      </header>

      <main className="main-layout">
        <section className="context-panel" aria-labelledby="context-title">
          <div className="context-copy">
            <p className="eyebrow">UCM operations</p>
            <h1 id="context-title">A clear start to the shift.</h1>
            <p>
              Secure access for administrators managing the studio&apos;s point
              of sale and daily operations.
            </p>
          </div>
          <dl className="access-facts" aria-label="Access details">
            <div>
              <dt>Workspace</dt>
              <dd>UCM Coffee Studio</dd>
            </div>
            <div>
              <dt>Access</dt>
              <dd>Administrators only</dd>
            </div>
          </dl>
        </section>

        <section className="sign-in-region" aria-labelledby="sign-in-title">
          <div className="sign-in-panel">
            <div className="panel-heading">
              <p className="eyebrow">Administrator</p>
              <h2 id="sign-in-title">Sign in</h2>
              <p>Use your administrator username and password.</p>
            </div>

            <SessionNotice />

            {cameFromProtectedRoute && (
              <div className="destination-context">
                <LockIcon />
                <p>
                  Sign in to continue to{' '}
                  <strong>{destinationName(returnTo)}</strong>.
                </p>
              </div>
            )}

            {formError && (
              <div
                className="form-alert"
                ref={formAlertRef}
                role="alert"
                tabIndex={-1}
              >
                <AlertIcon />
                <span>{formError}</span>
              </div>
            )}

            <form noValidate onSubmit={handleSubmit}>
              <div className="field">
                <label htmlFor="username">Username</label>
                <input
                  id="username"
                  name="username"
                  type="text"
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  aria-describedby={
                    usernameError ? 'username-error' : undefined
                  }
                  aria-invalid={Boolean(usernameError)}
                  disabled={isSubmitting}
                  value={username}
                  onChange={(event) => {
                    setUsername(event.target.value);
                    setUsernameError('');
                    setFormError('');
                  }}
                />
                {usernameError && (
                  <p className="field-error" id="username-error">
                    {usernameError}
                  </p>
                )}
              </div>

              <div className="field">
                <label htmlFor="password">Password</label>
                <div className="password-control">
                  <input
                    id="password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    aria-describedby={
                      passwordError ? 'password-error' : undefined
                    }
                    aria-invalid={Boolean(passwordError)}
                    disabled={isSubmitting}
                    value={password}
                    onChange={(event) => {
                      setPassword(event.target.value);
                      setPasswordError('');
                      setFormError('');
                    }}
                  />
                  <button
                    className="password-toggle"
                    type="button"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    aria-pressed={showPassword}
                    disabled={isSubmitting}
                    onClick={() => setShowPassword((visible) => !visible)}
                  >
                    {showPassword ? <EyeClosedIcon /> : <EyeOpenIcon />}
                  </button>
                </div>
                {passwordError && (
                  <p className="field-error" id="password-error">
                    {passwordError}
                  </p>
                )}
              </div>

              <button
                className={`submit-button${isSubmitting ? ' is-loading' : ''}`}
                type="submit"
                aria-busy={isSubmitting}
                disabled={isSubmitting}
              >
                {isSubmitting ? (
                  <span className="button-loading">
                    <span className="spinner" aria-hidden="true" />
                    Signing in…
                  </span>
                ) : (
                  'Sign in'
                )}
              </button>
              <p className="form-note">
                Access is limited to active administrator accounts.
              </p>
            </form>
          </div>
        </section>
      </main>
    </div>
  );
}

const adminMenu = deviceChoice('ucm.admin-menu.v1', ['open', 'closed']);

/** As high as `.admin-menu-more` in styles.css. */
const ARROW_ROW = 20;

/** The scroll places that put each link at the top of the list, under the arrow. */
function linkPlaces(list: HTMLElement): number[] {
  const zero = list.getBoundingClientRect().top - list.scrollTop;
  return Array.from(list.querySelectorAll('a'), (link, index) =>
    index === 0 ? 0 : link.getBoundingClientRect().top - zero - ARROW_ROW,
  );
}

/** Shows a link whole, with a whole link at the top of the list. */
function bringIntoView(list: HTMLElement, link: Element) {
  const lowest =
    link.getBoundingClientRect().bottom -
    list.getBoundingClientRect().bottom +
    list.scrollTop +
    ARROW_ROW;
  const places = linkPlaces(list);
  const own = places[Array.from<Element>(list.querySelectorAll('a')).indexOf(link)];
  if (own === undefined) return;
  const wanted = Math.min(own, Math.max(list.scrollTop, lowest));
  list.scrollTop = places.find((place) => place >= wanted - 1) ?? own;
}

function showCurrentPage(list: HTMLElement | null) {
  const current = list?.querySelector('a.active');
  if (list && current) bringIntoView(list, current);
}

/**
 * The list of the owner menu beside the page: whether it has more links above
 * or below. It marks each part that is not whole between the arrows with
 * `data-cut`, which hides it, so nothing jumps when an arrow comes or goes.
 * A phone has no such list.
 */
function useMenuList(
  listRef: RefObject<HTMLElement | null>,
  isPhone: boolean,
) {
  const [outOfSight, setOutOfSight] = useState({ above: false, below: false });

  const measure = useCallback(() => {
    const list = listRef.current;
    if (!list) return;
    const links = Array.from(list.querySelectorAll('a'), (link) =>
      link.getBoundingClientRect(),
    );
    const edge = list.getBoundingClientRect();
    const end = (links.at(-1)?.bottom ?? 0) - edge.bottom + list.scrollTop;
    // Two links and what is between them must fit between the arrows, or a
    // scroll could hide them all. If not, links show cut and without arrows.
    const pairs = links
      .slice(1)
      .map((link, index) => link.bottom - links[index]!.top);
    const hasRoom = edge.height - 2 * ARROW_ROW >= Math.max(...pairs);
    const scrolls = end > 1 && hasRoom;

    // Room after the last link: the last pages too get a whole link at the top.
    const lastPlace = scrolls
      ? linkPlaces(list).find((place) => place >= end)
      : undefined;
    list.style.paddingBottom =
      lastPlace === undefined ? '' : `${lastPlace - end}px`;

    const above = scrolls && list.scrollTop > 1;
    const below =
      scrolls && list.scrollTop + list.clientHeight < list.scrollHeight - 1;
    const top = edge.top + (above ? ARROW_ROW : 0) - 1;
    const bottom = edge.bottom - (below ? ARROW_ROW : 0) + 1;
    const isWhole = (element: Element) => {
      const box = element.getBoundingClientRect();
      return !scrolls || (box.top >= top && box.bottom <= bottom);
    };
    let hasLinkBefore = false;
    for (const group of list.children) {
      let hasLink = false;
      for (const link of group.querySelectorAll('a')) {
        const isShown = isWhole(link);
        link.toggleAttribute('data-cut', !isShown);
        hasLink ||= isShown;
      }
      const label = group.querySelector('.admin-nav-label');
      label?.toggleAttribute('data-cut', !hasLink || !isWhole(label));
      // Its line stands between two groups that both show a link.
      group.toggleAttribute('data-cut', !hasLink || !hasLinkBefore);
      hasLinkBefore = hasLink;
    }

    setOutOfSight((current) =>
      current.above === above && current.below === below
        ? current
        : { above, below },
    );
  }, [listRef]);

  useLayoutEffect(measure);

  useEffect(() => {
    const list = listRef.current;
    if (!list || typeof ResizeObserver === 'undefined') return;
    let height = list.clientHeight;
    const observer = new ResizeObserver(() => {
      measure();
      if (list.clientHeight === height) return;
      // The height changed, for example the iPad turned. A scroll never does it.
      height = list.clientHeight;
      showCurrentPage(list);
    });
    // The border box: `measure` changes the padding.
    observer.observe(list, { box: 'border-box' });
    // Not the groups: with the menu open they have no box.
    for (const link of list.querySelectorAll('a')) observer.observe(link);
    return () => observer.disconnect();
  }, [listRef, isPhone, measure]);

  return { ...outOfSight, measure };
}

function MoreLinks({ side }: { side: 'above' | 'below' }) {
  return (
    <span className={`admin-menu-more is-${side}`} aria-hidden="true">
      <Icon name="chevron" />
    </span>
  );
}

function AdminLayout() {
  const auth = useAuth();
  const location = useLocation();
  const navigationRef = useRef<HTMLElement>(null);
  const identityId = useId();
  const [menu, setMenu] = useState(adminMenu.read);
  const isPhone = useMediaQuery('(max-width: 760px)');
  const isClosed = menu === 'closed' && !isPhone;
  const { above, below, measure } = useMenuList(navigationRef, isPhone);

  function toggleMenu(event: MouseEvent<HTMLButtonElement>) {
    // Safari does not focus a tapped button.
    event.currentTarget.focus();
    const next = menu === 'open' ? 'closed' : 'open';
    adminMenu.remember(next);
    setMenu(next);
  }

  useEffect(() => {
    showCurrentPage(navigationRef.current);
  }, [location.pathname, menu, isPhone]);

  const signOutState = useAdminSignOut();
  /** Takes the focus when the window of the phone menu goes with its bar. */
  const currentLinkRef = {
    get current() {
      const links = navigationRef.current;
      return (
        links?.querySelector<HTMLElement>('a.active') ??
        links?.querySelector<HTMLElement>('a') ??
        null
      );
    },
  };

  const appearance = <AppearanceButton key="appearance" />;
  const signOut = (
    <AdminLogoutControl
      key="sign-out"
      state={signOutState}
      isMenuClosed={isClosed}
      describedBy={isClosed ? identityId : undefined}
    />
  );

  return (
    <div
      className={`admin-shell catalog-admin-shell${isClosed ? ' has-closed-menu' : ''}`}
    >
      <ConnectionBanner />
      <aside className={`admin-sidebar${isClosed ? ' is-closed' : ''}`}>
        {!isPhone && (
          <Button
            className="admin-menu-button"
            aria-label="Full menu"
            aria-expanded={!isClosed}
            onClick={toggleMenu}
          >
            <Icon name="menu" />
            {isClosed && <span aria-hidden="true">Menu</span>}
          </Button>
        )}
        <Brand logoSize="sidebar" />
        {isPhone ? (
          <AdminPhoneMenu
            groups={ADMIN_NAV_GROUPS}
            signOut={signOutState}
            sidebarLinkRef={currentLinkRef}
          />
        ) : (
          <>
            <div className="admin-menu-list">
              <nav
                ref={navigationRef}
                aria-label="Administrator navigation"
                onScroll={measure}
                onFocus={(event) => {
                  // Not for a tap: the link would move away from the finger.
                  if (event.target.matches(':focus-visible'))
                    bringIntoView(event.currentTarget, event.target);
                }}
              >
                {ADMIN_NAV_GROUPS.map((group, index) => {
                  const labelId = `admin-nav-${index}`;

                  return (
                    <div
                      className="admin-nav-group"
                      role="group"
                      aria-labelledby={labelId}
                      key={group.label}
                    >
                      <span className="admin-nav-label" id={labelId}>
                        {group.label}
                      </span>
                      <div className="admin-nav-group-links">
                        {group.destinations.map((destination) => (
                          <NavLink to={destination.to} key={destination.to}>
                            <Icon name={destination.icon} />
                            {destination.label}
                          </NavLink>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </nav>
              {above && <MoreLinks side="above" />}
              {below && <MoreLinks side="below" />}
            </div>
            <div className="admin-sidebar-user">
              <p className="admin-identity" id={identityId}>
                Signed in as {auth.user?.username}
              </p>
              {/* Closed, Sign out is last: it acts at once, so no link is near it. */}
              {isClosed ? [appearance, signOut] : [signOut, appearance]}
            </div>
          </>
        )}
      </aside>
      <div className="admin-workspace">
        <PageBoundary waysBack={WAYS_BACK}>
          <Outlet />
        </PageBoundary>
      </div>
    </div>
  );
}

function AdminPage({ title }: { title: string }) {
  return (
    <main className="admin-page">
      <p className="eyebrow">Administrator</p>
      <h1>{title}</h1>
      <p>This administrator area is ready for its upcoming workflow.</p>
    </main>
  );
}

export function AppRoutes() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/sign-in" element={<SignInPage />} />
        <Route path="/staff/sign-in" element={<StaffSignInPage />} />
        <Route
          element={
            <ProtectedRoute role={Role.ADMIN} signInPath="/sign-in" />
          }
        >
          <Route element={<AdminLayout />}>
            <Route
              path="/dashboard"
              element={<DashboardPage />}
            />
            <Route
              path="/inventory"
              element={<InventoryPage />}
            />
            <Route
              path="/inventory/items/new"
              element={<InventoryItemEditorPage />}
            />
            <Route
              path="/inventory/items/:id/edit"
              element={<InventoryItemEditorPage />}
            />
            <Route path="/buy-list" element={<BuyListPage />} />
            <Route path="/deliveries" element={<DeliveriesPage />} />
            <Route path="/staff" element={<StaffPage />} />
            <Route path="/schedule" element={<SchedulePage />} />
            <Route
              path="/catalog/categories"
              element={<CategoriesPage />}
            />
            <Route path="/catalog/products" element={<ProductsPage />} />
            <Route
              path="/catalog/products/new"
              element={<ProductEditorPage />}
            />
            <Route
              path="/catalog/products/:id/edit"
              element={<ProductEditorPage />}
            />
            <Route path="/reports" element={<ReportsPage />} />
            <Route
              path="/reports/expenses"
              element={<ExpensesReportPage />}
            />
            <Route
              path="/reports/expenses/sort"
              element={<SortOldExpensesPage />}
            />
            <Route
              path="/reports/daily-inventory"
              element={<DailyInventoryReportPage />}
            />
            <Route path="/compensation" element={<CompensationPage />} />
            <Route path="/journal" element={<JournalPage />} />
            <Route path="/order-history" element={<OrderHistoryPage />} />
            <Route
              path="/order-history/:id"
              element={<OrderHistoryDetailPage />}
            />
            <Route
              path="*"
              element={<AdminPage title="Administrator workspace" />}
            />
          </Route>
        </Route>
        <Route
          element={
            <ProtectedRoute
              role={Role.STAFF}
              signInPath="/staff/sign-in"
            />
          }
        >
          <Route path="/pos" element={<StaffWorkspaceLayout />}>
            <Route index element={<Navigate replace to="order" />} />
            <Route path="order" element={<TakeOrderPage />} />
            <Route path="open" element={<OpenBusinessDayPage />} />
            <Route path="opening" element={<OpeningCountPage />} />
            <Route path="closing" element={<ClosingCountPage />} />
            <Route path="restock" element={<RestockStatusPage />} />
            <Route path="movements" element={<StockMovementsPage />} />
            <Route path="orders" element={<StaffOrderHistoryPage />} />
            <Route path="cash" element={<CashAndExpensesPage />} />
            <Route path="close" element={<CloseBusinessDayPage />} />
          </Route>
        </Route>
        <Route path="/" element={<Navigate replace to={DEFAULT_ADMIN_PATH} />} />
      </Routes>
    </AuthProvider>
  );
}

export function App() {
  return (
    <AppBoundary>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </AppBoundary>
  );
}

function LockIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M8.5 10V7.5a3.5 3.5 0 0 1 7 0V10M7 10h10a1 1 0 0 1 1 1v8H6v-8a1 1 0 0 1 1-1Z" />
    </svg>
  );
}

function AlertIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 8v5m0 3.25v.01M10.3 4.9 3.5 17a2 2 0 0 0 1.74 3h13.52a2 2 0 0 0 1.74-3L13.7 4.9a1.95 1.95 0 0 0-3.4 0Z" />
    </svg>
  );
}

function EyeOpenIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z" />
      <circle cx="12" cy="12" r="2.5" />
    </svg>
  );
}

function EyeClosedIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="m4 4 16 16M10.6 6.1A9.7 9.7 0 0 1 12 6c6 0 9.5 6 9.5 6a15.6 15.6 0 0 1-2.2 2.8M6.1 7.3A15.8 15.8 0 0 0 2.5 12s3.5 6 9.5 6c1.1 0 2.1-.2 3-.5M9.9 9.8a3 3 0 0 0 4.3 4.3" />
    </svg>
  );
}
