import { formatDuration } from '../../lib/format.ts';
import { secondsUntil } from '../../lib/time.ts';

/**
 * Whether the merchant can take a haul now, and when not, one short line that says why and what
 * to do: the sale either goes through or the counter says what stands in its way (bug 154). A
 * sale is never sent before the chain has settled the arrival in Town (`townArrival`). The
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
  /** Whether the chain has the player arrived in Town for a sale (`townArrival`). */
  readonly arrival: TownArrival;
  /**
   * False when the holds carry only closed containers: "Sell all" leaves them in the hold, so it
   * has nothing to sell.
   */
  readonly sellable: boolean;
}

/**
 * Whether a sale can be sent now: the chain has the player in Town, the arrival is in a block
 * already (the gas estimate runs on the latest block, so a sale sent before it reverts
 * `NotArrived`), and no trip of the player is on its way (a trip mined before the sale would
 * make it revert `NotInTown`).
 */
export type TownArrival =
  | { readonly kind: 'arrived' }
  /** The trip to Town has not reached a block past its arrival yet. */
  | { readonly kind: 'arriving'; readonly secondsLeft: number }
  /** A `travel` or `tow` of the player is still on its way to the chain. */
  | { readonly kind: 'tripSent' };

export interface TownArrivalFacts {
  /** Where the chain puts the player (0 is Town). */
  readonly location: number;
  /** When the chain lets the player act there, chain seconds. */
  readonly arrivalTime: number;
  /** The chain time now, as well as the client can tell (`useChainNow`), for the countdown. */
  readonly now: number;
  /** The time the gas estimate of a sale runs at (`useBlockTime`): the latest block's. */
  readonly blockTime: number;
  /** True while a trip of the player is on its way (`isTripRunning`). */
  readonly tripRunning: boolean;
}

/** Whether the chain has the player arrived in Town for a sale, and if not, why. */
export function townArrival(facts: TownArrivalFacts): TownArrival {
  if (facts.tripRunning) return { kind: 'tripSent' };
  if (facts.location === 0 && facts.blockTime >= facts.arrivalTime) return { kind: 'arrived' };
  return { kind: 'arriving', secondsLeft: secondsUntil(facts.arrivalTime, facts.now) };
}

/** The line while the chain has not settled the arrival in Town. */
export function arrivingLine(arrival: Exclude<TownArrival, { readonly kind: 'arrived' }>): string {
  if (arrival.kind === 'tripSent') return 'Your trip is on its way to the chain. Selling waits.';
  return arrival.secondsLeft > 0
    ? `Arriving in Town in ${formatDuration(arrival.secondsLeft)}.`
    : 'Arriving in Town.';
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
  if (facts.arrival.kind !== 'arrived') return { kind: 'wait', line: arrivingLine(facts.arrival) };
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
  if (!facts.sellable) {
    return { kind: 'blocked', line: 'Only closed containers are left. Open them first.' };
  }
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

/**
 * The warning about closed containers, which the counter greys in its list with an Open button.
 * "Sell all" leaves them in the hold: it never sells one for nothing.
 */
export function closedContainersLine(closed: number): string | undefined {
  if (closed <= 0) return undefined;
  return closed === 1
    ? 'A closed container sells for nothing, so Sell all leaves it in your hold. Open it first.'
    : `${closed} closed containers sell for nothing, so Sell all leaves them in your hold. Open them first.`;
}

/**
 * The question before a sale of ticked closed containers: sold unopened they bring nothing, and
 * what is inside is lost. Selling one unopened is the player's explicit choice, never "Sell all".
 */
export function closedSaleLine(closed: number): string {
  return closed === 1
    ? 'The ticked closed container sells for nothing, and what is inside is lost. Sell it unopened?'
    : `${closed} ticked closed containers sell for nothing, and what is inside is lost. Sell them unopened?`;
}
