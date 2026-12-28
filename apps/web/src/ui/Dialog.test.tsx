import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState, type FormEvent } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Button } from './Button';
import { Dialog } from './Dialog';
import { Field } from './Field';

function Example({
  busy = false,
  focusField = false,
  onSave = () => undefined,
}: {
  busy?: boolean;
  focusField?: boolean;
  onSave?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Open</Button>
      {open && (
        <Dialog
          title="Edit shift"
          busy={busy}
          initialFocusRef={focusField ? inputRef : undefined}
          onClose={() => setOpen(false)}
          onSubmit={(event) => {
            event.preventDefault();
            onSave();
          }}
          actions={
            <>
              <Button onClick={() => setOpen(false)}>Cancel</Button>
              <Button kind="primary" type="submit" busy={busy}>
                Save
              </Button>
            </>
          }
        >
          <p>Times are in shop time.</p>
          <Field label="Start" help="Shop time" error="Enter a time" required>
            {(control) => <input {...control} ref={inputRef} />}
          </Field>
        </Dialog>
      )}
    </>
  );
}

async function openWindow() {
  const opener = screen.getByRole('button', { name: 'Open' });
  await userEvent.click(opener);
  return { opener, dialog: screen.getByRole('dialog', { name: 'Edit shift' }) };
}

describe('Dialog', () => {
  it('Dialog_WhenOpened_StartsOnTheHeading', async () => {
    render(<Example />);
    await openWindow();
    expect(screen.getByRole('heading', { name: 'Edit shift' })).toHaveFocus();
  });

  it('Dialog_WithAFirstField_StartsThere', async () => {
    render(<Example focusField />);
    await openWindow();
    expect(screen.getByLabelText(/Start/)).toHaveFocus();
  });

  it.each(['Esc', 'Close', 'Cancel'])(
    'Dialog_WhenClosedWith%s_ReturnsFocusToOpener',
    async (way) => {
      render(<Example />);
      const { opener } = await openWindow();
      if (way === 'Esc') await userEvent.keyboard('{Escape}');
      else await userEvent.click(screen.getByRole('button', { name: way }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(opener).toHaveFocus();
    },
  );

  it('Dialog_WhenTabbing_KeepsFocusInside', async () => {
    render(<Example />);
    await openWindow();
    await userEvent.tab({ shift: true });
    expect(screen.getByRole('button', { name: 'Save' })).toHaveFocus();
    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
  });

  it('Dialog_WhileSaving_StaysOpenAndSendsNothing', async () => {
    const onSave = vi.fn();
    render(<Example busy onSave={onSave} />);
    const { dialog } = await openWindow();
    await userEvent.keyboard('{Escape}');
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await userEvent.type(screen.getByLabelText(/Start/), 'x{Enter}');
    expect(dialog).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('Field_WithHelpAndError_DescribesItsControl', async () => {
    render(<Example />);
    await openWindow();
    const input = screen.getByLabelText(/Start/);
    expect(input).toHaveAccessibleDescription('Shop time Enter a time');
    expect(input).toBeInvalid();
    expect(input).toBeRequired();
  });

  it('Dialog_AfterATapOnText_StillClosesWithEsc', async () => {
    render(<Example />);
    await openWindow();
    await userEvent.click(screen.getByText('Times are in shop time.'));
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('Dialog_AfterATapOutside_KeepsFocusInside', async () => {
    render(<Example />);
    const { dialog } = await openWindow();
    await userEvent.click(dialog.parentElement!);
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
  });

  it('Dialog_OpenedByAButtonSafariDidNotFocus_StillReturnsFocusToIt', async () => {
    render(<Example />);
    const opener = screen.getByRole('button', { name: 'Open' });
    fireEvent.pointerDown(opener);
    fireEvent.click(opener);
    expect(opener).not.toHaveFocus();
    await userEvent.click(screen.getByText('Times are in shop time.'));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(opener).toHaveFocus();
  });

  it('Dialog_InsideAnotherForm_SendsOnlyItselfAndFreesThePage', async () => {
    const outer = vi.fn((event: FormEvent) => event.preventDefault());
    const inner = vi.fn((event: FormEvent) => event.preventDefault());
    function Nested() {
      const [open, setOpen] = useState(true);
      const [confirming, setConfirming] = useState(false);
      if (!open) return null;
      return (
        <Dialog title="Edit item" onClose={() => setOpen(false)} onSubmit={outer}>
          <Button onClick={() => setConfirming(true)}>Remove</Button>
          {confirming && (
            <Dialog
              title="Remove item?"
              onClose={() => setConfirming(false)}
              onSubmit={(event) => {
                inner(event);
                setOpen(false);
              }}
              actions={
                <Button kind="danger" type="submit">
                  Confirm
                </Button>
              }
            />
          )}
        </Dialog>
      );
    }
    render(<Nested />);
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(document.body.style.overflow).toBe('hidden');
    await userEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(inner).toHaveBeenCalledTimes(1);
    expect(outer).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.body.style.overflow).toBe('');
  });

  it('Dialog_WhenTheFocusedControlIsRemoved_StillClosesWithEsc', async () => {
    function Rows() {
      const [open, setOpen] = useState(true);
      const [row, setRow] = useState(true);
      return open ? (
        <Dialog title="Rows" onClose={() => setOpen(false)}>
          {row && <Button onClick={() => setRow(false)}>Remove row</Button>}
        </Dialog>
      ) : null;
    }
    render(<Rows />);
    await userEvent.click(screen.getByRole('button', { name: 'Remove row' }));
    expect(document.body).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('Dialog_OpenOnFirstRender_KeepsItsPlaceAndItsText', async () => {
    const page = () => (
      <div className="staff-inventory-shell">
        <Dialog title="Pick a cashier" onClose={() => undefined}>
          <input aria-label="Name" />
        </Dialog>
      </div>
    );
    const { rerender } = render(page());
    await userEvent.type(screen.getByLabelText('Name'), 'Mara');
    rerender(page());
    expect(screen.getByLabelText('Name')).toHaveValue('Mara');
    expect(
      screen.getByRole('dialog').closest('.staff-inventory-shell'),
    ).not.toBeNull();
  });

  it('Dialog_OnThePos_OpensInsideThePosFrame', async () => {
    render(
      <div className="staff-inventory-shell">
        <Example />
      </div>,
    );
    const { dialog } = await openWindow();
    expect(dialog.closest('.staff-inventory-shell')).not.toBeNull();
  });

  it.each(['removed', 'disabled'])(
    'Dialog_WhenTheOpenerIs%s_FocusesTheFallback',
    async (change) => {
      function Example() {
        const headingRef = useRef<HTMLHeadingElement>(null);
        const [open, setOpen] = useState(false);
        const [gone, setGone] = useState(false);
        return (
          <>
            <h2 ref={headingRef} tabIndex={-1}>
              Order #1
            </h2>
            {!(gone && change === 'removed') && (
              <Button disabled={gone} onClick={() => setOpen(true)}>
                Edit
              </Button>
            )}
            {open && (
              <Dialog
                title="Edit item"
                fallbackFocusRef={headingRef}
                onClose={() => {
                  setGone(true);
                  setOpen(false);
                }}
              />
            )}
          </>
        );
      }
      render(<Example />);
      await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
      await userEvent.keyboard('{Escape}');
      expect(screen.getByRole('heading', { name: 'Order #1' })).toHaveFocus();
    },
  );
});
