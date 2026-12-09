import { interactWithFocused } from '../../systems/interaction/registry.ts';
import { usePromptTarget } from '../../systems/interaction/use-interaction.ts';
import { usePromptKey } from './prompt-key.ts';
import { PROMPT_CLASS, PromptKeyCap } from './PromptKey.tsx';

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
      className={PROMPT_CLASS}
      aria-keyshortcuts={key === undefined || key.pad ? undefined : key.label}
      onClick={() => {
        interactWithFocused();
      }}
    >
      <PromptKeyCap cap={key} />
      <span className="dp-prompt__label">{target.label}</span>
    </button>
  );
}
