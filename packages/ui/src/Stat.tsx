import type { ReactNode } from 'react';

import type { TooltipSide } from './tip.ts';

export interface StatProps {
  /** What the value is: read before the value, and shown as a tooltip on hover. */
  readonly label: string;
  /** One icon of the set. It is decorative: the label names the value. */
  readonly icon: ReactNode;
  /** The value, already formatted: `19,200`. */
  readonly value: ReactNode;
  /** The unit after the value: `kg`. Leave it out where the icon is the unit, as for coins. */
  readonly unit?: string | undefined;
  /** `xl` for the key value of the HUD, the coin balance. */
  readonly size?: 'md' | 'xl' | undefined;
  /** `brass` marks the coin balance and nothing else. */
  readonly tone?: 'default' | 'brass' | undefined;
  /** Where the hover tooltip opens. Default: below. */
  readonly tooltipSide?: TooltipSide | undefined;
}

/** One value with its icon and unit: coins, detector charges, maps. */
export function Stat({
  label,
  icon,
  value,
  unit,
  size = 'md',
  tone = 'default',
  tooltipSide = 'bottom',
}: StatProps) {
  const classes = [
    'dp-stat',
    'dp-tip',
    `dp-stat--${size}`,
    tone === 'brass' ? 'dp-stat--brass' : undefined,
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <span className={classes} data-side={tooltipSide}>
      <span className="dp-stat__icon" aria-hidden="true">
        {icon}
      </span>
      <span className="dp-sr-only">{label} </span>
      <span className="dp-stat__value">{value}</span>
      {unit === undefined ? null : <span className="dp-stat__unit">{unit}</span>}
      <span className="dp-tip__bubble" aria-hidden="true">
        {label}
      </span>
    </span>
  );
}
