import { useState } from 'react';

/** Where a tooltip opens, seen from the element it explains. */
export type TooltipSide = 'top' | 'bottom' | 'left' | 'right';

export interface TipDismiss {
  /** Value of `data-dismissed` on the tooltip root: present while the tooltip is dismissed. */
  readonly dismissed: '' | undefined;
  /** Hides the tooltip when the key is Escape. */
  readonly dismissOnEscape: (event: { readonly key: string }) => void;
  /** Lets the tooltip show again, once the pointer or the focus has left. */
  readonly restore: () => void;
}

/**
 * Escape hides a tooltip without moving the pointer or the focus (WCAG 1.4.13); it can show
 * again once the pointer or the focus has left the element.
 */
export function useTipDismiss(): TipDismiss {
  const [dismissed, setDismissed] = useState(false);
  return {
    dismissed: dismissed ? '' : undefined,
    dismissOnEscape: (event) => {
      if (event.key === 'Escape') setDismissed(true);
    },
    restore: () => {
      setDismissed(false);
    },
  };
}
