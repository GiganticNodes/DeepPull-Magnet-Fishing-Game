import type { ReactNode } from 'react';

import { useTipDismiss, type TooltipSide } from './tip.ts';

export interface GaugeProps {
  /** What the gauge measures: `Fuel`, `Cargo`. */
  readonly label: string;
  /** One icon of the set. It is decorative: the label names the gauge. */
  readonly icon: ReactNode;
  readonly value: number;
  readonly max: number;
  /** The exact value, already formatted: `1.2 / 15 kg`. It is in the name and the tooltip. */
  readonly valueText: string;
  /** Shows the exact value next to the bar too, for the one gauge that needs it at a glance. */
  readonly showValue?: boolean | undefined;
  /** Where the tooltip opens. Default: below. */
  readonly tooltipSide?: TooltipSide | undefined;
}

/**
 * A thin bar with an icon for a quantity with a known range: cargo, fuel. The exact value is
 * in its accessible name and in a tooltip on hover and keyboard focus.
 */
export function Gauge({
  label,
  icon,
  value,
  max,
  valueText,
  showValue = false,
  tooltipSide = 'bottom',
}: GaugeProps) {
  const tip = useTipDismiss();
  const bounded = max > 0 ? Math.min(max, Math.max(0, value)) : 0;
  const share = max > 0 ? bounded / max : 0;
  return (
    <div
      className="dp-gauge dp-tip"
      data-side={tooltipSide}
      data-dismissed={tip.dismissed}
      role="meter"
      tabIndex={0}
      aria-label={`${label} ${valueText}`}
      aria-valuemin={0}
      aria-valuemax={Math.max(0, max)}
      aria-valuenow={bounded}
      aria-valuetext={valueText}
      onKeyDown={tip.dismissOnEscape}
      onBlur={tip.restore}
      onMouseLeave={tip.restore}
    >
      <span className="dp-gauge__icon" aria-hidden="true">
        {icon}
      </span>
      <span className="dp-gauge__track">
        <span className="dp-gauge__fill" style={{ width: `${Math.round(share * 100)}%` }} />
      </span>
      {showValue ? <span className="dp-gauge__value">{valueText}</span> : null}
      <span className="dp-tip__bubble" aria-hidden="true">
        {label} {valueText}
      </span>
    </div>
  );
}
