import { COSMETIC_SLOTS, type Cosmetic, type ToolClass } from '@deeppull/game-data';

import generated from '../../assets/cosmetic-textures.generated.json' with { type: 'json' };
import { cosmeticById, equippedOf } from '../../knowledge/cosmetics.ts';
import { VEHICLE_SPECS } from '../driving/vehicle-specs.ts';

/**
 * What the equipped cosmetics change on the models the world draws (PRD 8.18). The equipped word
 * is public contract state, so the look of a vehicle or a magnet follows from it alone: a paint
 * finish is a texture set made for its vehicle, a magnet skin a texture set per magnet model, and
 * a sticker one design of the sticker sheet placed on the vehicle (`sticker-spots.ts`). The sets
 * are written by the asset pipeline's cosmetic step (`cosmetic-textures.generated.json`); paths
 * are below `/assets/`. Nothing here touches the engine.
 */

/** One texture set that replaces a model's own maps. */
export interface CosmeticTextureSet {
  /** The finish or skin: `metallic`, `golden-magnet`. */
  readonly set: string;
  /** The model slot it was made for. */
  readonly model: string;
  readonly albedo: string;
  readonly normal: string;
  readonly orm: string;
  /** Glow, for a skin that lights up (Neon). */
  readonly emissive?: string;
}

/** One design of the sticker sheet. */
export interface StickerDesign {
  /** The design's slug: `anchor-ring`. */
  readonly name: string;
  /** Its rectangle in the sheet, `[u0, v0, u1, v1]`, origin at the bottom left. */
  readonly uv: readonly [number, number, number, number];
  /** Width over height. */
  readonly aspect: number;
}

/** The sticker sheet's maps and designs. */
export interface StickerSheet {
  readonly albedo: string;
  readonly normal: string;
  readonly orm: string;
  readonly designs: readonly StickerDesign[];
}

interface GeneratedFile {
  readonly paints: readonly CosmeticTextureSet[];
  readonly skins: readonly CosmeticTextureSet[];
  readonly stickers?: StickerSheet;
}

const FILE = generated as unknown as GeneratedFile;

/** The sticker sheet, or undefined when the pipeline wrote none. */
export const STICKER_SHEET: StickerSheet | undefined = FILE.stickers;

function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function setKey(set: string, model: string): string {
  return `${set}@${model}`;
}

const PAINTS = new Map(FILE.paints.map((entry) => [setKey(entry.set, entry.model), entry]));
const SKINS = new Map(FILE.skins.map((entry) => [setKey(entry.set, entry.model), entry]));
const DESIGNS = new Map((FILE.stickers?.designs ?? []).map((design) => [design.name, design]));

/** The finish of a paint: `metallic` for `Metallic paint (Pickup)`. */
export function paintFinish(cosmetic: Cosmetic): string | undefined {
  if (cosmetic.category !== 'paint') return undefined;
  const finish = /^(.+) paint \(.+\)$/.exec(cosmetic.name)?.[1];
  return finish === undefined ? undefined : slug(finish);
}

/** The skin of a magnet skin cosmetic: `diamond-plate`. */
export function skinName(cosmetic: Cosmetic): string | undefined {
  return cosmetic.category === 'magnetSkin' ? slug(cosmetic.name) : undefined;
}

/** The design of a sticker cosmetic: `anchor-ring` for `Anchor Ring sticker`. */
export function stickerName(cosmetic: Cosmetic): string | undefined {
  if (cosmetic.category !== 'sticker') return undefined;
  const design = /^(.+) sticker$/.exec(cosmetic.name)?.[1];
  return design === undefined ? undefined : slug(design);
}

/** The texture set of a paint on the model of the vehicle class it is sold for. */
export function paintSet(cosmetic: Cosmetic): CosmeticTextureSet | undefined {
  const finish = paintFinish(cosmetic);
  if (finish === undefined || cosmetic.vehicleClass === undefined) return undefined;
  return PAINTS.get(setKey(finish, VEHICLE_SPECS[cosmetic.vehicleClass].slot));
}

/** The texture set of a magnet skin on one magnet model (`magnet-class-2-level-3`). */
export function skinSet(cosmetic: Cosmetic, magnetSlot: string): CosmeticTextureSet | undefined {
  const skin = skinName(cosmetic);
  return skin === undefined ? undefined : SKINS.get(setKey(skin, magnetSlot));
}

/** The design a sticker cosmetic shows. */
export function stickerDesign(cosmetic: Cosmetic): StickerDesign | undefined {
  const name = stickerName(cosmetic);
  return name === undefined ? undefined : DESIGNS.get(name);
}

function equippedIn(
  word: bigint,
  category: Cosmetic['category'],
  vehicleClass?: ToolClass,
): Cosmetic | undefined {
  const slot = COSMETIC_SLOTS.find(
    (entry) => entry.category === category && entry.vehicleClass === vehicleClass,
  );
  if (slot === undefined) return undefined;
  return cosmeticById(equippedOf(word)[slot.slot] ?? 0);
}

/** What a vehicle wears: its paint set and its sticker, each undefined when none is equipped. */
export interface VehicleLook {
  readonly paint: CosmeticTextureSet | undefined;
  readonly sticker: StickerDesign | undefined;
}

/** The look of the vehicle of `vehicleClass` from the equipped word of its owner. */
export function vehicleLook(word: bigint, vehicleClass: ToolClass): VehicleLook {
  const paint = equippedIn(word, 'paint', vehicleClass);
  const sticker = equippedIn(word, 'sticker', vehicleClass);
  return {
    // A paint only ever sits in the slot of its own vehicle; the check keeps a stray id bare.
    paint: paint?.vehicleClass === vehicleClass ? paintSet(paint) : undefined,
    sticker: sticker === undefined ? undefined : stickerDesign(sticker),
  };
}

/** The skin set a magnet model wears from the equipped word, or undefined for its own look. */
export function magnetLook(word: bigint, magnetSlot: string): CosmeticTextureSet | undefined {
  const skin = equippedIn(word, 'magnetSkin');
  return skin === undefined ? undefined : skinSet(skin, magnetSlot);
}

/** Every paint set and skin set the pipeline wrote, for the checks. */
export const ALL_PAINT_SETS: readonly CosmeticTextureSet[] = FILE.paints;
export const ALL_SKIN_SETS: readonly CosmeticTextureSet[] = FILE.skins;
