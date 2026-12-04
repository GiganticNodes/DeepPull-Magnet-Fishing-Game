/**
 * The soft plants of the world (presentation only, never game rules): bushes, reeds, and tall
 * grass bend away from the player, the vehicle, and the animals that push through them, spring
 * back with a damped wobble (`foliage-push.ts`), shed a few leaves when something runs or drives
 * through, and hold a walker or a vehicle back a little (`foliage-slow.ts`). They never collide:
 * `systems/collision/solid-rules.ts` keeps every kind here passable, and a test holds the two
 * lists apart. Hedges are rows of the same bushes and stay passable too.
 */

export type FoliageKind = 'bush' | 'reeds' | 'grass';

export interface FoliageLook {
  /** The farthest the top of a plant bends aside, as a share of its height. */
  readonly bend: number;
  /** The breeze at the top of a plant, as a share of its height. */
  readonly breeze: number;
  /** The share of the walking speed a plant takes from a walker in its middle. */
  readonly walkHold: number;
  /** The share of the engine a plant takes from a vehicle in its middle. */
  readonly engineHold: number;
  /** The plant's hold on a vehicle in its middle, in meters per second squared. */
  readonly drag: number;
  /** How many leaves a burst sheds, per meter per second of the one passing through. */
  readonly leaves: number;
  /** The color of the leaves it sheds, sRGB (the leaf sprite shades it). */
  readonly leafColor: string;
}

export const FOLIAGE_LOOKS: Readonly<Record<FoliageKind, FoliageLook>> = {
  // A garden bush: stiff wood inside, the leaves part around a body. A walker loses a fifth of
  // the speed in the middle of one.
  bush: {
    bend: 0.3,
    breeze: 0.018,
    walkHold: 0.2,
    engineHold: 0.12,
    drag: 0.8,
    leaves: 1.6,
    leafColor: '#78a23e',
  },
  // Reeds and cattails: tall, thin, and supple; they lie down under a vehicle.
  reeds: {
    bend: 0.6,
    breeze: 0.045,
    walkHold: 0.12,
    engineHold: 0.06,
    drag: 0.4,
    leaves: 0.9,
    leafColor: '#a39a58',
  },
  // A tuft of grass and wildflowers: knee high and soft, barely a hold.
  grass: {
    bend: 0.65,
    breeze: 0.05,
    walkHold: 0.04,
    engineHold: 0,
    drag: 0.1,
    leaves: 0.5,
    leafColor: '#8fb24c',
  },
};

/** The soft plants of the Blender locations, by asset code (`layout.json`). */
export const LOCATION_FOLIAGE: ReadonlyMap<string, FoliageKind> = new Map<string, FoliageKind>([
  ['A-010', 'bush'], // bush
  ['A-011', 'reeds'], // reed and cattail clump
  ['A-015', 'grass'], // grass and wildflower tuft
]);

/** The soft plants among the model slots (the region's scatter and the roadside lots). */
export const SLOT_FOLIAGE = { bush: 'bush' } as const satisfies Readonly<
  Record<string, FoliageKind>
>;
