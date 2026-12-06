import { interactWithFocused } from '../../systems/interaction/registry.ts';
import { usePromptTarget } from '../../systems/interaction/use-interaction.ts';
import { usePromptKey } from './prompt-key.ts';

/**
 * The action prompt at the bottom center (style guide, Layout): the interact key and a word, only
 * while the player stands at something. It is a button too, so a tap does the same as the key.
 * With a gamepad it shows the pad's interact button, A.
 */
export function ActionPrompt() {
  const target = usePromptTarget();
  const key = usePromptKey('interact');
  if (target === undefined) return null;
  return (
    <button
      type="button"
      className="dp-prompt"
      aria-keyshortcuts={key === undefined || key.pad ? undefined : key.label}
      onClick={() => {
        interactWithFocused();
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
      <span className="dp-prompt__label">{target.label}</span>
    </button>
  );
}
