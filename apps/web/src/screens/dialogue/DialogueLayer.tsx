import './dialogue.css';

import { useInteractAction, useVehicleAction } from '../../systems/interaction/use-interaction.ts';
import { useTalkRequests, useTownReactions } from '../../systems/interaction/use-talk.ts';
import { EdgeHint } from '../hud/EdgeHint.tsx';
import type { Whereabouts } from '../panels.ts';
import { SwimHint } from '../hud/SwimHint.tsx';
import { TutorialGuide } from '../tutorial/TutorialGuide.tsx';
import { ActionPrompt } from './ActionPrompt.tsx';
import { FishPrompt } from './FishPrompt.tsx';
import { RecoverPrompt } from './RecoverPrompt.tsx';
import { Subtitles } from './Subtitles.tsx';
import { VehiclePrompt } from './VehiclePrompt.tsx';

/**
 * The people of the world on screen: the action prompt (E) at what the player faces, the vehicle
 * prompt (F) beside a parked vehicle or at the wheel, the fish prompt at a lake's shore, the
 * "Recover vehicle" prompt, the subtitles of everything said, the characters' answers and
 * reactions, the tutorial, the hint at the closed edge of a place the player has not traveled
 * to, and the hint for a swimmer who tries something that needs dry land. Mount it once on the
 * game board, below the purchase and exhibit providers.
 */
export function DialogueLayer({ where }: { readonly where: Whereabouts }) {
  useInteractAction();
  useVehicleAction();
  useTalkRequests(where);
  useTownReactions();
  return (
    <>
      <TutorialGuide />
      <div className="dp-talk">
        <Subtitles />
        <div className="dp-prompts">
          <ActionPrompt />
          <VehiclePrompt />
          <FishPrompt />
          <RecoverPrompt />
        </div>
      </div>
      <EdgeHint />
      <SwimHint />
    </>
  );
}
