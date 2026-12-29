import { useEffect, useId, useState, type ComponentProps } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { UcmLogo } from './Logo';
import { useAuth } from './auth/AuthContext';
import { AdminLogoutControl } from './auth/LogoutControls';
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
}: {
  groups: readonly DestinationGroup[];
}) {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const elsewhere = groups
    .slice(1)
    .flatMap((group) => group.destinations)
    .find((destination) => isCurrentDestination(pathname, destination.to));

  // Also for the Back button of the phone.
  useEffect(() => setOpen(false), [pathname]);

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
          className={`admin-phone-item is-menu${elsewhere ? ' is-here' : ''}`}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen(true)}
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
      {open && <AdminMenuWindow groups={groups} onClose={() => setOpen(false)} />}
    </>
  );
}

function AdminMenuWindow({
  groups,
  onClose,
}: {
  groups: readonly DestinationGroup[];
  onClose: () => void;
}) {
  const auth = useAuth();
  const id = useId();
  const [signingOut, setSigningOut] = useState(false);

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
      busy={signingOut}
      onClose={onClose}
      startAction={<AppearanceButton />}
      actions={<AdminLogoutControl onBusyChange={setSigningOut} />}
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
