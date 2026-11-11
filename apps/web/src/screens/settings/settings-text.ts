/** Words of the settings screen that depend on the state of the session key. */

/** The steps that end what the wallet set up, and ask for a second click. */
export type SessionEnding = 'end' | 'forget';

const STEP: Readonly<Record<SessionEnding, string>> = {
  end: 'your wallet switches the key off for good',
  forget: 'this browser forgets the key',
};

function capitalized(text: string): string {
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

/**
 * What ending the session or forgetting the key does, before the player confirms it.
 *
 * @param returnsGas True when the key holds gas money worth sending back first.
 */
export function confirmationText(ending: SessionEnding, returnsGas: boolean): string {
  const step = returnsGas ? `The unused gas goes back first, then ${STEP[ending]}` : STEP[ending];
  return `${capitalized(step)}. Playing again needs a new key.`;
}
