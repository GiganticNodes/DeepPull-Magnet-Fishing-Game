import { existsSync } from 'node:fs';
import path from 'node:path';

import {
  COSMETIC_SLOT_BITS,
  COSMETIC_SLOTS,
  COSMETICS,
  TOOL_CLASSES,
  type Cosmetic,
  type CosmeticCategory,
  type ToolClass,
} from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { VEHICLE_SPECS } from '../driving/vehicle-specs.ts';
import {
  ALL_PAINT_SETS,
  ALL_SKIN_SETS,
  STICKER_SHEET,
  magnetLook,
  paintSet,
  skinSet,
  stickerDesign,
  vehicleLook,
} from './cosmetic-looks.ts';

const PUBLIC = path.resolve(import.meta.dirname, '..', '..', '..', 'public', 'assets');

/** Every magnet model the fishing rig can throw: four tool classes, three levels each. */
const MAGNET_SLOTS = TOOL_CLASSES.flatMap((toolClass) =>
  [1, 2, 3].map((level) => `magnet-class-${toolClass}-level-${level}`),
);

function ofCategory(category: CosmeticCategory): Cosmetic[] {
  return COSMETICS.filter((cosmetic) => cosmetic.category === category);
}

function named(name: string): Cosmetic {
  const cosmetic = COSMETICS.find((entry) => entry.name === name);
  if (cosmetic === undefined) throw new Error(`No cosmetic ${name}.`);
  return cosmetic;
}

function slotOf(category: CosmeticCategory, vehicleClass?: ToolClass): number {
  const slot = COSMETIC_SLOTS.find(
    (entry) => entry.category === category && entry.vehicleClass === vehicleClass,
  );
  if (slot === undefined) throw new Error(`No ${category} slot.`);
  return slot.slot;
}

/** An equipped word with `id` in each slot given. */
function wordOf(entries: readonly (readonly [number, number])[]): bigint {
  return entries.reduce(
    (word, [slot, id]) => word | (BigInt(id) << BigInt(slot * COSMETIC_SLOT_BITS)),
    0n,
  );
}

/** Fails unless every map of a set is a file the pipeline wrote (when the output is present). */
function expectFiles(maps: readonly (string | undefined)[], what: string): void {
  if (!existsSync(PUBLIC)) return;
  for (const map of maps) {
    if (map === undefined) continue;
    expect(existsSync(path.join(PUBLIC, map)), `${what}: ${map}`).toBe(true);
  }
}

describe('cosmetic texture sets', () => {
  it('has a paint set for every paint, made for the vehicle it is sold for', () => {
    const paints = ofCategory('paint');
    expect(paints).toHaveLength(12);
    for (const paint of paints) {
      const set = paintSet(paint);
      expect(set, paint.name).toBeDefined();
      if (set === undefined || paint.vehicleClass === undefined) continue;
      expect(set.model, paint.name).toBe(VEHICLE_SPECS[paint.vehicleClass].slot);
      expectFiles([set.albedo, set.normal, set.orm], paint.name);
    }
    // Each vehicle wears its own three finishes.
    for (const vehicleClass of TOOL_CLASSES) {
      const model = VEHICLE_SPECS[vehicleClass].slot;
      expect(ALL_PAINT_SETS.filter((set) => set.model === model)).toHaveLength(3);
    }
  });

  it('maps every sticker to its own design of the sheet', () => {
    const stickers = ofCategory('sticker');
    expect(STICKER_SHEET).toBeDefined();
    const designs = stickers.map((sticker) => stickerDesign(sticker));
    for (const [index, design] of designs.entries()) {
      const name = stickers[index]?.name ?? '';
      expect(design, name).toBeDefined();
      if (design === undefined) continue;
      const [u0, v0, u1, v1] = design.uv;
      expect(0 <= u0 && u0 < u1 && u1 <= 1 && 0 <= v0 && v0 < v1 && v1 <= 1, name).toBe(true);
      expect(design.aspect, name).toBeGreaterThan(0);
    }
    expect(new Set(designs.map((design) => design?.name)).size).toBe(stickers.length);
    if (STICKER_SHEET !== undefined) {
      expectFiles([STICKER_SHEET.albedo, STICKER_SHEET.normal, STICKER_SHEET.orm], 'stickers');
    }
  });

  it('has every skin on every magnet the player can throw', () => {
    const skins = ofCategory('magnetSkin');
    expect(skins).toHaveLength(4);
    expect(MAGNET_SLOTS).toHaveLength(12);
    for (const skin of skins) {
      for (const magnet of MAGNET_SLOTS) {
        const set = skinSet(skin, magnet);
        expect(set, `${skin.name} on ${magnet}`).toBeDefined();
        expect(set?.model).toBe(magnet);
        if (set !== undefined) {
          expectFiles([set.albedo, set.normal, set.orm, set.emissive], `${skin.name} ${magnet}`);
        }
      }
    }
    expect(ALL_SKIN_SETS).toHaveLength(skins.length * MAGNET_SLOTS.length);
    // Only the lit skin glows.
    const glowing = new Set(ALL_SKIN_SETS.filter((set) => set.emissive).map((set) => set.set));
    expect([...glowing]).toEqual(['neon']);
  });
});

describe('looks from the equipped word', () => {
  it('draws a bare vehicle and magnet when nothing is equipped', () => {
    for (const vehicleClass of TOOL_CLASSES) {
      expect(vehicleLook(0n, vehicleClass)).toEqual({ paint: undefined, sticker: undefined });
    }
    expect(magnetLook(0n, 'magnet-class-1-level-1')).toBeUndefined();
  });

  it('paints each vehicle from its own paint slot only', () => {
    const carMetallic = named('Metallic paint (Starter car)');
    const pickupPattern = named('Pattern paint (Pickup)');
    const word = wordOf([
      [slotOf('paint', 1), carMetallic.id],
      [slotOf('paint', 2), pickupPattern.id],
    ]);
    expect(vehicleLook(word, 1).paint).toMatchObject({ set: 'metallic', model: 'starter-car' });
    expect(vehicleLook(word, 2).paint).toMatchObject({ set: 'pattern', model: 'pickup' });
    expect(vehicleLook(word, 3).paint).toBeUndefined();
    // A paint id in another vehicle's slot (never accepted by the contract) draws nothing.
    const stray = wordOf([[slotOf('paint', 3), carMetallic.id]]);
    expect(vehicleLook(stray, 3).paint).toBeUndefined();
  });

  it('puts each vehicle its own sticker', () => {
    const duck = named('Cheerful Duck sticker');
    const anchor = named('Anchor Ring sticker');
    const word = wordOf([
      [slotOf('sticker', 2), duck.id],
      [slotOf('sticker', 4), anchor.id],
    ]);
    expect(vehicleLook(word, 2).sticker?.name).toBe('cheerful-duck');
    expect(vehicleLook(word, 4).sticker?.name).toBe('anchor-ring');
    expect(vehicleLook(word, 1).sticker).toBeUndefined();
  });

  it('dresses every magnet in the equipped skin, made for that magnet', () => {
    const neon = named('Neon');
    const word = wordOf([[slotOf('magnetSkin'), neon.id]]);
    for (const magnet of MAGNET_SLOTS) {
      const set = magnetLook(word, magnet);
      expect(set).toMatchObject({ set: 'neon', model: magnet });
      expect(set?.emissive).toBeDefined();
    }
    expect(magnetLook(word, 'magnet-class-9-level-9')).toBeUndefined();
  });

  it('gives the same set object for the same look, so a re-render changes nothing', () => {
    const word = wordOf([[slotOf('paint', 4), named('Solid color paint (Crane truck)').id]]);
    expect(vehicleLook(word, 4).paint).toBe(vehicleLook(word, 4).paint);
  });
});
