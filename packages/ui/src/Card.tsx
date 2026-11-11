import { useId, type ReactNode } from 'react';

import { Badge } from './Badge.tsx';
import { tierLabel, type TierTone } from './tones.ts';

export interface CardProps {
  readonly title: string;
  readonly subtitle?: string;
  /** Rarity of what the card shows. It colors the edge and adds a written label. */
  readonly tier?: TierTone;
  readonly children?: ReactNode;
}

/** One thing in a list: a catch, an upgrade, a mission. */
export function Card({ title, subtitle, tier, children }: CardProps) {
  const titleId = useId();
  const classes = tier === undefined ? 'dp-card' : `dp-card dp-card--${tier}`;
  return (
    <article className={classes} aria-labelledby={titleId}>
      <header className="dp-card__header">
        <h3 id={titleId} className="dp-card__title">
          {title}
        </h3>
        {tier === undefined ? null : <Badge tone={tier}>{tierLabel(tier)}</Badge>}
      </header>
      {subtitle === undefined ? null : <p className="dp-card__subtitle">{subtitle}</p>}
      {children === undefined ? null : <div className="dp-card__body">{children}</div>}
    </article>
  );
}
