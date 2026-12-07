import {
  CONTAINERS,
  SKU_FAMILY,
  TREASURE_MAP_CODE,
  contentByCode,
  unpackOutcomeWord,
  type ToolClass,
} from '@deeppull/game-data';

import type { SoundSlotId } from '../../assets/manifest.ts';
import { EXHIBIT_ACTION } from '../../chain/exhibit.ts';
import { OPEN_ACTION } from '../../chain/open-container.ts';
import { PURCHASE_ACTION } from '../../chain/purchase.ts';
import { SCAN_ACTION } from '../../chain/scan.ts';
import type { TransactionPhase } from '../../chain/transaction-machine.ts';
import type { GamePanel } from '../../state/player-store.ts';
import type { OwnRecord, OwnScan } from '../../state/record-book.ts';
import { CAST_ACTION, type CastView } from '../fishing-flow.ts';
import { catchReaction } from './reward-mix.ts';
import { jingleSlot, strainSlot } from './slots.ts';

/**
 * Which sounds answer what the player does (PRD 16.2): the phases of a chain action
 * (PRD 13.3), the decrypted result of the player's own cast, an opened container, a scan, and
 * the panels. Every input is either public or the player's own decrypted result, so a sound
 * never tells more than the screen already shows. Pure.
 */

/** One sound, `delay` seconds after the moment it answers. */
export interface SoundCue {
  readonly id: SoundSlotId;
  readonly delay: number;
  /** Its loudness, 0 to 1 (default 1). */
  readonly gain?: number;
  /** Its pitch, 1 as recorded (default 1). */
  readonly rate?: number;
}

/** What a phase plays: sounds once as it begins, and a loop while it lasts. */
export interface PhaseCue {
  readonly once: readonly SoundCue[];
  readonly loop: SoundSlotId | undefined;
}

function cue(id: SoundSlotId, delay = 0): SoundCue {
  return { id, delay };
}

const SILENT: PhaseCue = { once: [], loop: undefined };

/** What other actions play once they are done, besides the success sound. */
const DONE_CUES: Readonly<Record<string, readonly SoundCue[]>> = {
  sell: [cue('sell')],
  [EXHIBIT_ACTION]: [cue('stamp'), cue('case-glass', 0.35)],
  claimMission: [cue('mission-complete')],
  equip: [cue('cosmetic-equip')],
  map: [cue('map-unfold')],
};

/**
 * Actions whose end is told by what they produced, so `done` plays nothing of its own: the
 * cast by its decrypted result, an opening by its content, a scan by its signals, and a trip
 * by the engine.
 */
const QUIET_DONE: ReadonlySet<string> = new Set([
  CAST_ACTION,
  OPEN_ACTION,
  SCAN_ACTION,
  PURCHASE_ACTION,
  'travel',
  'tow',
]);

/** The sounds of one phase of a chain action. */
export function phaseCue(action: string, phase: Exclude<TransactionPhase, 'idle'>): PhaseCue {
  if (phase === 'failed') return { once: [cue('tx-failed')], loop: undefined };
  if (phase === 'awaitingSignature') return SILENT;
  if (phase === 'done') {
    if (QUIET_DONE.has(action)) return SILENT;
    return { once: DONE_CUES[action] ?? [cue('tx-success')], loop: undefined };
  }
  switch (action) {
    case CAST_ACTION:
      // The rig's own timeline plays the cast as the screen shows it (`fishing-sounds.ts`).
      return SILENT;
    case OPEN_ACTION:
      // The box rattles while the lock is broken.
      return phase === 'preparing' || phase === 'pending'
        ? { once: [cue('container-rattle')], loop: undefined }
        : SILENT;
    case SCAN_ACTION:
      return { once: [], loop: 'detector-sweep' };
    case 'sell':
      return phase === 'pending' ? { once: [cue('scale')], loop: undefined } : SILENT;
    default:
      return SILENT;
  }
}

/**
 * The end of the player's own cast, once its result is decrypted (PRD 13.3 `done`): the item
 * breaks the surface, the magnet comes up empty, the cargo buzzer, the strain creak and snap
 * back, or the hazard.
 */
export function outcomeCue(view: CastView, tool: ToolClass): readonly SoundCue[] {
  switch (view.kind) {
    case 'caught': {
      // The magnet grabs, the find breaks the surface and drips, then goes into the hold. A
      // direct item plays the jingle of its tier, which the result card shows at the same time; a
      // container keeps its tier until it is opened. The angler reacts to the find: silent at
      // Junk and Common, a small "yes" at Uncommon or a container, a cheer from Rare up that
      // grows to Legendary (`catchReaction`).
      const surface: SoundCue[] =
        tool === 4
          ? [cue('metal-clang'), cue('item-surface', 0.25)]
          : [cue('magnet-latch'), cue('item-surface', 0.2)];
      const cues = [...surface, cue('item-drip', 0.9)];
      if (view.entry.kind === 'item') cues.push(cue(jingleSlot(view.entry.tier), 0.6));
      const reaction = catchReaction(view.entry.kind === 'item' ? view.entry.tier : 'container');
      if (reaction !== undefined) {
        cues.push({ id: reaction.id, delay: 1.1, gain: reaction.gain, rate: reaction.rate });
      }
      cues.push(cue('cargo-drop', 1.6));
      return cues;
    }
    case 'empty':
      return [cue('magnet-empty'), cue('player-sigh', 0.6)];
    case 'cargoFull':
      return [cue('item-surface'), cue('cargo-full', 0.6)];
    case 'stuck':
      return view.strain === 'almost'
        ? [cue(strainSlot(view.strain)), cue('cable-snap', 0.9)]
        : [cue(strainSlot(view.strain)), cue('player-effort', 0.2), cue('cable-snap', 0.9)];
    case 'hazard':
      return view.defused
        ? [cue('hazard-alarm'), cue('player-startled', 0.15), cue('hazard-defuse', 0.8)]
        : [cue('hazard-alarm'), cue('player-startled', 0.15), cue('hazard-explosion', 0.9)];
  }
}

/**
 * The tier from which the player cheers out loud at a catch: Rare (PRD 7.1 tier order). Below
 * it an Uncommon gets only a small pleased "yes" (`catchReaction` of `reward-mix.ts`).
 */
export const CHEER_TIER = 3;

/** Codes of the safes: they open with a heavy door, the others with a hinge. */
const SAFE_CODES: ReadonlySet<number> = new Set(
  CONTAINERS.filter((container) => /\bSafe\b/.test(container.name)).map(
    (container) => container.code,
  ),
);

/** The sound of a container coming open: a safe's heavy door, or a lid's hinge. */
export function lidSlot(containerCode: number | undefined): SoundSlotId {
  return containerCode !== undefined && SAFE_CODES.has(containerCode) ? 'safe-door' : 'hinge-creak';
}

/**
 * A container the player just opened: the lid or the door, then the jingle of the content's
 * tier, and the map unfolding when it held a Torn Treasure Map.
 */
export function openingCue(record: Pick<OwnRecord, 'outcome' | 'contentCode'>): SoundCue[] {
  let containerCode: number | undefined;
  try {
    containerCode = unpackOutcomeWord(record.outcome).code;
  } catch {
    containerCode = undefined;
  }
  const cues = [cue(lidSlot(containerCode))];
  try {
    cues.push(cue(jingleSlot(contentByCode(record.contentCode).tier), 0.4));
  } catch {
    // A content code outside the catalog: the lid alone.
  }
  if (record.contentCode === TREASURE_MAP_CODE) cues.push(cue('map-unfold', 1.2));
  return cues;
}

/** A scan the player just made: the strongest signal it found (0 nothing, 1 metal, 2 valuable). */
export function scanCue(scan: Pick<OwnScan, 'signals'>): SoundCue {
  if (scan.signals.includes(2)) return cue('detector-valuable');
  if (scan.signals.includes(1)) return cue('detector-metal');
  return cue('detector-empty');
}

/**
 * A settled purchase (its paid flag is public, PRD 12.3): the coins change hands, an upgrade of
 * the magnet, cable, cargo hold, or detector levels up, fuel runs into the tank, a vehicle starts.
 * A purchase the balance did not cover plays the failure tone. Pure.
 */
export function purchaseCue(sku: number, paid: boolean): readonly SoundCue[] {
  if (!paid) return [cue('tx-failed')];
  switch (Math.floor(sku / 256)) {
    case SKU_FAMILY.fuel:
      return [cue('buy'), cue('refuel', 0.3)];
    case SKU_FAMILY.magnet:
    case SKU_FAMILY.cable:
    case SKU_FAMILY.cargo:
    case SKU_FAMILY.detector:
      return [cue('buy'), cue('level-up', 0.5)];
    case SKU_FAMILY.vehicle:
      return [cue('buy'), cue('engine-start', 0.8)];
    case SKU_FAMILY.cosmetic:
      return [cue('buy'), cue('cosmetic-equip', 0.4)];
    default:
      return [cue('buy')];
  }
}

/** Counters behind a shop door: the bell rings as it opens. */
const DOOR_PANELS: ReadonlySet<GamePanel> = new Set(['merchant', 'workshop']);
/** Panels behind a building's door: the door swings as the player goes in. */
const BUILDING_PANELS: ReadonlySet<GamePanel> = new Set(['merchant', 'workshop', 'museum']);

/** A panel opening, changing, or closing. */
export function panelCue(
  previous: GamePanel | undefined,
  next: GamePanel | undefined,
): readonly SoundCue[] {
  if (previous === next) return [];
  if (next === undefined) {
    return previous !== undefined && BUILDING_PANELS.has(previous)
      ? [cue('panel-close'), cue('building-door', 0.05)]
      : [cue('panel-close')];
  }
  const cues = [cue('panel-open')];
  if (BUILDING_PANELS.has(next)) cues.push(cue('building-door', 0.02));
  if (DOOR_PANELS.has(next)) cues.push(cue('shop-door-bell', 0.1));
  if (next === 'board') cues.push(cue('board-pin', 0.1));
  return cues;
}
