import { TIER_TONES, type TierTone } from '@deeppull/ui';

import { formatCoins, formatWeight } from '../../lib/format.ts';
import type { CastView } from '../../systems/fishing-flow.ts';

/** The words of a result card (PRD 14). */
export interface ResultText {
  readonly title: string;
  readonly detail: string;
  /** Rarity of a caught item. Containers, hazards, and misses have none. */
  readonly tier: TierTone | undefined;
}

function coins(amount: number): string {
  return `${formatCoins(BigInt(amount))} ${amount === 1 ? 'coin' : 'coins'}`;
}

const STRAIN_TITLE = {
  almost: 'Stuck: almost',
  heavy: 'Stuck: heavy',
  immovable: 'Stuck: immovable',
} as const;

/** What a decrypted cast says to the player who made it. */
export function resultText(view: CastView): ResultText {
  switch (view.kind) {
    case 'empty':
      return { title: 'Nothing here', detail: 'The magnet came up empty.', tier: undefined };
    case 'cargoFull':
      return {
        title: 'Cargo full',
        detail:
          'Something came up, but the hold has no room for it, so it slipped back into the water. Sell your cargo in Town.',
        tier: undefined,
      };
    case 'caught':
      return view.entry.kind === 'container'
        ? {
            title: view.entry.name,
            detail: `${formatWeight(view.grams)}. A container is worth nothing until it is opened.`,
            tier: undefined,
          }
        : {
            title: view.entry.name,
            detail: `${formatWeight(view.grams)}, worth ${coins(view.value)}.`,
            tier: TIER_TONES[view.entry.tier],
          };
    case 'hazard':
      return view.defused
        ? {
            title: `${view.entry.name} defused`,
            detail: `Your kit made it safe. The bounty of ${coins(view.coins)} is in your cargo.`,
            tier: undefined,
          }
        : {
            title: `${view.entry.name} went off`,
            detail: `It cost you ${coins(view.coins)}, or all you had.`,
            tier: undefined,
          };
    case 'stuck': {
      const above = formatWeight(view.bound.aboveGrams);
      return {
        title: STRAIN_TITLE[view.strain],
        detail:
          view.bound.atMostGrams === undefined
            ? `It weighs more than ${above}. Only a much stronger magnet moves it.`
            : `It weighs more than ${above} and at most ${formatWeight(view.bound.atMostGrams)}. Come back with a stronger magnet.`,
        tier: undefined,
      };
    }
  }
}
