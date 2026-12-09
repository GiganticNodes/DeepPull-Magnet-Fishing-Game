import { useCallback } from 'react';

import { useAction } from '../../systems/input/input.ts';
import { RECOVER_LABEL, useRecoveryStore } from '../../systems/driving/vehicle-recovery.ts';
import { usePromptKey } from './prompt-key.ts';
import { PROMPT_CLASS, PromptKeyCap } from './PromptKey.tsx';

/**
 * The "Recover vehicle" prompt (bug 151): the recover key (R) and the words, beside the action
 * prompt, while the vehicle is stuck, in deep water, or on its side (`vehicle-recovery.ts`). A
 * press of the key or a tap puts the vehicle back on dry ground near it: a placement of the
 * client's physics only, never a transaction.
 */
export function RecoverPrompt() {
  const offer = useRecoveryStore((state) => state.offer);
  const key = usePromptKey('recover');
  const request = useCallback(() => {
    useRecoveryStore.getState().request();
  }, []);
  useAction('recover', request);

  if (offer === undefined) return null;
  return (
    <button
      type="button"
      className={`${PROMPT_CLASS} dp-prompt--recover`}
      aria-keyshortcuts={key === undefined || key.pad ? undefined : key.label}
      onClick={request}
    >
      <PromptKeyCap cap={key} />
      <span className="dp-prompt__label">{RECOVER_LABEL}</span>
    </button>
  );
}
