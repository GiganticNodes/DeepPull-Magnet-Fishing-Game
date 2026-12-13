import { useEffect, useRef, useState } from 'react';

import { NUDGE_MS, useShoreStore } from '../../systems/fishing/shore-watch.ts';
import { triggerAction } from '../../systems/input/input.ts';
import { useFishPrompt, useFishPromptWaiting, usePromptKey } from './prompt-key.ts';
import { PROMPT_CLASS, PromptKeyCap } from './PromptKey.tsx';

/** How long the prompt glows when its wait ends, in milliseconds. */
export const READY_GLOW_MS = 1_600;

/**
 * The fish prompt (bug 87): the fish key and a word while the player stands at a lake's shore,
 * next to the action prompt of the interact key. "Fish" when the chain has the player at the
 * lake, the trip that starts right there when it does not, or why neither can happen. A tap does
 * the same as the key. With a gamepad it shows the pad's fish button, the left bumper (bug 90).
 * While the chain's minimum travel time of a trip started at the shore runs, the prompt shows
 * dimmed with its countdown ("Fish in 30 s"), and a press too early only nudges it (bug 132): no
 * banner stands over the world. When the wait ends the prompt lights up for a moment: fishing
 * never starts by itself, the key works now and the player presses it again.
 */
export function FishPrompt() {
  const label = useFishPrompt();
  const waiting = useFishPromptWaiting();
  const nudgedAt = useShoreStore((state) => state.nudgedAt);
  const key = usePromptKey('ready');
  const lakeId = useShoreStore((state) => state.focus?.lakeId);
  const [lit, setLit] = useState(false);
  const before = useRef({ lakeId, waiting });

  // The wait of this shore is over: the prompt lights up, so the player sees the key works now.
  useEffect(() => {
    const previous = before.current;
    before.current = { lakeId, waiting };
    if (!(previous.waiting && !waiting && previous.lakeId === lakeId && lakeId !== undefined)) {
      return;
    }
    setLit(true);
    const timer = window.setTimeout(() => {
      setLit(false);
    }, READY_GLOW_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [lakeId, waiting]);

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
  let className = `${PROMPT_CLASS} dp-prompt--fish`;
  if (waiting) className += ' dp-prompt--waiting';
  if (waiting && nudgedAt !== undefined) className += ' dp-prompt--nudged';
  if (lit && !waiting) className += ' dp-prompt--ready';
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
      <PromptKeyCap cap={key} />
      <span className="dp-prompt__label">{label}</span>
    </button>
  );
}
