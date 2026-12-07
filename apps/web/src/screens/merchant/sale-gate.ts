import { formatDuration } from '../../lib/format.ts';

/**
 * Whether the merchant can take a haul now, and when not, one short line that says why and what
 * to do: the sale either goes through or the counter says what stands in its way (bug 154). The
 * chain keeps every rule (`sellCargo` checks Town and the arrival, CLAUDE.md section 7 rule 13);
 * this only words what the player sees before and after a refusal. Pure; public facts and the
 * player's own decrypted totals only.
 */

/** How far the read of a hold's cargo got. */
export type CargoReading =
  /** The handles are read or decrypted. */
  | 'reading'
  /** The cargo could not be decrypted. */
  | 'failed'
  /** Nothing in the hold. */
  | 'empty'
  /** Something to sell. */
  | 'loaded';

export interface SaleFacts {
  readonly cargo: CargoReading;
  /** The catches are still read: a sale now could hide a closed container. */
  readonly readingBook: boolean;
  /** A container is being opened at the counter: the sale waits for its value. */
  readonly opening: boolean;
  /** Seconds until the chain's arrival in Town: a sale sent before it reverts `NotArrived`. */
  readonly arrivesIn: number;
  /** The chain refused the sale for an arrival it has not reached: it is sent again then. */
  readonly armed: boolean;
}

export type SaleGate =
  /** The sale can be sent now. */
  | { readonly kind: 'ready' }
  /** Something runs first; the button waits. */
  | { readonly kind: 'wait'; readonly line: string }
  /** Nothing to sell here now, and the line says what to do. */
  | { readonly kind: 'blocked'; readonly line: string };

/** The line while a refused sale waits for the chain's arrival in Town. */
export function arrivalLine(secondsLeft: number): string {
  const arriving =
    secondsLeft > 0 ? `Arriving in Town in ${formatDuration(secondsLeft)}.` : 'Arriving in Town.';
  return `${arriving} The sale goes through then.`;
}

/** What the counter shows about the sale of one hold. */
export function saleGate(facts: SaleFacts): SaleGate {
  if (facts.armed) return { kind: 'wait', line: arrivalLine(facts.arrivesIn) };
  if (facts.opening) {
    return { kind: 'wait', line: 'Opening the container. The sale waits for it.' };
  }
  switch (facts.cargo) {
    case 'failed':
      return {
        kind: 'blocked',
        line: 'Your cargo could not be read. Close the counter and talk to the merchant again.',
      };
    case 'reading':
      return { kind: 'wait', line: 'Reading your cargo.' };
    case 'empty':
      return { kind: 'blocked', line: 'Your hold is empty. Bring a haul from a lake.' };
    case 'loaded':
      break;
  }
  if (facts.readingBook) return { kind: 'wait', line: 'Checking for closed containers.' };
  return { kind: 'ready' };
}

/** The name of the contract error of a sale sent before the chain's arrival time. */
export const NOT_ARRIVED = 'NotArrived';

/**
 * How many times a sale refused for an arrival the chain has not reached yet is sent again by
 * itself. The client's clock follows the chain's, so one retry after the arrival is the rule;
 * the cap keeps a clock that runs ahead from looping.
 */
export const ARRIVAL_RETRIES = 4;

/** Time after the arrival before an armed sale is sent, so the next block is past it. */
export const ARRIVAL_MARGIN_MS = 1_500;

/** Whether a refused sale waits for the arrival and is sent again. */
export function retriesOnArrival(failureCode: string | undefined, retriesSoFar: number): boolean {
  return failureCode === NOT_ARRIVED && retriesSoFar < ARRIVAL_RETRIES;
}

/** The warning about closed containers, which the counter lists right below it to open. */
export function closedContainersLine(closed: number): string | undefined {
  if (closed <= 0) return undefined;
  return closed === 1
    ? 'A closed container sells for nothing. Open it below first.'
    : `${closed} closed containers sell for nothing. Open them below first.`;
}
