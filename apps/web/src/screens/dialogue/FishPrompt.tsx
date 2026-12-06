import { useEffect } from 'react';

import { NUDGE_MS, useShoreStore } from '../../systems/fishing/shore-watch.ts';
import { triggerAction } from '../../systems/input/input.ts';
import { useFishPrompt, useFishPromptWaiting, usePromptKey } from './prompt-key.ts';

/**
 * The fish prompt (bug 87): the fish key and a word while the player stands at a lake's shore,
 * next to the action prompt of the interact key. "Fish" when the chain has the player at the
 * lake, the trip that starts right there when it does not, or why neither can happen. A tap does
 * the same as the key. With a gamepad it shows the pad's fish button, the left bumper (bug 90).
 * While the chain's minimum travel time of a trip started at the shore runs, the prompt shows
 * dimmed with its countdown ("Fish in 30 s"), and a press too early only nudges it (bug 132): no
 * banner stands over the world.
 */
export function FishPrompt() {
  const label = useFishPrompt();
  const waiting = useFishPromptWaiting();
  const nudgedAt = useShoreStore((state) => state.nudgedAt);
  const key = usePromptKey('ready');

  // The nudge is a short shake: it ends by itself, so the next press can play it again.
  useEffect(() => {
    if (nudgedAt === undefined) return;
    const timer = window.setTimeout(() => {
      useShoreStore.getState().endNudge(nudgedAt);
    }, NUDGE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [nudgedAt]);

  // A line said does not hide it: the fish key does not advance the subtitles.
  if (label === undefined) return null;
  let className = 'dp-prompt dp-prompt--fish';
  if (waiting) className += ' dp-prompt--waiting';
  if (waiting && nudgedAt !== undefined) className += ' dp-prompt--nudged';
  return (
    <button
      type="button"
      className={className}
      aria-disabled={waiting ? true : undefined}
      aria-keyshortcuts={key === undefined || key.pad ? undefined : key.label}
      onClick={() => {
        triggerAction('ready');
      }}
    >
      {key === undefined ? null : (
        <kbd
          className={key.pad ? 'dp-prompt__key dp-prompt__key--pad' : 'dp-prompt__key'}
          aria-hidden="true"
        >
          {key.label}
        </kbd>
      )}
      <span className="dp-prompt__label">{label}</span>
    </button>
  );
}
