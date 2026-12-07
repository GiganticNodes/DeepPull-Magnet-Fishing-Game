import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { TIER_INDICES, type ToolClass } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { SOUND_SLOTS, isSoundSlotId, type SoundSlotId } from '../../assets/manifest.ts';
import type { GamePanel } from '../../state/player-store.ts';
import { FALLBACKS } from './audio-mix.ts';
import { catchReaction, splashOf, type Find } from './reward-mix.ts';
import { engineSlot, jingleSlot, strainSlot } from './slots.ts';
import { soundscapeOf, type SoundscapeInput } from './soundscape.ts';
import {
  ENGINE_LAYERS,
  TIRE_SURFACES,
  engineLayerSlot,
  skidSlot,
  tireRollSlot,
  type EngineKind,
} from './vehicle-sound-model.ts';

/**
 * Every sound of the game has something that plays it (agent 126's audit). A slot counts as
 * triggered when the game's code (tests, the manifest, and the mix tables aside) names it, when
 * one of the slot builders makes it (engine layers, tire loops, jingles, the soundscapes), or
 * when it stands in for a triggered slot that is not generated yet (`FALLBACKS`). A slot that
 * nothing plays must be listed below with the reason, or this test fails: a new sound cannot be
 * generated and then forgotten.
 */

/** Slots nothing plays, on purpose, with the reason. */
const UNTRIGGERED: Readonly<Partial<Record<SoundSlotId, string>>> = {
  'traffic-door':
    'unused: the ambient drivers never stop to get in or out (no such event in car-brain.ts); kept for when they do',
};

/** Animal calls are steered by the wildlife (`animal-sounds.ts`) and checked by `wiring.test.ts`. */
function isAnimal(id: string): boolean {
  return id.startsWith('animal-') || id === 'wing-flutter-distress';
}

/** Files that name ids without playing them: the manifest and the mix's tables. */
const NOT_TRIGGERS = new Set([
  'assets/manifest.ts',
  'systems/audio/audio-mix.ts',
  'systems/audio/reward-mix.ts',
]);

const SRC = path.resolve(import.meta.dirname, '../..');

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      sourceFiles(full, out);
    } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      const relative = path.relative(SRC, full).split(path.sep).join('/');
      if (!NOT_TRIGGERS.has(relative)) out.push(full);
    }
  }
  return out;
}

/** Every slot id written as a string in the game's code. */
function namedInCode(): Set<SoundSlotId> {
  const named = new Set<SoundSlotId>();
  for (const file of sourceFiles(SRC)) {
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(/['"`]([a-z0-9-]+)['"`]/g)) {
      const id = match[1] ?? '';
      if (isSoundSlotId(id)) named.add(id);
    }
  }
  return named;
}

/** Every slot the builders make. */
function built(): SoundSlotId[] {
  const ids: SoundSlotId[] = [];
  const kinds: readonly EngineKind[] = ['car', 'pickup', 'heavy-truck', 'crane'];
  for (const kind of kinds)
    for (const layer of ENGINE_LAYERS) ids.push(engineLayerSlot(kind, layer));
  for (const surface of TIRE_SURFACES) ids.push(tireRollSlot(surface), skidSlot(surface));
  for (const tier of TIER_INDICES) ids.push(jingleSlot(tier));
  for (const tool of [1, 2, 3, 4] as const satisfies readonly ToolClass[])
    ids.push(engineSlot(tool));
  for (const strain of ['almost', 'heavy', 'immovable'] as const) ids.push(strainSlot(strain));
  for (const tool of [1, 2, 3, 4] as const satisfies readonly ToolClass[])
    ids.push(splashOf(tool).id);
  for (const find of [...TIER_INDICES, 'container'] as const satisfies readonly Find[]) {
    const reaction = catchReaction(find);
    if (reaction !== undefined) ids.push(reaction.id);
  }
  const panels: readonly (GamePanel | undefined)[] = [undefined, 'merchant', 'workshop', 'museum'];
  for (const area of ['road', 0, 1, 2, 3, 4] as const) {
    for (const panel of panels) {
      for (const night of [false, true]) {
        for (const rain of [false, true]) {
          const input: SoundscapeInput = {
            area,
            destination: 2,
            panel,
            conditions: { night, rain },
          };
          ids.push(...soundscapeOf(input));
        }
      }
    }
  }
  return ids;
}

describe('sound coverage', () => {
  it('gives every sound of the game a trigger, or a written reason why it has none', () => {
    const triggered = new Set<SoundSlotId>([...namedInCode(), ...built()]);
    // An older sound standing in for a triggered one not generated yet plays in its place.
    for (const [id, fallback] of Object.entries(FALLBACKS)) {
      if (triggered.has(id as SoundSlotId)) triggered.add(fallback);
    }
    const silent = SOUND_SLOTS.map((slot) => slot.id).filter(
      (id) => !isAnimal(id) && !triggered.has(id) && UNTRIGGERED[id] === undefined,
    );
    expect(silent).toEqual([]);
    // A reason is only kept while it is needed.
    for (const id of Object.keys(UNTRIGGERED) as SoundSlotId[]) {
      expect(isSoundSlotId(id), id).toBe(true);
      expect(triggered.has(id), `${id} is triggered now: drop its reason`).toBe(false);
    }
  });

  it('triggers the sounds the audit found without one', () => {
    const named = namedInCode();
    for (const id of [
      'handbrake',
      'handbrake-release',
      'horn',
      'hydraulic-pump',
      'vehicle-hit-post',
      'brake-pad-loop',
      'vehicle-settle-creak',
      'reverse-engage-clunk',
    ] as const) {
      expect(named.has(id), id).toBe(true);
    }
  });
});
