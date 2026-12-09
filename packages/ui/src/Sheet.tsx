import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

import { IconButton } from './IconButton.tsx';
import { CloseIcon, InfoIcon } from './icons/index.tsx';
import { MossTuft } from './ornaments.tsx';

/** How long a sheet takes to leave, in milliseconds: `--dp-motion-out` in styles.css. */
export const SHEET_EXIT_MS = 120;

export interface SheetProps {
  /** Whether the sheet is open. It slides out before it leaves the page. */
  readonly open: boolean;
  /** The name of the sheet: `Merchant`, `Inventory`. */
  readonly title: string;
  /** Called by the close button and by Escape. */
  readonly onClose: () => void;
  readonly children: ReactNode;
  /** The one action of the sheet, at its foot: one Button. */
  readonly footer?: ReactNode;
  /** One line of help, shown behind the info button of the header. */
  readonly help?: string | undefined;
  /** Name of the close button. Default: `Close`. */
  readonly closeLabel?: string | undefined;
  readonly className?: string | undefined;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * A sand slab: a side sheet on wide screens and a bottom sheet on phones, its title on a brick
 * plank across the top edge. Title, close button, content, and
 * one footer action. It leaves the world visible and usable, so it is not modal. Escape closes
 * it; focus moves into it when it opens and back to where it was when it closes.
 */
export function Sheet({
  open,
  title,
  onClose,
  children,
  footer,
  help,
  closeLabel = 'Close',
  className,
}: SheetProps) {
  const titleId = useId();
  const helpId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const [present, setPresent] = useState(open);
  const [helpShown, setHelpShown] = useState(false);

  // Opening puts the sheet in the page at once; closing keeps it there for its exit.
  if (open && !present) {
    setPresent(true);
    setHelpShown(false);
  }
  const closing = present && !open;

  useEffect(() => {
    if (!closing) return;
    const timer = setTimeout(
      () => {
        setPresent(false);
      },
      prefersReducedMotion() ? 0 : SHEET_EXIT_MS,
    );
    return () => {
      clearTimeout(timer);
    };
  }, [closing]);

  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panel?.focus({ preventScroll: true });
    return () => {
      // Give focus back only when it is still in the sheet, or lost with it.
      const active = document.activeElement;
      const lost = active === null || active === document.body;
      const inside = active !== null && panel?.contains(active) === true;
      if ((lost || inside) && opener?.isConnected === true) opener.focus();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      onClose();
    };
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [open, onClose]);

  if (!present) return null;

  const classes = ['dp-sheet', className].filter(Boolean).join(' ');
  const hasHelp = help !== undefined && help !== '';
  return (
    <div
      ref={panelRef}
      className={classes}
      role="dialog"
      aria-labelledby={titleId}
      tabIndex={-1}
      data-state={closing ? 'closing' : 'open'}
      inert={closing}
    >
      <header className="dp-sheet__header">
        <MossTuft className="dp-sheet__moss" size={40} />
        <h2 id={titleId} className="dp-sheet__title">
          {title}
        </h2>
        {hasHelp ? (
          <IconButton
            label="Help"
            icon={<InfoIcon />}
            tooltipSide="bottom"
            aria-expanded={helpShown}
            aria-controls={helpId}
            onClick={() => {
              setHelpShown((shown) => !shown);
            }}
          />
        ) : null}
        <IconButton
          label={closeLabel}
          icon={<CloseIcon />}
          keyHint="Esc"
          tooltipSide="left"
          onClick={onClose}
        />
      </header>
      {hasHelp ? (
        <p id={helpId} className="dp-sheet__help" hidden={!helpShown}>
          {help}
        </p>
      ) : null}
      <div className="dp-sheet__body">{children}</div>
      {footer === undefined || footer === null ? null : (
        <div className="dp-sheet__footer">{footer}</div>
      )}
    </div>
  );
}
