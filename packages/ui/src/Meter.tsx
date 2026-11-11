import { useId } from 'react';

export interface MeterProps {
  readonly label: string;
  readonly value: number;
  readonly max: number;
  /** The value in words, shown next to the label: `7.5 of 15 kg`. */
  readonly valueText?: string;
}

/** A bar for a quantity with a known range: cargo, fuel, scan charges, a cooldown. */
export function Meter({ label, value, max, valueText }: MeterProps) {
  const labelId = useId();
  const share = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  return (
    <div className="dp-meter">
      <div className="dp-meter__caption">
        <span id={labelId}>{label}</span>
        {valueText === undefined ? null : <span>{valueText}</span>}
      </div>
      <div
        className="dp-meter__track"
        role="meter"
        aria-labelledby={labelId}
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={valueText}
      >
        <div className="dp-meter__fill" style={{ width: `${Math.round(share * 100)}%` }} />
      </div>
    </div>
  );
}
