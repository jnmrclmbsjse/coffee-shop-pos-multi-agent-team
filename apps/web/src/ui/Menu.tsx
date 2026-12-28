import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { Button } from './Button';

export interface MenuItem {
  label: string;
  /** Leave it out when the action is not available, and say why in `note`. */
  onSelect?: () => void;
  note?: string;
}

/**
 * The actions that do not need a button of their own. The list opens over the
 * page, so a table that scrolls sideways does not cut it off.
 */
export function Menu({
  label,
  items,
}: {
  /** The button's spoken name. It shows "More". */
  label: string;
  items: readonly MenuItem[];
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const button = buttonRef.current;
    const list = listRef.current;
    if (!open || !button || !list) return;

    function place() {
      const box = button!.getBoundingClientRect();
      const below = box.bottom + 4;
      const fits = below + list!.offsetHeight <= window.innerHeight;
      list!.style.top = `${fits ? below : Math.max(4, box.top - 4 - list!.offsetHeight)}px`;
      list!.style.left = `${Math.max(4, box.right - list!.offsetWidth)}px`;
    }
    function closeOutside(event: PointerEvent) {
      const target = event.target as Node;
      if (!list!.contains(target) && !button!.contains(target)) setOpen(false);
    }

    place();
    list
      .querySelector<HTMLElement>('[role="menuitem"]')
      ?.focus({ preventScroll: true });
    document.addEventListener('pointerdown', closeOutside, true);
    // It follows its button. Closing instead would lose the menu to the last
    // of a scroll that was still running when the button was tapped.
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      document.removeEventListener('pointerdown', closeOutside, true);
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open]);

  function closeToButton() {
    setOpen(false);
    buttonRef.current?.focus();
  }

  function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      closeToButton();
      return;
    }
    if (event.key === 'Tab') {
      // From the button, Tab goes on to what follows the row's menu.
      closeToButton();
      return;
    }
    const all = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'),
    );
    const at = all.indexOf(document.activeElement as HTMLElement);
    const next = {
      ArrowDown: (at + 1) % all.length,
      ArrowUp: (at - 1 + all.length) % all.length,
      Home: 0,
      End: all.length - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    all[next]?.focus();
  }

  return (
    <>
      <Button
        ref={buttonRef}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((current) => !current)}
      >
        More
      </Button>
      {open &&
        createPortal(
          <div
            className="ui-menu"
            role="menu"
            id={id}
            ref={listRef}
            aria-label={label}
            onKeyDown={moveFocus}
          >
            {items.map((item) => (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                tabIndex={-1}
                aria-disabled={item.onSelect ? undefined : true}
                onClick={() => {
                  if (!item.onSelect) return;
                  // First, so a window the item opens gives focus back to it.
                  closeToButton();
                  item.onSelect();
                }}
              >
                {item.label}
                {item.note && <small>{item.note}</small>}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
