import type { ReactNode } from 'react';

import type { StatusTone, TierTone } from './tones.ts';

export interface BadgeProps {
  readonly tone?: StatusTone | TierTone;
  readonly children: ReactNode;
}

/** A short label for a state or a rarity. The text carries the meaning, the color supports it. */
export function Badge({ tone = 'neutral', children }: BadgeProps) {
  return <span className={`dp-badge dp-badge--${tone}`}>{children}</span>;
}
