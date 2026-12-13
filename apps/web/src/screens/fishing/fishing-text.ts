import { BEGINNER_LUCK_CASTS, ZONES, cellZone } from '@deeppull/game-data';

import { formatDuration } from '../../lib/format.ts';
import { secondsUntil } from '../../lib/time.ts';
import type { RigStage } from '../../systems/fishing/rig-stage.ts';
import type { ThrowBlocker } from '../../systems/fishing/throw-check.ts';
import type { SpotOffer } from '../../systems/fishing/trip-here.ts';
import type { ToolMotion } from '../../systems/player/player-clips.ts';

/**
 * The few words fishing in the world shows (a tidy HUD with little text): why a throw at the
 * marker cannot go, what the player knows about the aimed cell, what a fishing spot offers, and
 * the key hints. English, short, no em dash.
 */

/**
 * The quiet note of beginner luck (ADR 0017) while the public cast counter is below its limit,
 * or an empty string once it is used up.
 */
export function beginnerLuckLine(casts: number): string {
  const left = BEGINNER_LUCK_CASTS - casts;
  if (left <= 0) return '';
  return `Beginner luck: ${left} ${left === 1 ? 'cast' : 'casts'} left`;
}

/**
 * The wait left before the next throw, rounded up to whole seconds (`formatDuration`), or
 * undefined once the chain time `now` has reached `readyAt`: then the throw is allowed and no line
 * may say "0 s". A blocker or a refusal read at an earlier tick can outlive its wait by up to a
 * tick, so the lines check the wait against the time they are shown at.
 */
export function settleWait(readyAt: number, now: number): string | undefined {
  const left = secondsUntil(readyAt, now);
  return left > 0 ? formatDuration(left) : undefined;
}

/** Why the throw at the marker cannot go, in one short line. Empty while a cast runs. */
export function blockerLine(blocker: ThrowBlocker, now: number): string {
  switch (blocker.kind) {
    case 'noTool':
      return 'None of your magnets works here';
    case 'offGrid':
      return 'Aim at the open water';
    case 'reach':
      return reachLine(blocker.needed);
    case 'interval': {
      const wait = settleWait(blocker.readyAt, now);
      return wait === undefined ? '' : `Line settling: ${wait}`;
    }
    case 'busy':
      return '';
  }
}

/**
 * Why a throw the player let go was refused, and what to do about it: one short line, shown
 * where the player looks (over the marker's hint) for a few seconds.
 */
export function refusalLine(blocker: ThrowBlocker, now: number): string {
  switch (blocker.kind) {
    case 'noTool':
      return 'None of your magnets works here';
    case 'offGrid':
      return 'Aim at the open water';
    case 'reach':
      return reachLine(blocker.needed);
    case 'interval': {
      const wait = settleWait(blocker.readyAt, now);
      return wait === undefined ? '' : `Line settling: throw again in ${wait}`;
    }
    case 'busy':
      return waitLine();
  }
}

/**
 * Why the aim stops at the edge of the cable's reach (ADR 0016): the cable level that reaches
 * further from here, or a walk along the bank when the aim is past the grid.
 */
export function reachLine(needed: number | undefined): string {
  return needed === undefined
    ? 'Out of reach: walk along the bank'
    : `Out of reach: Cable level ${needed} reaches further`;
}

/**
 * What a fishing spot says when it is used and fishing cannot start at once. A trip started at
 * the shore says nothing here: the fish prompt itself counts down to the arrival (bug 132).
 */
export function offerLine(offer: SpotOffer, lakeName: string): string {
  switch (offer.kind) {
    case 'fish':
    case 'trip':
    case 'setup':
    case 'sending':
      return '';
    case 'blocked':
      switch (offer.reason) {
        case 'vehicle':
          return `${lakeName} is closed to your vehicle`;
        case 'fuel':
          return 'Not enough fuel to come here';
      }
      break;
    case 'away':
      return offer.reason === 'ended' ? 'The season is over' : 'Finish your trip first';
  }
  return '';
}

/** Said when the player tries to leave while the line is out. */
export function waitLine(): string {
  return 'Wait for the line to come in';
}

/**
 * Said once when the wait at a shore that was asked to fish too early is over: fishing does not
 * start by itself, the fish key works now (the prompt names it).
 */
export function readyLine(): string {
  return 'You can fish now';
}

/** The labels of the keys the hint line names, from the player's bindings. */
export interface HintKeys {
  readonly throwKey: string;
  readonly magnetKey: string;
  readonly leaveKey: string;
}

/** One control of the hint row: the keys or buttons, then what they do. */
export interface HintPart {
  readonly keys: readonly string[];
  readonly label: string;
}

/** What the hint row is worded from besides the keys. */
export interface HintState {
  readonly busy: boolean;
  readonly tools: number;
  /** The wait left before the next throw (`settleWait`), while the line settles (ADR 0020). */
  readonly settle?: string | undefined;
}

/**
 * The row of control hints while fishing: aim with the mouse, press the throw key or click to
 * throw, change the magnet, leave. While the line settles after a cast the throw counts down
 * (`Throw in 3 s`). While a cast runs it names the pull rhythm instead (visual only: it never
 * changes the result).
 */
export function hintParts(keys: HintKeys, state: HintState): HintPart[] {
  if (state.busy) return [{ keys: [keys.throwKey, 'Click'], label: 'Tap to pull' }];
  const parts: HintPart[] = [
    { keys: ['Mouse'], label: 'Aim' },
    {
      keys: [keys.throwKey, 'Click'],
      label: state.settle === undefined ? 'Throw' : `Throw in ${state.settle}`,
    },
  ];
  if (state.tools > 1) parts.push({ keys: [keys.magnetKey], label: 'Magnet' });
  parts.push({ keys: [keys.leaveKey], label: 'Leave' });
  return parts;
}

/** The hint row as one line of text, for screen readers. */
export function hintLine(keys: HintKeys, state: HintState): string {
  return hintParts(keys, state)
    .map((part) => `${part.keys.join(' or ')}: ${part.label}`)
    .join(', ');
}

/**
 * A word for what the line does while the chain works, or empty where the picture says enough.
 * Never names an outcome before the decrypted result: `stuck` only comes after it.
 */
export function stageLine(stage: RigStage | 'rest', motion: ToolMotion): string {
  switch (stage) {
    case 'sink':
      return 'Sinking';
    case 'tighten':
      return 'Line tight';
    case 'pull':
      return motion === 'hand' ? 'Pulling in' : 'Winding in';
    case 'stuck':
      return 'Stuck fast';
    default:
      return '';
  }
}

/** The zone of the aimed cell and whatever the player knows about it, in one short line. */
export function aimLine(cell: number | undefined, known: readonly string[]): string {
  if (cell === undefined) return '';
  const zone = ZONES[cellZone(cell)].name;
  return [zone, ...known].join(' · ');
}
