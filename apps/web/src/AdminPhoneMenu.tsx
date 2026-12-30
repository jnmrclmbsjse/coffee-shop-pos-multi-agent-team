import {
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type RefObject,
} from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { UcmLogo } from './Logo';
import { useAuth } from './auth/AuthContext';
import { AdminLogoutControl, type AdminSignOut } from './auth/LogoutControls';
import { isCurrentDestination } from './staff/PosMenu';
import { Dialog } from './ui/Dialog';
import { Icon } from './ui/Icon';
import { AppearanceButton } from './ui/ThemeChoice';

interface DestinationGroup {
  label: string;
  destinations: readonly {
    to: string;
    label: string;
    icon: ComponentProps<typeof Icon>['name'];
  }[];
}

/** The bar at the bottom of a phone: the first group, and Menu for every page. */
export function AdminPhoneMenu({
  groups,
  signOut,
  sidebarLinkRef,
}: {
  groups: readonly DestinationGroup[];
  signOut: AdminSignOut;
  /** The focus goes here when the phone turns and the bar is gone. */
  sidebarLinkRef: RefObject<HTMLElement | null>;
}) {
  const { key, pathname } = useLocation();
  const shownKeyRef = useRef(key);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const [isOpened, setOpened] = useState(false);
  // A sign-out can start beside the page, before the phone turns.
  const open = isOpened || signOut.busy || signOut.error !== '';
  const elsewhere = groups
    .slice(1)
    .flatMap((group) => group.destinations)
    .find((destination) => isCurrentDestination(pathname, destination.to));

  function close() {
    setOpened(false);
    signOut.dismiss();
  }

  // Also for the Back button of the phone.
  useEffect(() => {
    if (shownKeyRef.current === key) return;
    shownKeyRef.current = key;
    close();
  }, [key]);

  return (
    <>
      <nav className="admin-phone-bar" aria-label="Administrator navigation">
        {groups[0]?.destinations.map((destination) => (
          <NavLink
            className="admin-phone-item"
            to={destination.to}
            key={destination.to}
          >
            <Icon name={destination.icon} />
            <span>{destination.label}</span>
          </NavLink>
        ))}
        <button
          ref={menuButtonRef}
          className={`admin-phone-item is-menu${elsewhere ? ' is-here' : ''}`}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpened(true)}
        >
          <Icon name="menu" />
          <span>Menu</span>
          {elsewhere && (
            <>
              <span className="sr-only">, current page: </span>
              <span className="admin-phone-here">{elsewhere.label}</span>
            </>
          )}
        </button>
      </nav>
      {open && (
        <AdminMenuWindow
          groups={groups}
          signOut={signOut}
          returnFocusRef={menuButtonRef}
          fallbackFocusRef={sidebarLinkRef}
          onClose={close}
        />
      )}
    </>
  );
}

function AdminMenuWindow({
  groups,
  signOut,
  returnFocusRef,
  fallbackFocusRef,
  onClose,
}: {
  groups: readonly DestinationGroup[];
  signOut: AdminSignOut;
  /** Not always what opened it: a sign-out can start beside the page. */
  returnFocusRef: RefObject<HTMLElement | null>;
  fallbackFocusRef: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const auth = useAuth();
  const id = useId();

  return (
    <Dialog
      title={
        <span className="admin-phone-menu-title">
          <span aria-hidden="true">
            <UcmLogo size="mobile-nav" />
          </span>
          Menu
        </span>
      }
      description={`Signed in as ${auth.user?.username}`}
      wide
      busy={signOut.busy}
      returnFocusRef={returnFocusRef}
      fallbackFocusRef={fallbackFocusRef}
      onClose={onClose}
      startAction={<AppearanceButton />}
      actions={<AdminLogoutControl state={signOut} />}
    >
      <nav className="pos-menu admin-phone-pages" aria-label="All pages">
        {groups.map((group, index) => (
          <div
            key={group.label}
            role="group"
            aria-labelledby={`${id}-${index}`}
          >
            <h3 id={`${id}-${index}`}>{group.label}</h3>
            <ul>
              {group.destinations.map((destination) => (
                <li key={destination.to}>
                  <NavLink
                    className="staff-nav-item"
                    to={destination.to}
                    onClick={onClose}
                  >
                    {destination.label}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
    </Dialog>
  );
}
