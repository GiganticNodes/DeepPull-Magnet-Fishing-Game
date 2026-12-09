import type { PromptKey as PromptKeyValue } from './prompt-key.ts';

/** The class of a prompt button: a dark stone slab without cracks, so nothing runs under its word. */
export const PROMPT_CLASS = 'dp-prompt dp-slab dp-slab--md dp-slab--plain dp-stone--stone';

/**
 * The key cap at the start of a prompt (style guide, Key): a sand key cap for a keyboard key, a
 * blue-grey pebble for a pad button, so a pad button never reads as a key. Nothing for a touch
 * screen without a key: the prompt is the button there.
 */
export function PromptKeyCap({ cap }: { readonly cap: PromptKeyValue | undefined }) {
  if (cap === undefined) return null;
  return (
    <kbd
      className={
        cap.pad
          ? 'dp-key dp-stone--pebble dp-prompt__key dp-prompt__key--pad'
          : 'dp-key dp-prompt__key'
      }
      aria-hidden="true"
    >
      {cap.label}
    </kbd>
  );
}
