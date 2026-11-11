import './dialogue.css';

import { useInteractAction } from '../../systems/interaction/use-interaction.ts';
import { useTalkRequests, useTownReactions } from '../../systems/interaction/use-talk.ts';
import { TutorialGuide } from '../tutorial/TutorialGuide.tsx';
import { ActionPrompt } from './ActionPrompt.tsx';
import { Subtitles } from './Subtitles.tsx';

/**
 * The people of the world on screen: the action prompt at what the player faces, the subtitles
 * of everything said, the characters' answers and reactions, and the tutorial. Mount it once on
 * the game board, below the purchase and exhibit providers.
 */
export function DialogueLayer() {
  useInteractAction();
  useTalkRequests();
  useTownReactions();
  return (
    <>
      <TutorialGuide />
      <div className="dp-talk">
        <Subtitles />
        <ActionPrompt />
      </div>
    </>
  );
}
