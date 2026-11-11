import { useId, type ReactNode } from 'react';

import { CargoIcon } from './icons/index.tsx';
import { tierLabel, type TierTone } from './tones.ts';

export interface TagProps {
  /** What was found or sold: `Royal Crown`, `Sold`. */
  readonly title: string;
  /** The value, already formatted: `5,000`. */
  readonly value: ReactNode;
  /** The unit after the value. Default: `coins`. An empty string shows none. */
  readonly unit?: string | undefined;
  /** Rarity: its color on the edge of the tag, with its name written there. */
  readonly tier?: TierTone | undefined;
  /** The weight, already formatted: `2.1 kg`. */
  readonly weight?: string | undefined;
  /** Heading level of the title. */
  readonly level?: 2 | 3 | 4 | undefined;
  /**
   * The tag swings once when it appears, unless the player prefers reduced motion. Give a new
   * tag a new `key` so that it swings again.
   */
  readonly swing?: boolean | undefined;
}

/** The string tied through the punched hole, from the knot it hangs from. */
function TagString() {
  const strands = 'M12 0v6M12 6 9 48M12 6l3 42';
  return (
    <svg
      className="dp-tag__string"
      width="24"
      height="48"
      viewBox="0 0 24 48"
      fill="none"
      strokeLinecap="round"
      aria-hidden="true"
      focusable="false"
    >
      <path className="dp-tag__string-under" d={strands} strokeWidth="3.5" />
      <path className="dp-tag__string-over" d={strands} strokeWidth="1.5" />
      <circle className="dp-tag__knot" cx="12" cy="6" r="2.25" strokeWidth="1" />
    </svg>
  );
}

/**
 * The catch tag (ADR 0004 point 4): a brass luggage tag on a string for a catch, a container's
 * content, a sale total, or a museum find. The tier is written on its edge, never shown by
 * color alone.
 */
export function Tag({
  title,
  value,
  unit = 'coins',
  tier,
  weight,
  level = 3,
  swing = true,
}: TagProps) {
  const titleId = useId();
  const Heading = `h${level}` as const;
  const classes = tier === undefined ? 'dp-tag' : `dp-tag dp-tag--${tier}`;
  return (
    <article className={classes} aria-labelledby={titleId} data-swing={swing ? '' : undefined}>
      <TagString />
      <div className="dp-tag__body">
        <Heading id={titleId} className="dp-tag__title">
          {title}
        </Heading>
        <p className="dp-tag__value">
          <span className="dp-tag__amount">{value}</span>
          {unit === '' ? null : <span className="dp-tag__unit">{unit}</span>}
        </p>
        {weight === undefined ? null : (
          <p className="dp-tag__weight">
            <CargoIcon />
            {weight}
          </p>
        )}
      </div>
      {tier === undefined ? null : <p className="dp-tag__edge">{tierLabel(tier)}</p>}
    </article>
  );
}
