import { interactWithFocused, keyLabel } from '../../systems/interaction/registry.ts';
import { usePromptTarget } from '../../systems/interaction/use-interaction.ts';
import { useSettingsStore } from '../../state/settings-store.ts';

/**
 * The action prompt at the bottom center (style guide, Layout): the interact key and a word, only
 * while the player stands at something. It is a button too, so a tap does the same as the key.
 */
export function ActionPrompt() {
  const target = usePromptTarget();
  const key = useSettingsStore((state) => state.bindings.interact[0]);
  if (target === undefined) return null;
  return (
    <button
      type="button"
      className="dp-prompt"
      aria-keyshortcuts={key === undefined ? undefined : keyLabel(key)}
      onClick={() => {
        interactWithFocused();
      }}
    >
      {key === undefined ? null : (
        <kbd className="dp-prompt__key" aria-hidden="true">
          {keyLabel(key)}
        </kbd>
      )}
      <span className="dp-prompt__label">{target.label}</span>
    </button>
  );
}
