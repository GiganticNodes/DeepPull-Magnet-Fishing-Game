import { useId, type ReactNode } from 'react';

import { CargoIcon } from './icons/index.tsx';
import { MossTuft } from './ornaments.tsx';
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

/** The rope the card hangs from: two strands from a peg to a rivet at each top corner. */
function TagString() {
  const strands = 'M52 6 14 33M52 6l38 27';
  return (
    <svg
      className="dp-tag__string"
      width="104"
      height="38"
      viewBox="0 0 104 38"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path className="dp-tag__string-under" d={strands} strokeWidth="6" />
      <path className="dp-tag__string-over" d={strands} strokeWidth="3" />
      <path className="dp-tag__string-twist" d={strands} strokeWidth="3" strokeDasharray="1.5 3" />
      <circle className="dp-tag__knot" cx="52" cy="6" r="4.5" strokeWidth="2" />
      <circle className="dp-tag__knot" cx="14" cy="33" r="3.5" strokeWidth="2" />
      <circle className="dp-tag__knot" cx="90" cy="33" r="3.5" strokeWidth="2" />
    </svg>
  );
}

/**
 * The catch card (ADR 0004 point 4, drawn in Quarry Stone by ADR 0021): a sand slab hung on a
 * rope for a catch, a container's content, a sale total, or a museum find. The tier is written on
 * a badge across its foot, never shown by color alone.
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
        <MossTuft className="dp-tag__moss" variant={2} />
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
