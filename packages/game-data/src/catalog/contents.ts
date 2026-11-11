import { TIERS } from '../tiers.ts';
import { TIER_INDICES, type PerTier, type TierIndex } from '../types.ts';

export type ContentVariant = 0 | 1 | 2 | 3;

/** What an opened container holds (PRD 11.2). */
export interface ContainerContent {
  readonly kind: 'content';
  /** Stable on chain code, 101 to 124: `101 + tier * 4 + variant`. */
  readonly code: number;
  readonly name: string;
  readonly tier: TierIndex;
  readonly variant: ContentVariant;
}

export const CONTENT_BASE_CODE = 101;
export const CONTENT_VARIANTS = [0, 1, 2, 3] as const satisfies readonly ContentVariant[];

/** The only content without a coin value: it raises the encrypted map counter (PRD 8.10). */
export const TREASURE_MAP_CODE = 116;

const CONTENT_NAMES: PerTier<readonly [string, string, string, string]> = [
  ['Soggy Letter', 'Broken Glasses', 'Rubber Duck', 'Old Sock'],
  ['Copper Coins', 'Brass Buttons', 'Old Photograph', 'Glass Marbles'],
  ['Silver Coins', 'Brass Pocket Watch', 'Silver Spoon Set', 'Pearl Earrings'],
  ['Gold Coin', 'Silver Ring', 'Pearl Necklace', 'Torn Treasure Map'],
  ['Gold Pocket Watch', 'Ruby Ring', 'Small Gold Bar', 'Jeweled Brooch'],
  ['Royal Crown', 'Giant Diamond', 'Golden Idol', 'Ancient Gold Mask'],
];

export function contentCode(tier: TierIndex, variant: ContentVariant): number {
  return CONTENT_BASE_CODE + tier * CONTENT_VARIANTS.length + variant;
}

export const CONTAINER_CONTENTS: readonly ContainerContent[] = TIER_INDICES.flatMap((tier) =>
  CONTENT_VARIANTS.map((variant): ContainerContent => ({
    kind: 'content',
    code: contentCode(tier, variant),
    name: CONTENT_NAMES[tier][variant],
    tier,
    variant,
  })),
);

const CONTENT_BY_CODE = new Map(CONTAINER_CONTENTS.map((content) => [content.code, content]));

export function contentByCode(code: number): ContainerContent {
  const content = CONTENT_BY_CODE.get(code);
  if (content === undefined) {
    throw new RangeError(`Code ${code} is not a container content (101 to 124).`);
  }
  return content;
}

/** Coins added to the cargo value when this content is rolled. The treasure map adds none. */
export function contentValue(code: number): number {
  const content = contentByCode(code);
  return code === TREASURE_MAP_CODE ? 0 : TIERS[content.tier].contentValue;
}
