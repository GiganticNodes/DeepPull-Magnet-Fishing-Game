import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { IconButton } from './IconButton.tsx';
import { CloseIcon } from './icons/index.tsx';
import { MossTuft } from './ornaments.tsx';

export interface DialogProps {
  /** Whether the dialog is open. Closed, it is not in the page. */
  readonly open: boolean;
  /** The name of the dialog, on its title plank: `Secret`, `Public`. */
  readonly title: string;
  /** Called by the close button, by Escape, and by a click on the dimmed page around it. */
  readonly onClose: () => void;
  readonly children: ReactNode;
  /**
   * Where the focus goes when the dialog closes. Default: the element that had the focus when it
   * opened. Pass the opener when a click may not focus it (Safari does not focus clicked buttons).
   */
  readonly returnFocus?: HTMLElement | null | undefined;
  /** Name of the close button. Default: `Close`. */
  readonly closeLabel?: string | undefined;
  readonly className?: string | undefined;
}

/** What Tab can reach inside the dialog. */
const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function focusablesIn(panel: HTMLElement): HTMLElement[] {
  return Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (element) => !element.hidden && element.closest('[inert]') === null,
  );
}

/**
 * A modal dialog: a riveted sand slab in the middle of the window over a dimmed page, its title
 * on a brick plank across the top edge, a brick close button, and the content. It is for a short
 * read that should not push the page around. Escape, the close button, and a click on the dimmed
 * page close it. The focus moves into it when it opens, stays in it while it is open, and goes
 * back to the opener when it closes.
 */
export function Dialog({
  open,
  title,
  onClose,
  children,
  returnFocus,
  closeLabel = 'Close',
  className,
}: DialogProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  // Read when the dialog closes, so an opener passed while it is open still counts.
  const returnFocusRef = useRef(returnFocus);
  useEffect(() => {
    returnFocusRef.current = returnFocus;
  });

  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panel?.focus({ preventScroll: true });

    // Keep the focus in the dialog: anything that lands outside it is pulled back.
    const keepFocusInside = (event: FocusEvent) => {
      const target = event.target;
      if (panel === null || !(target instanceof Node) || panel.contains(target)) return;
      panel.focus({ preventScroll: true });
    };
    document.addEventListener('focusin', keepFocusInside);

    return () => {
      document.removeEventListener('focusin', keepFocusInside);
      const back = returnFocusRef.current ?? opener;
      if (back?.isConnected === true) back.focus({ preventScroll: true });
    };
  }, [open]);

  if (!open) return null;

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
      // Handled here, so a sheet under the dialog keeps its own Escape for later.
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    const panel = panelRef.current;
    if (event.key !== 'Tab' || panel === null) return;
    const focusables = focusablesIn(panel);
    const first = focusables[0];
    const last = focusables.at(-1);
    if (first === undefined || last === undefined) {
      event.preventDefault();
      return;
    }
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === panel)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const classes = ['dp-dialog__panel', className].filter(Boolean).join(' ');
  return createPortal(
    <div className="dp-dialog" onKeyDown={onKeyDown}>
      <div className="dp-dialog__backdrop" aria-hidden="true" onClick={onClose} />
      <div
        ref={panelRef}
        className={classes}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <header className="dp-dialog__header">
          <MossTuft className="dp-dialog__moss" size={34} />
          <h2 id={titleId} className="dp-dialog__title">
            {title}
          </h2>
          <IconButton
            label={closeLabel}
            icon={<CloseIcon />}
            keyHint="Esc"
            tooltipSide="left"
            onClick={onClose}
          />
        </header>
        <div className="dp-dialog__body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
