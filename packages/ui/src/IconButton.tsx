import type { ButtonHTMLAttributes, ReactNode } from 'react';

import { useTipDismiss, type TooltipSide } from './tip.ts';

export interface IconButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'type' | 'children' | 'title' | 'aria-label' | 'aria-labelledby'
> {
  /** What the button does or opens, in a word or two: its accessible name and its tooltip. */
  readonly label: string;
  /** One icon of the set. It is decorative: the label names the button. */
  readonly icon: ReactNode;
  /** The key that does the same, shown in the tooltip: `M`, `Tab`, `Esc`. */
  readonly keyHint?: string | undefined;
  /** Where the tooltip opens. Default: above the button. */
  readonly tooltipSide?: TooltipSide | undefined;
}

/** Key names as `aria-keyshortcuts` spells them, where the hint is shorter. */
const SHORTCUT_NAMES: Readonly<Record<string, string>> = { Esc: 'Escape' };

/**
 * A square button with one icon: the dock, the close button of a sheet, the info button.
 * Its name is required and shows as a tooltip on hover and keyboard focus, with its key.
 * Pass `aria-pressed` or `aria-expanded` for a toggle; the button turns over while on.
 */
export function IconButton({
  label,
  icon,
  keyHint,
  tooltipSide = 'top',
  className,
  onKeyDown,
  onBlur,
  ...rest
}: IconButtonProps) {
  const tip = useTipDismiss();
  const classes = ['dp-icon-button', className].filter(Boolean).join(' ');
  return (
    <span
      className="dp-tip dp-icon-button__tip"
      data-side={tooltipSide}
      data-dismissed={tip.dismissed}
      onMouseLeave={tip.restore}
    >
      <button
        {...rest}
        type="button"
        className={classes}
        aria-label={label}
        aria-keyshortcuts={keyHint === undefined ? undefined : (SHORTCUT_NAMES[keyHint] ?? keyHint)}
        onKeyDown={(event) => {
          onKeyDown?.(event);
          tip.dismissOnEscape(event);
        }}
        onBlur={(event) => {
          onBlur?.(event);
          tip.restore();
        }}
      >
        {icon}
      </button>
      <span className="dp-tip__bubble" aria-hidden="true">
        {label}
        {keyHint === undefined ? null : <kbd className="dp-tip__key">{keyHint}</kbd>}
      </span>
    </span>
  );
}
