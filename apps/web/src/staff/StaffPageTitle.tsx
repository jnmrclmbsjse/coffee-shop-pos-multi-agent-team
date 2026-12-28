import { createContext, useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** The place for the title in the POS header row, or null outside the POS. */
export const StaffTitleSlotContext = createContext<HTMLElement | null>(null);

/** The page's title. On the POS it shows in the header row. */
export function StaffPageTitle({
  id,
  children,
}: {
  id?: string;
  children: ReactNode;
}) {
  const slot = useContext(StaffTitleSlotContext);
  const title = <h1 id={id}>{children}</h1>;
  return slot ? createPortal(title, slot) : title;
}
