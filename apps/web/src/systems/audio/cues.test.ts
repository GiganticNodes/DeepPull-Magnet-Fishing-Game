import {
  DIRECT_ITEMS,
  HAZARDS,
  SKU_FAMILY,
  TREASURE_MAP_CODE,
  contentCode,
  lakebedEntryByCode,
  packOutcomeWord,
  strainBound,
  CAST_RESULT,
} from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { SOUND_SLOTS } from '../../assets/manifest.ts';
import type { TransactionPhase } from '../../chain/transaction-machine.ts';
import { CAST_ACTION, type CastView } from '../fishing-flow.ts';
import {
  CHEER_TIER,
  openingCue,
  outcomeCue,
  panelCue,
  phaseCue,
  purchaseCue,
  scanCue,
  type SoundCue,
} from './cues.ts';
import { jingleSlot } from './slots.ts';

const ids = (cues: readonly SoundCue[]) => cues.map((cue) => cue.id);
const PHASES: readonly Exclude<TransactionPhase, 'idle'>[] = [
  'preparing',
  'awaitingSignature',
  'pending',
  'confirmed',
  'decrypting',
  'done',
  'failed',
];

describe('phase cues', () => {
  it('leave a cast to the rig, but for a failure (PRD 13.3)', () => {
    // The rig's timeline plays the throw, the splash, and the pull as the screen shows them
    // (`fishing-sounds.ts`): the transaction's phases stay silent.
    for (const phase of ['preparing', 'pending', 'confirmed', 'decrypting', 'done'] as const) {
      expect(phaseCue(CAST_ACTION, phase)).toEqual({ once: [], loop: undefined });
    }
    expect(ids(phaseCue(CAST_ACTION, 'failed').once)).toEqual(['tx-failed']);
  });

  it('answer every action: success, failure, and the sounds of the town', () => {
    expect(ids(phaseCue('topUp', 'done').once)).toEqual(['tx-success']);
    expect(ids(phaseCue('purchase', 'failed').once)).toEqual(['tx-failed']);
    expect(ids(phaseCue(CAST_ACTION, 'failed').once)).toEqual(['tx-failed']);
    expect(ids(phaseCue('sell', 'pending').once)).toEqual(['scale']);
    expect(ids(phaseCue('sell', 'done').once)).toEqual(['sell']);
    expect(ids(phaseCue('exhibit', 'done').once)).toEqual(['stamp', 'case-glass']);
    expect(phaseCue('scan', 'decrypting').loop).toBe('detector-sweep');
    expect(ids(phaseCue('open', 'pending').once)).toEqual(['container-rattle']);
    expect(phaseCue('travel', 'done').once).toEqual([]);
    expect(phaseCue('register', 'awaitingSignature').once).toEqual([]);
  });

  it('only name slots of the manifest', () => {
    const known = new Set<string>(SOUND_SLOTS.map((slot) => slot.id));
    for (const action of [CAST_ACTION, 'open', 'scan', 'sell', 'exhibit', 'map', 'equip', 'x']) {
      for (const phase of PHASES) {
        const cue = phaseCue(action, phase);
        for (const id of [...ids(cue.once), ...(cue.loop === undefined ? [] : [cue.loop])]) {
          expect(known.has(id), `${action} ${phase}: ${id}`).toBe(true);
        }
      }
    }
  });
});

describe('outcome cues', () => {
  const hazard = HAZARDS[0];
  if (hazard === undefined) throw new Error('No hazard in the catalog.');
  const item = lakebedEntryByCode(1);
  if (item.kind !== 'item') throw new Error('Code 1 is not an item.');

  it('sound each result of the player own cast (PRD 16.2)', () => {
    const caught: CastView = { kind: 'caught', entry: item, grams: 500, value: 8 };
    const jingle = jingleSlot(item.tier);
    expect(ids(outcomeCue(caught, 1))).toEqual([
      'magnet-latch',
      'item-surface',
      'item-drip',
      jingle,
      'cargo-drop',
    ]);
    expect(ids(outcomeCue(caught, 4)).slice(0, 2)).toEqual(['metal-clang', 'item-surface']);
    // The jingle of the tier comes with the result card; the player cheers from Rare up.
    const rare = DIRECT_ITEMS.find((entry) => entry.tier >= CHEER_TIER);
    if (rare === undefined) throw new Error('No Rare item in the catalog.');
    const cheer = ids(outcomeCue({ kind: 'caught', entry: rare, grams: 500, value: 80 }, 1));
    expect(cheer).toContain('player-cheer');
    expect(ids(outcomeCue(caught, 1))).not.toContain('player-cheer');
    expect(ids(outcomeCue({ kind: 'empty' }, 1))).toEqual(['magnet-empty', 'player-sigh']);
    expect(ids(outcomeCue({ kind: 'cargoFull' }, 1))).toEqual(['item-surface', 'cargo-full']);
    const stuck: CastView = {
      kind: 'stuck',
      strain: 'heavy',
      bound: strainBound(CAST_RESULT.stuckHeavy, 10_000),
    };
    expect(ids(outcomeCue(stuck, 2))).toEqual(['strain-heavy', 'player-effort', 'cable-snap']);
    expect(outcomeCue(stuck, 2)[2]?.delay).toBeGreaterThan(0);
    const blast: CastView = { kind: 'hazard', entry: hazard, coins: 50, defused: false };
    // The blast is the reveal itself: no alarm runs ahead of it.
    expect(ids(outcomeCue(blast, 1))).toEqual(['hazard-explosion', 'player-startled']);
    expect(ids(outcomeCue({ ...blast, defused: true }, 1))).toEqual([
      'hazard-alarm',
      'player-startled',
      'hazard-defuse',
    ]);
  });

  it('open a safe by its door, a chest by its hinge, then the jingle of the tier', () => {
    const word = (code: number) => packOutcomeWord({ code, grams: 1_000, value: 0 });
    const safe = openingCue({ outcome: word(53), contentCode: contentCode(5, 0) });
    expect(ids(safe)).toEqual(['safe-door', 'jingle-legendary']);
    const chest = openingCue({ outcome: word(50), contentCode: contentCode(0, 1) });
    expect(ids(chest)).toEqual(['hinge-creak', 'jingle-junk']);
    const map = openingCue({ outcome: word(51), contentCode: TREASURE_MAP_CODE });
    expect(ids(map)).toEqual(['hinge-creak', 'jingle-rare', 'map-unfold']);
    expect(ids(openingCue({ outcome: 0n, contentCode: 0 }))).toEqual(['hinge-creak']);
  });

  it('beep for the strongest signal of a scan', () => {
    expect(scanCue({ signals: [0, 1, 2, 0] }).id).toBe('detector-valuable');
    expect(scanCue({ signals: [0, 1, 0] }).id).toBe('detector-metal');
    expect(scanCue({ signals: [0, 0] }).id).toBe('detector-empty');
  });

  it('open, change, and close panels, with the shop bell', () => {
    expect(ids(panelCue(undefined, 'map'))).toEqual(['panel-open']);
    expect(ids(panelCue('map', 'merchant'))).toEqual([
      'panel-open',
      'building-door',
      'shop-door-bell',
    ]);
    expect(ids(panelCue(undefined, 'museum'))).toEqual(['panel-open', 'building-door']);
    expect(ids(panelCue('museum', undefined))).toEqual(['panel-close', 'building-door']);
    expect(ids(panelCue(undefined, 'board'))).toEqual(['panel-open', 'board-pin']);
    expect(ids(panelCue('map', undefined))).toEqual(['panel-close']);
    expect(panelCue('map', 'map')).toEqual([]);
  });

  it('answer a settled purchase by what was bought', () => {
    const sku = (family: number) => family * 256 + 1;
    expect(ids(purchaseCue(sku(SKU_FAMILY.fuel), true))).toEqual(['buy', 'refuel']);
    expect(ids(purchaseCue(sku(SKU_FAMILY.magnet), true))).toEqual(['buy', 'level-up']);
    expect(ids(purchaseCue(sku(SKU_FAMILY.vehicle), true))).toEqual(['buy', 'engine-start']);
    expect(ids(purchaseCue(sku(SKU_FAMILY.cosmetic), true))).toEqual(['buy', 'cosmetic-equip']);
    expect(ids(purchaseCue(sku(SKU_FAMILY.magnet), false))).toEqual(['tx-failed']);
  });
});
