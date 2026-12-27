import { useId } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { StaffLogoutControl } from '../auth/LogoutControls';
import { Dialog } from '../ui/Dialog';

interface StaffDestination {
  label: string;
  to: string;
  requiresOpenDay: boolean;
}

const STAFF_DESTINATIONS: readonly {
  label: string;
  links: readonly StaffDestination[];
}[] = [
  {
    label: 'Sell',
    links: [
      { label: 'Take Order', to: '/pos/order', requiresOpenDay: false },
      { label: 'Order History', to: '/pos/orders', requiresOpenDay: false },
    ],
  },
  {
    label: 'Stock',
    links: [
      { label: 'Opening', to: '/pos/opening', requiresOpenDay: true },
      { label: 'Closing', to: '/pos/closing', requiresOpenDay: true },
      { label: 'Restock', to: '/pos/restock', requiresOpenDay: true },
      {
        label: 'Deliveries & Wastage',
        to: '/pos/movements',
        requiresOpenDay: true,
      },
    ],
  },
  {
    label: 'Cash',
    links: [
      { label: 'Cash & Expenses', to: '/pos/cash', requiresOpenDay: true },
    ],
  },
  {
    label: 'Day',
    links: [
      { label: 'Open Day', to: '/pos/open', requiresOpenDay: false },
      { label: 'Close Day', to: '/pos/close', requiresOpenDay: false },
    ],
  },
];

export function isCurrentDestination(
  pathname: string,
  destination: string,
): boolean {
  return pathname === destination || pathname.startsWith(`${destination}/`);
}

function LockIcon() {
  return (
    <svg className="staff-nav-lock" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M8.5 10V7.5a3.5 3.5 0 0 1 7 0V10M7 10h10a1 1 0 0 1 1 1v8H6v-8a1 1 0 0 1 1-1Z" />
    </svg>
  );
}

function DestinationLink({
  destination,
  dayIsOpen,
  onChoose,
}: {
  destination: StaffDestination;
  dayIsOpen: boolean;
  onChoose: () => void;
}) {
  const { pathname } = useLocation();

  if (destination.requiresOpenDay && !dayIsOpen) {
    return (
      <span
        className="staff-nav-item is-unavailable"
        role="link"
        aria-disabled="true"
        aria-current={
          isCurrentDestination(pathname, destination.to) ? 'page' : undefined
        }
        aria-label={`${destination.label}, unavailable until a business day is open`}
      >
        <LockIcon />
        <span>{destination.label}</span>
      </span>
    );
  }

  return (
    <NavLink className="staff-nav-item" to={destination.to} onClick={onChoose}>
      {destination.label}
    </NavLink>
  );
}

export function PosMenu({
  dayStatus,
  dayIsOpen,
  onClose,
}: {
  dayStatus: string;
  dayIsOpen: boolean;
  onClose: () => void;
}) {
  const auth = useAuth();
  const id = useId();

  return (
    <Dialog
      title="Menu"
      description={
        dayIsOpen ? dayStatus : `${dayStatus} Locked screens need an open day.`
      }
      wide
      onClose={onClose}
      startAction={
        <p className="pos-menu-user">
          Signed in as {auth.user?.displayName ?? auth.user?.username}
        </p>
      }
      actions={<StaffLogoutControl />}
    >
      <nav className="pos-menu" aria-label="Staff workspace">
        {STAFF_DESTINATIONS.map((group) => (
          <div
            key={group.label}
            role="group"
            aria-labelledby={`${id}-${group.label}`}
          >
            <h3 id={`${id}-${group.label}`}>{group.label}</h3>
            <ul>
              {group.links.map((destination) => (
                <li key={destination.to}>
                  <DestinationLink
                    destination={destination}
                    dayIsOpen={dayIsOpen}
                    onChoose={onClose}
                  />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
    </Dialog>
  );
}
