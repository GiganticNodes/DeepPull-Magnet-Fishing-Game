import { useEffect } from 'react';

import { useGame } from '../../app/GameContext.tsx';
import { usePlay } from '../../app/PlayContext.tsx';
import { browserStorage } from '../../state/settings-store.ts';
import { playerScope } from '../../state/player-store.ts';
import { useTutorialStore } from '../../systems/tutorial/tutorial-store.ts';
import { useTutorialFacts } from '../../systems/tutorial/use-tutorial-facts.ts';

/**
 * Runs the tutorial of PRD 8.19 (steps 5 to 10) for the player on the game board: it loads the
 * player's stored steps and feeds the step machine with what happens. The tutorial speaks through
 * the subtitles, with a skip on every line; it has no panel of its own, and it never shows a
 * paragraph. Mount it once, below the permit gate.
 */
export function TutorialGuide() {
  const { instance } = useGame();
  const { wallet } = usePlay();
  const enter = useTutorialStore((state) => state.enter);
  const observe = useTutorialStore((state) => state.observe);
  const facts = useTutorialFacts();
  const scope = playerScope(instance.chainId, instance.game, wallet);

  useEffect(() => {
    enter(scope, browserStorage());
  }, [scope, enter]);

  useEffect(() => {
    observe(facts);
  }, [scope, facts, observe]);

  return null;
}
