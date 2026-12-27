import { type ReactNode, type RefObject } from 'react';
import { Button } from './Button';
import { Dialog } from './Dialog';
import { Notice } from './Notice';

/** Asks before something is deleted for good. A failure stays in the window. */
export function ConfirmDialog({
  title,
  action,
  cancel = 'Cancel',
  busy,
  error,
  returnFocusRef,
  onConfirm,
  onClose,
  children,
}: {
  title: ReactNode;
  /** The words on the red button. */
  action: ReactNode;
  cancel?: ReactNode;
  busy: boolean;
  error?: string;
  returnFocusRef?: RefObject<HTMLElement | null>;
  onConfirm: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <Dialog
      role="alertdialog"
      title={title}
      busy={busy}
      returnFocusRef={returnFocusRef}
      onClose={onClose}
      actions={
        <>
          <Button
            onClick={() => {
              if (!busy) onClose();
            }}
          >
            {cancel}
          </Button>
          <Button kind="danger" busy={busy} onClick={onConfirm}>
            {action}
          </Button>
        </>
      }
    >
      {error && <Notice tone="danger" title={error} />}
      {children}
    </Dialog>
  );
}
