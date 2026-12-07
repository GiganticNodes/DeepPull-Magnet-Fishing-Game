import { TIERS, type TierIndex } from '@deeppull/game-data';
import { TIER_TONES, type TierTone } from '@deeppull/ui';

/**
 * How the reveal looks per tier, and where its particles fly. Pure and allocated once: the
 * screen reads these tables and CSS animates them, so nothing is built per frame.
 */

export interface TierLook {
  /** The UI tone of the tier: its color token `--dp-tier-<tone>` and the catch tag's edge. */
  readonly tone: TierTone;
  /** The tier's name from `@deeppull/game-data`, written on the card. */
  readonly label: string;
  /** Strength of the light rays, 0 to 1. */
  readonly rays: number;
  /** How many pieces of confetti burst out. */
  readonly confetti: number;
  /** The Legendary extra beat: a second ring of light and confetti. */
  readonly encore: boolean;
}

/** Ray strength per tier, from a grey glint for Junk to a full blaze for Legendary. */
const RAYS = [0.35, 0.5, 0.65, 0.8, 0.9, 1] as const;
/** Confetti per tier: the rarer, the more. */
const CONFETTI = [6, 12, 18, 26, 34, 48] as const;

const LOOKS: readonly TierLook[] = TIERS.map((tier) => ({
  tone: TIER_TONES[tier.index],
  label: tier.name,
  rays: RAYS[tier.index],
  confetti: CONFETTI[tier.index],
  encore: tier.index === 5,
}));

export function tierLook(tier: TierIndex): TierLook {
  const look = LOOKS[tier];
  if (look === undefined) throw new RangeError(`Tier ${tier} does not exist (0 to 5).`);
  return look;
}

/** One piece of confetti: where it flies from the center of the box. */
export interface ConfettiPiece {
  /** Direction in degrees, 0 up, positive to the right, -108 to 108. */
  readonly angle: number;
  /** How far it flies, in CSS pixels. */
  readonly distance: number;
  /** How far it turns on the way, in degrees. */
  readonly spin: number;
  /** Start delay in milliseconds. */
  readonly delay: number;
  /** Long side in CSS pixels. */
  readonly size: number;
  /** 0 the tier color, 1 a lighter tint, 2 brass. */
  readonly shade: 0 | 1 | 2;
}

/** The most pieces a reveal shows: Legendary's, twice with its extra beat. */
export const MAX_CONFETTI = Math.max(...CONFETTI);

/** A fixed hash of an index to [0, 1): the same layout every time, no random source. */
function unit(index: number, salt: number): number {
  const x = Math.sin(index * 12.9898 + salt * 78.233) * 43_758.5453;
  return x - Math.floor(x);
}

const GOLDEN_ANGLE = 137.508;

/**
 * Every confetti piece, spread by the golden angle so any first `n` of them cover the circle
 * evenly, flying mostly upward and sideways (out of the opened box).
 */
export const CONFETTI_PIECES: readonly ConfettiPiece[] = Array.from(
  { length: MAX_CONFETTI },
  (_, index): ConfettiPiece => {
    // The circle squeezed into the upper fan, 108 degrees either side of straight up: nothing
    // falls straight down out of an opened box.
    const around = (index * GOLDEN_ANGLE) % 360;
    return {
      angle: Math.round((around - 180) * 0.6),
      distance: Math.round(140 + unit(index, 1) * 170),
      spin: Math.round((unit(index, 2) - 0.5) * 900),
      delay: Math.round(unit(index, 3) * 120),
      size: Math.round(6 + unit(index, 4) * 7),
      shade: (index % 3) as 0 | 1 | 2,
    };
  },
);

/** One spark of the anticipation: a fleck thrown off the shaking box. */
export interface Spark {
  readonly angle: number;
  readonly distance: number;
  /** Start delay within the loop, in milliseconds. */
  readonly delay: number;
}

/** The sparks of the shake, the same for every outcome. */
export const SPARKS: readonly Spark[] = Array.from({ length: 10 }, (_, index) => ({
  angle: Math.round(-80 + (index / 9) * 160 + (unit(index, 5) - 0.5) * 12),
  distance: Math.round(70 + unit(index, 6) * 50),
  delay: Math.round(unit(index, 7) * 700),
}));
