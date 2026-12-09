import { MossTuft } from '@deeppull/ui';

import './fast-travel-overlay.css';

import { useChainNow } from '../../chain/use-chain-now.ts';
import { useFastTravelStore } from '../../state/fast-travel-store.ts';
import { fastTravelLine } from '../../systems/fast-travel/fast-travel.ts';
import { travelPostById } from '../../systems/fast-travel/travel-posts.ts';
import { useFastTravelDirector } from '../../systems/fast-travel/use-fast-travel.ts';

/** The share of the travel time behind the player, 0 to 1. */
function travelShare(
  departedAt: number | undefined,
  arrivalTime: number | undefined,
  now: number,
): number | undefined {
  if (departedAt === undefined || arrivalTime === undefined || arrivalTime <= departedAt) {
    return undefined;
  }
  return Math.min(1, Math.max(0, (now - departedAt) / (arrivalTime - departedAt)));
}

/**
 * Fast travel on the game board (ADR 0011): mounts the director, and shows the dark screen while
 * a fast travel runs. During a trip it counts down to the arrival time the chain stored for it
 * ("Travelling... N s"); the world behind it shows again only at the destination.
 */
export function FastTravelOverlay() {
  useFastTravelDirector();
  const phase = useFastTravelStore((state) => state.phase);
  const postId = useFastTravelStore((state) => state.post);
  const arrivalTime = useFastTravelStore((state) => state.arrivalTime);
  const departedAt = useFastTravelStore((state) => state.departedAt);
  const now = useChainNow();

  const covering = phase !== 'idle' && phase !== 'showing';
  const name = postId === undefined ? '' : travelPostById(postId).name;
  const secondsLeft = arrivalTime === undefined ? undefined : Math.max(0, arrivalTime - now);
  const share = phase === 'traveling' ? travelShare(departedAt, arrivalTime, now) : undefined;
  const line =
    phase === 'setting-off' || phase === 'traveling'
      ? fastTravelLine(phase, name, secondsLeft)
      : phase === 'arriving'
        ? 'Arriving'
        : '';

  return (
    <div
      className={covering ? 'dp-fast-travel' : 'dp-fast-travel dp-fast-travel--clear'}
      role="status"
      aria-live="polite"
      aria-hidden={!covering}
    >
      <div className="dp-fast-travel__body dp-slab dp-slab--lg dp-slab--riveted dp-stone--stone">
        <MossTuft className="dp-fast-travel__moss" size={44} />
        <p className="dp-fast-travel__title dp-plank dp-stone--brick">{name}</p>
        <div className="dp-fast-travel__track dp-channel" aria-hidden="true">
          <div
            className="dp-fast-travel__fill dp-channel__fill"
            style={{ width: `${String((share ?? 0) * 100)}%` }}
          />
        </div>
        <p className="dp-fast-travel__line">{line}</p>
      </div>
    </div>
  );
}
