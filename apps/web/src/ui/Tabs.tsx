import type { ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { useAddress } from './useAddress';

/** Tabs that are pages of their own. */
export function TabLinks({
  label,
  tabs,
}: {
  label: string;
  tabs: readonly { to: string; label: string; end?: boolean }[];
}) {
  return (
    <nav className="ui-tabs" aria-label={label}>
      {tabs.map((tab) => (
        <NavLink key={tab.to} to={tab.to} end={tab.end}>
          {tab.label}
        </NavLink>
      ))}
    </nav>
  );
}

/** Tabs inside one page. Pair with `useTab`. */
export function Tabs<T extends string>({
  label,
  tabs,
  value,
  onChange,
  disabled,
}: {
  label: string;
  tabs: readonly { value: T; label: ReactNode }[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <nav className="ui-tabs" aria-label={label}>
      {tabs.map((tab) => (
        <button
          key={tab.value}
          type="button"
          aria-current={tab.value === value ? 'page' : undefined}
          disabled={disabled}
          onClick={() => onChange(tab.value)}
        >
          {tab.label}
        </button>
      ))}
    </nav>
  );
}

/**
 * The selected tab from `?tab=`. The first value is the default. Third comes the
 * page's address, for a page that keeps more there.
 */
export function useTab<T extends string>(values: readonly [T, ...T[]]) {
  const address = useAddress();
  const [params, update] = address;
  const asked = params.get('tab');
  const tab = values.find((value) => value === asked) ?? values[0];
  return [
    tab,
    (next: T) => update({ tab: next === values[0] ? undefined : next }),
    address,
  ] as const;
}
