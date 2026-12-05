import { ZONES, cellZone } from '@deeppull/game-data';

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

/** Why the throw at the marker cannot go, in one short line. Empty while a cast runs. */
export function blockerLine(blocker: ThrowBlocker, now: number): string {
  switch (blocker.kind) {
    case 'noTool':
      return 'None of your magnets works here';
    case 'offGrid':
      return 'Aim at the open water';
    case 'cable':
      return `${blocker.zone.name} zone: needs cable level ${blocker.zone.cableLevel}`;
    case 'cooldown':
      return `Murky here for ${formatDuration(secondsUntil(blocker.readyAt, now))}`;
    case 'interval':
      return `Line settling: ${formatDuration(secondsUntil(blocker.readyAt, now))}`;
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
    case 'cable':
      return `${blocker.zone.name} zone needs cable level ${blocker.zone.cableLevel}: aim nearer`;
    case 'cooldown':
      return `Murky here for ${formatDuration(secondsUntil(blocker.readyAt, now))}: aim at clear water`;
    case 'interval':
      return `Line settling: throw again in ${formatDuration(secondsUntil(blocker.readyAt, now))}`;
    case 'busy':
      return waitLine();
  }
}

/** What a fishing spot says when it is used and fishing cannot start at once. */
export function offerLine(offer: SpotOffer, lakeName: string): string {
  switch (offer.kind) {
    case 'fish':
      return '';
    case 'trip':
      return `Setting up at ${lakeName}: the trip starts here`;
    case 'setup':
      return 'Setting up your gear';
    case 'blocked':
      switch (offer.reason) {
        case 'permit':
          return `${lakeName} needs its permit (the Merchant sells it)`;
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

/**
 * The row of control hints while fishing: aim with the mouse, hold the throw key or the left
 * button and let go to throw, change the magnet, leave. While a cast runs it names the pull
 * rhythm instead (visual only: it never changes the result).
 */
export function hintParts(
  keys: HintKeys,
  state: { readonly busy: boolean; readonly tools: number },
): HintPart[] {
  if (state.busy) return [{ keys: [keys.throwKey, 'Click'], label: 'Tap to pull' }];
  const parts: HintPart[] = [
    { keys: ['Mouse'], label: 'Aim' },
    { keys: [keys.throwKey, 'Click'], label: 'Hold, let go to throw' },
  ];
  if (state.tools > 1) parts.push({ keys: [keys.magnetKey], label: 'Magnet' });
  parts.push({ keys: [keys.leaveKey], label: 'Leave' });
  return parts;
}

/** The hint row as one line of text, for screen readers. */
export function hintLine(
  keys: HintKeys,
  state: { readonly busy: boolean; readonly tools: number },
): string {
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
