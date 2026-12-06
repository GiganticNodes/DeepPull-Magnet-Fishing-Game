import { seasonPhase } from '@deeppull/fhe-client';
import { vehicleByClass } from '@deeppull/game-data';

import { useGame } from '../../app/GameContext.tsx';
import { usePlay } from '../../app/PlayContext.tsx';
import { useChainNow } from '../../chain/use-chain-now.ts';
import {
  fastTravelBlockedLine,
  fastTravelLabel,
  type FastTravelPlan,
} from '../../systems/fast-travel/fast-travel.ts';
import type { TravelPostId } from '../../systems/fast-travel/travel-posts.ts';
import { planFor } from '../../systems/fast-travel/use-fast-travel.ts';
import { vehicleOf } from '../../systems/travel.ts';

/** What the map shows for a travel post now: the plan, its button text, and why it is refused. */
export interface TravelPlanView {
  readonly plan: FastTravelPlan;
  /** The button's text: `Travel here`, or `Travel here (1 min 30 s)` with a trip. */
  readonly label: string;
  /** Why it cannot start, in one short line, when it cannot. */
  readonly blocked: string | undefined;
}

/**
 * The fast travel plan of a post as the map shows it, read again at every tick of the chain
 * clock. The director plans again when the request comes, so this view only informs.
 */
export function useTravelPlan(id: TravelPostId): TravelPlanView {
  const { instance } = useGame();
  const { profile } = usePlay();
  const now = useChainNow();
  const plan = planFor(id, {
    traveler: profile,
    arrivalTime: Number(profile.arrivalTime),
    now,
    ended: seasonPhase(instance, now) === 'ended',
  });
  return {
    plan,
    label: fastTravelLabel(plan),
    blocked:
      plan.kind === 'blocked'
        ? fastTravelBlockedLine(plan.reason, vehicleByClass(vehicleOf(profile)).name)
        : undefined,
  };
}
