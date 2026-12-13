import { EXHIBIT_ACTION } from '../../chain/exhibit.ts';
import { OPEN_ACTION } from '../../chain/open-container.ts';
import { PURCHASE_ACTION } from '../../chain/purchase.ts';
import { RECORDS_ACTION, SCORES_ACTION, VERIFY_ACTION } from '../../chain/reveal.ts';
import { SCAN_ACTION } from '../../chain/scan.ts';
import type { TransactionPhase } from '../../chain/transaction-machine.ts';
import { CAST_ACTION } from '../../systems/fishing-flow.ts';

/** The words of the transaction status chip: what runs, and how far it got (PRD 13.3 and 14). */

type ShownPhase = Exclude<TransactionPhase, 'idle' | 'awaitingSignature'>;

interface ActionWords {
  /** What the player is doing: `Casting`, `Buying`. */
  readonly label: string;
  /** Words for the phases that read better in the terms of this action. */
  readonly phases?: Partial<Record<ShownPhase, string>>;
}

const PHASE_WORDS: Readonly<Record<ShownPhase, string>> = {
  preparing: 'getting ready',
  pending: 'waiting for the block',
  confirmed: 'confirmed',
  decrypting: 'decrypting the result',
  done: 'done',
  failed: 'did not go through',
};

/** Words by action name. An action without an entry reads as `Working`. */
const ACTION_WORDS: Readonly<Record<string, ActionWords>> = {
  [CAST_ACTION]: {
    label: 'Casting',
    phases: {
      preparing: 'winding up',
      pending: 'the magnet sinks',
      confirmed: 'the line tightens',
      decrypting: 'reeling in',
    },
  },
  [PURCHASE_ACTION]: {
    label: 'Buying',
    phases: { pending: 'handing over the coins', decrypting: 'checking the payment' },
  },
  [OPEN_ACTION]: {
    label: 'Opening',
    phases: { pending: 'breaking the lock', decrypting: 'lifting the lid' },
  },
  [SCAN_ACTION]: {
    label: 'Scanning',
    phases: { pending: 'the detector sweeps', decrypting: 'reading the signals' },
  },
  travel: { label: 'Setting off', phases: { pending: 'starting the engine' } },
  tow: { label: 'Calling the tow truck' },
  sell: { label: 'Selling', phases: { pending: 'weighing the cargo' } },
  map: { label: 'Following the map' },
  topUp: { label: 'Topping up gas' },
  register: { label: 'Registering' },
  renew: { label: 'Renewing the session' },
  returnGas: { label: 'Returning gas', phases: { pending: 'sending it to your wallet' } },
  endSession: { label: 'Ending the session' },
  [EXHIBIT_ACTION]: {
    label: 'Registering a find',
    phases: { pending: 'showing it to the curator', decrypting: 'the curator checks it' },
  },
  claimMission: { label: 'Claiming a mission' },
  equip: { label: 'Changing your look' },
  [SCORES_ACTION]: {
    label: 'Revealing the scores',
    phases: { decrypting: 'proving the earnings' },
  },
  [RECORDS_ACTION]: { label: 'Revealing casts' },
  [VERIFY_ACTION]: { label: 'Checking a cast on chain' },
};

const FALLBACK: ActionWords = { label: 'Working' };

/**
 * A failure reason as the end of the chip: its first sentence, without the closing period and
 * with a small first letter (`Selling: you are still on the road`).
 */
export function chipReason(reason: string): string {
  const sentence = (reason.trim().split(/(?<=\.)\s/)[0] ?? '').replace(/\.$/, '');
  if (sentence === '') return '';
  return sentence.charAt(0).toLowerCase() + sentence.slice(1);
}

/**
 * The chip text: `Casting: the magnet sinks`, or `Waiting for your wallet` while it signs. A
 * failed action says why when it knows (`Selling: you are still on the road`), instead of a
 * bare "did not go through".
 */
export function describeActivity(
  action: string,
  phase: Exclude<TransactionPhase, 'idle'>,
  reason?: string,
): string {
  if (phase === 'awaitingSignature') return 'Waiting for your wallet';
  const words = ACTION_WORDS[action] ?? FALLBACK;
  const why = phase === 'failed' && reason !== undefined ? chipReason(reason) : '';
  return `${words.label}: ${why !== '' ? why : (words.phases?.[phase] ?? PHASE_WORDS[phase])}`;
}
