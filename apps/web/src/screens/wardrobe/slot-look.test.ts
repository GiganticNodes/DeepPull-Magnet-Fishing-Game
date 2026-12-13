import { COSMETIC_SLOTS, COSMETICS, type CosmeticSlot } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import {
  cosmeticThumbnail,
  magnetThumbnail,
  thumbnailOf,
  vehicleThumbnail,
} from '../../assets/icons.ts';
import { emptyValue, slotView, whereSold } from './slot-look.ts';

function slotOf(category: CosmeticSlot['category'], vehicleClass?: number): CosmeticSlot {
  const slot = COSMETIC_SLOTS.find(
    (candidate) => candidate.category === category && candidate.vehicleClass === vehicleClass,
  );
  if (slot === undefined) throw new Error(`No ${category} slot.`);
  return slot;
}

function cosmeticNamed(name: string) {
  const cosmetic = COSMETICS.find((candidate) => candidate.name === name);
  if (cosmetic === undefined) throw new Error(`No cosmetic ${name}.`);
  return cosmetic;
}

describe('wardrobe slot looks', () => {
  it('shows a worn cosmetic by its own picture and name', () => {
    const hardHat = cosmeticNamed('Hard Hat');
    expect(slotView(slotOf('hat'), hardHat.id)).toEqual({
      look: 'worn',
      picture: cosmeticThumbnail(hardHat),
      value: 'Hard Hat',
    });
    const metallic = cosmeticNamed('Metallic paint (Starter car)');
    expect(slotView(slotOf('paint', 1), metallic.id).picture).toEqual(
      thumbnailOf('paint-metallic-starter-car'),
    );
    const duck = cosmeticNamed('Cheerful Duck sticker');
    expect(slotView(slotOf('sticker', 1), duck.id).picture).toEqual(
      thumbnailOf('sticker-cheerful-duck'),
    );
  });

  it('pictures an empty slot by the first wearable or sticker of its kind', () => {
    const cases = [
      ['hat', 'Bucket Hat', 'No hat'],
      ['vest', 'Fishing Vest', 'No vest'],
      ['boots', 'Rubber Boots', 'No boots'],
    ] as const;
    for (const [category, first, value] of cases) {
      expect(slotView(slotOf(category), 0)).toEqual({
        look: 'empty',
        picture: cosmeticThumbnail(cosmeticNamed(first)),
        value,
      });
    }
    // Every vehicle's sticker slot shows the first sticker of the sheet, a real picture.
    expect(thumbnailOf('sticker-anchor-ring')).toBeDefined();
    for (const vehicleClass of [1, 2, 3, 4]) {
      expect(slotView(slotOf('sticker', vehicleClass), 0)).toEqual({
        look: 'empty',
        picture: thumbnailOf('sticker-anchor-ring'),
        value: 'No sticker',
      });
    }
  });

  it('shows a vehicle in its factory paint and the plain starter magnet', () => {
    for (const vehicleClass of [1, 2, 3, 4] as const) {
      expect(slotView(slotOf('paint', vehicleClass), 0)).toEqual({
        look: 'stock',
        picture: vehicleThumbnail(vehicleClass),
        value: 'Factory paint',
      });
    }
    expect(slotView(slotOf('magnetSkin'), 0)).toEqual({
      look: 'stock',
      picture: magnetThumbnail(1, 1),
      value: 'No skin',
    });
  });

  it('has a picture for every slot, empty or filled', () => {
    for (const slot of COSMETIC_SLOTS) {
      expect(slotView(slot, 0).picture, `empty slot ${slot.slot}`).toBeDefined();
      for (const cosmetic of COSMETICS.filter((entry) => entry.category === slot.category)) {
        expect(slotView(slot, cosmetic.id).picture, cosmetic.name).toBeDefined();
      }
    }
  });

  it('names the choice that empties a slot and where its cosmetics are sold', () => {
    expect(emptyValue('paint')).toBe('Factory paint');
    expect(whereSold(slotOf('hat'))).toBe('Buy one above');
    expect(whereSold(slotOf('magnetSkin'))).toBe('Buy at the workshop');
    expect(whereSold(slotOf('sticker', 1))).toBe('Buy at the workshop');
  });
});
