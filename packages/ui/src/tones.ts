/** Rarity tiers as tones, from the most common to the rarest. Each has a color token. */
export const TIER_TONES = ['junk', 'common', 'uncommon', 'rare', 'epic', 'legendary'] as const;

export type TierTone = (typeof TIER_TONES)[number];

/** Tones of a status: what the color says about a state. */
export type StatusTone = 'neutral' | 'good' | 'warning' | 'danger';

/** The label of a tier, written out so that rarity is never shown by color alone. */
export function tierLabel(tier: TierTone): string {
  return `${tier.charAt(0).toUpperCase()}${tier.slice(1)}`;
}
