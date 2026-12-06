import { triggerAction } from '../../systems/input/input.ts';
import { useFishPrompt, usePromptKey } from './prompt-key.ts';

/**
 * The fish prompt (bug 87): the fish key and a word while the player stands at a lake's shore,
 * next to the action prompt of the interact key. "Fish" when the chain has the player at the
 * lake, the trip that starts right there when it does not, or why neither can happen. A tap does
 * the same as the key. With a gamepad it shows the pad's fish button, the left bumper (bug 90).
 */
export function FishPrompt() {
  const label = useFishPrompt();
  const key = usePromptKey('ready');
  // A line said does not hide it: the fish key does not advance the subtitles.
  if (label === undefined) return null;
  return (
    <button
      type="button"
      className="dp-prompt dp-prompt--fish"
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
