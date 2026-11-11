import {
  HAZARDS,
  TOOL_CLASSES,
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
  castTool,
  openingCue,
  outcomeCue,
  panelCue,
  phaseCue,
  scanCue,
  type SoundCue,
} from './cues.ts';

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
  it('follow a rope cast through its phases (PRD 13.3)', () => {
    expect(ids(phaseCue(CAST_ACTION, 'preparing', 1).once)).toEqual(['rope-swing']);
    expect(phaseCue(CAST_ACTION, 'pending', 1)).toEqual({
      once: [{ id: 'splash', delay: 0 }],
      loop: 'bubbles',
    });
    expect(phaseCue(CAST_ACTION, 'decrypting', 1).loop).toBe('reel-hand');
    // The result is told by the decrypted record, not by the phase.
    expect(phaseCue(CAST_ACTION, 'done', 1)).toEqual({ once: [], loop: undefined });
  });

  it('give the winch, the heavy truck, and the crane their own sounds', () => {
    expect(phaseCue(CAST_ACTION, 'preparing', 2).loop).toBe('winch-motor');
    expect(phaseCue(CAST_ACTION, 'preparing', 3).loop).toBe('hydraulic-pump');
    expect(ids(phaseCue(CAST_ACTION, 'confirmed', 3).once)).toEqual(['cable-strain']);
    expect(ids(phaseCue(CAST_ACTION, 'preparing', 4).once)).toEqual(['crane-creak']);
    expect(phaseCue(CAST_ACTION, 'decrypting', 4).loop).toBe('electromagnet-hum');
  });

  it('answer every action: success, failure, and the sounds of the town', () => {
    expect(ids(phaseCue('topUp', 'done', 1).once)).toEqual(['tx-success']);
    expect(ids(phaseCue('purchase', 'failed', 1).once)).toEqual(['tx-failed']);
    expect(ids(phaseCue(CAST_ACTION, 'failed', 4).once)).toEqual(['tx-failed']);
    expect(ids(phaseCue('sell', 'pending', 1).once)).toEqual(['scale']);
    expect(ids(phaseCue('sell', 'done', 1).once)).toEqual(['sell']);
    expect(ids(phaseCue('exhibit', 'done', 1).once)).toEqual(['stamp', 'case-glass']);
    expect(phaseCue('scan', 'decrypting', 1).loop).toBe('detector-sweep');
    expect(ids(phaseCue('open', 'pending', 1).once)).toEqual(['container-rattle']);
    expect(phaseCue('travel', 'done', 1).once).toEqual([]);
    expect(phaseCue('register', 'awaitingSignature', 1).once).toEqual([]);
  });

  it('only name slots of the manifest', () => {
    const known = new Set<string>(SOUND_SLOTS.map((slot) => slot.id));
    for (const action of [CAST_ACTION, 'open', 'scan', 'sell', 'exhibit', 'map', 'equip', 'x']) {
      for (const phase of PHASES) {
        for (const tool of TOOL_CLASSES) {
          const cue = phaseCue(action, phase, tool);
          for (const id of [...ids(cue.once), ...(cue.loop === undefined ? [] : [cue.loop])]) {
            expect(known.has(id), `${action} ${phase} ${tool}: ${id}`).toBe(true);
          }
        }
      }
    }
  });

  it('guess the tool of a cast from the vehicle and the lake', () => {
    expect(castTool(4, 3)).toBe(4);
    // The crane cannot work at Forest Lake: the rope it is.
    expect(castTool(4, 2)).toBe(1);
    expect(castTool(2, 'road')).toBe(1);
  });
});

describe('outcome cues', () => {
  const hazard = HAZARDS[0];
  if (hazard === undefined) throw new Error('No hazard in the catalog.');
  const item = lakebedEntryByCode(1);
  if (item.kind === 'hazard') throw new Error('Code 1 is not an item.');

  it('sound each result of the player own cast (PRD 16.2)', () => {
    const caught: CastView = { kind: 'caught', entry: item, grams: 500, value: 8 };
    expect(ids(outcomeCue(caught, 1))).toEqual(['item-surface']);
    expect(ids(outcomeCue(caught, 4))).toEqual(['metal-clang', 'item-surface']);
    expect(ids(outcomeCue({ kind: 'empty' }, 1))).toEqual(['magnet-empty']);
    expect(ids(outcomeCue({ kind: 'cargoFull' }, 1))).toEqual(['item-surface', 'cargo-full']);
    const stuck: CastView = {
      kind: 'stuck',
      strain: 'heavy',
      bound: strainBound(CAST_RESULT.stuckHeavy, 10_000),
    };
    expect(ids(outcomeCue(stuck, 2))).toEqual(['strain-heavy', 'cable-snap']);
    expect(outcomeCue(stuck, 2)[1]?.delay).toBeGreaterThan(0);
    const blast: CastView = { kind: 'hazard', entry: hazard, coins: 50, defused: false };
    expect(ids(outcomeCue(blast, 1))).toEqual(['hazard-alarm', 'hazard-explosion']);
    expect(ids(outcomeCue({ ...blast, defused: true }, 1))).toEqual([
      'hazard-alarm',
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
    expect(ids(panelCue('map', 'merchant'))).toEqual(['panel-open', 'door-bell']);
    expect(ids(panelCue('map', undefined))).toEqual(['panel-close']);
    expect(panelCue('map', 'map')).toEqual([]);
  });
});
