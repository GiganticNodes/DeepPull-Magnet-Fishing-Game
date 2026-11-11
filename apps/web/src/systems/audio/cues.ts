import {
  CONTAINERS,
  TREASURE_MAP_CODE,
  contentByCode,
  isToolAllowed,
  unpackOutcomeWord,
  type ToolClass,
} from '@deeppull/game-data';

import type { SoundSlotId } from '../../assets/manifest.ts';
import { EXHIBIT_ACTION } from '../../chain/exhibit.ts';
import { OPEN_ACTION } from '../../chain/open-container.ts';
import { SCAN_ACTION } from '../../chain/scan.ts';
import type { TransactionPhase } from '../../chain/transaction-machine.ts';
import type { GamePanel } from '../../state/player-store.ts';
import type { OwnRecord, OwnScan } from '../../state/record-book.ts';
import { CAST_ACTION, type CastView } from '../fishing-flow.ts';
import type { WorldArea } from '../world-sync.ts';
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

/**
 * The tool a cast at the player's place most likely uses: the magnet of the vehicle when the
 * lake allows it, otherwise the hand rope. It matches the default of the fishing panel, and it
 * only picks the sounds of a cast in flight; the outcome uses the tool of the record.
 */
export function castTool(vehicleClass: ToolClass, area: WorldArea): ToolClass {
  if (area === 'road' || area === 0) return 1;
  return isToolAllowed(area, vehicleClass) ? vehicleClass : 1;
}

type CastPhase = 'preparing' | 'pending' | 'confirmed' | 'decrypting';

/**
 * A cast per tool class (PRD 13.3 and 16.2): the rope swings or the winch and the crane pay
 * out, the magnet splashes and bubbles sink, the cable strains, and the line comes in.
 */
const CAST_CUES: Readonly<Record<ToolClass, Readonly<Record<CastPhase, PhaseCue>>>> = {
  1: {
    preparing: { once: [cue('rope-swing')], loop: undefined },
    pending: { once: [cue('splash')], loop: 'bubbles' },
    confirmed: { once: [], loop: 'bubbles' },
    decrypting: { once: [], loop: 'reel-hand' },
  },
  2: {
    preparing: { once: [], loop: 'winch-motor' },
    pending: { once: [cue('splash')], loop: 'bubbles' },
    confirmed: { once: [cue('cable-strain')], loop: 'bubbles' },
    decrypting: { once: [], loop: 'winch-motor' },
  },
  3: {
    preparing: { once: [], loop: 'hydraulic-pump' },
    pending: { once: [cue('splash')], loop: 'bubbles' },
    confirmed: { once: [cue('cable-strain')], loop: 'bubbles' },
    decrypting: { once: [], loop: 'winch-motor' },
  },
  4: {
    preparing: { once: [cue('crane-creak')], loop: 'hydraulic-pump' },
    pending: { once: [cue('splash')], loop: 'electromagnet-hum' },
    confirmed: { once: [cue('crane-creak')], loop: 'electromagnet-hum' },
    decrypting: { once: [], loop: 'electromagnet-hum' },
  },
};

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
  'travel',
  'tow',
]);

/**
 * The sounds of one phase of a chain action.
 *
 * @param tool The tool of a cast; other actions ignore it.
 */
export function phaseCue(
  action: string,
  phase: Exclude<TransactionPhase, 'idle'>,
  tool: ToolClass,
): PhaseCue {
  if (phase === 'failed') return { once: [cue('tx-failed')], loop: undefined };
  if (phase === 'awaitingSignature') return SILENT;
  if (phase === 'done') {
    if (QUIET_DONE.has(action)) return SILENT;
    return { once: DONE_CUES[action] ?? [cue('tx-success')], loop: undefined };
  }
  switch (action) {
    case CAST_ACTION:
      return CAST_CUES[tool][phase];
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
    case 'caught':
      return tool === 4 ? [cue('metal-clang'), cue('item-surface', 0.25)] : [cue('item-surface')];
    case 'empty':
      return [cue('magnet-empty')];
    case 'cargoFull':
      return [cue('item-surface'), cue('cargo-full', 0.6)];
    case 'stuck':
      return [cue(strainSlot(view.strain)), cue('cable-snap', 0.9)];
    case 'hazard':
      return view.defused
        ? [cue('hazard-alarm'), cue('hazard-defuse', 0.8)]
        : [cue('hazard-alarm'), cue('hazard-explosion', 0.9)];
  }
}

/** Codes of the safes: they open with a heavy door, the others with a hinge. */
const SAFE_CODES: ReadonlySet<number> = new Set(
  CONTAINERS.filter((container) => /\bSafe\b/.test(container.name)).map(
    (container) => container.code,
  ),
);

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
  const cues = [
    cue(containerCode !== undefined && SAFE_CODES.has(containerCode) ? 'safe-door' : 'hinge-creak'),
  ];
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

/** Counters behind a shop door: the bell rings as it opens. */
const DOOR_PANELS: ReadonlySet<GamePanel> = new Set(['merchant', 'workshop']);

/** A panel opening, changing, or closing. */
export function panelCue(
  previous: GamePanel | undefined,
  next: GamePanel | undefined,
): readonly SoundCue[] {
  if (previous === next) return [];
  if (next === undefined) return [cue('panel-close')];
  return DOOR_PANELS.has(next) ? [cue('panel-open'), cue('door-bell', 0.05)] : [cue('panel-open')];
}
