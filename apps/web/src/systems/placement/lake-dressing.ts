import { LAKE, type LakeId } from '@deeppull/game-data';

import { frameToWorld, lakeFrame, type LocationFrame } from '../locations/location-data.ts';
import { headingOf, type Place } from '../world-layout.ts';
import { DRESSING_BOXES, dressingOutline, type DressingModelId } from './dressing-models.ts';
import type { GroundSpot } from './footing.ts';

/**
 * The dressing of the lake shores (presentation only, off chain): what the Blender locations
 * leave bare between their water and the edge of their land. Canoes pulled up on the banks,
 * picnic spots and benches looking over the water, campsites and rock outcrops at Forest Lake
 * with the waterfall on its far shore, the lighthouse on the far bank of the City River, and the
 * rock crusher, its rail siding, and rubble on the rim of the quarry.
 *
 * The spots are fixed data in each lake's location frame (`across`, `toward`; `turn` is the
 * heading from the frame's, so 0 faces the far shore and PI the landing). They were chosen on the
 * shipped grounds and layouts, and `lake-dressing.test.ts` holds every one of them to it: on dry,
 * nearly level ground of the location, off the water, the road, the fishing spot, the herds'
 * homes, and every placement of the location, and apart from each other. The height of a piece
 * comes from the location's ground once it is mounted (`standOnGround`), the lowest under its
 * outline, so the dressing never floats on a slope. Public scenery: nothing here depends on the
 * lakebed.
 */

/** One piece of a lake's dressing, in the lake's location frame. */
export interface LakeDressingSpot {
  readonly model: DressingModelId;
  readonly across: number;
  readonly toward: number;
  /** Heading from the frame's heading, in radians: 0 faces the far shore, PI the landing. */
  readonly turn: number;
  readonly scale: number;
}

/** One piece of a lake's dressing in the world, before its height is known. */
export interface LakeDressingPose {
  readonly lakeId: LakeId;
  readonly model: DressingModelId;
  readonly x: number;
  readonly z: number;
  readonly heading: number;
  readonly scale: number;
  readonly outline: readonly GroundSpot[];
}

/** One piece of a lake's dressing standing on the location's ground. */
export interface LakeDressingPiece extends LakeDressingPose {
  readonly y: number;
}

const spot = (
  model: DressingModelId,
  across: number,
  toward: number,
  turn: number,
  scale = 1,
): LakeDressingSpot => ({ model, across, toward, turn, scale });

/** The pieces of each lake, in its location frame. */
export const LAKE_DRESSING: Readonly<Record<LakeId, readonly LakeDressingSpot[]>> = {
  [LAKE.villagePond]: [
    // Canoes on both banks, picnic spots and benches over the water, a boulder outcrop, a
    // paddock by the farm, and rubble at the edge of the meadow.
    spot('canoe', -31, 14, -0.32),
    spot('canoe', -32.64, 14.74, -0.5),
    spot('rock-small', -29.33, 16.98, -1.49, 0.45),
    spot('canoe', 32, -16, 2.78),
    spot('canoe', 33.61, -16.8, 2.6),
    spot('rock-small', 30.21, -18.91, 1.61, 0.45),
    spot('campfire', 38, 32, 2.27),
    spot('bench', 36.39, 30.65, -0.87),
    spot('bench', 39.88, 30.7, 0.4),
    spot('rock-small', 36.26, 33.28, 2.97, 0.5),
    spot('bush', 38.81, 34.77, -2.91, 0.9),
    spot('bench', -36, 26, 0.95),
    spot('bench', -34.84, 28.12, 0.7),
    spot('bush', -36.95, 24.34, -1.8, 0.85),
    spot('campfire', -22, 46, -2.7),
    spot('bench', -21.09, 44.11, 0.45),
    spot('bench', -20.27, 47.49, 1.72),
    spot('rock-small', -23.68, 44.64, -2, 0.5),
    spot('bush', -24.48, 47.47, -1.6, 0.9),
    spot('rock-large', 48, -32, -1.96, 1.15),
    spot('rock-small', 50.66, -30.17, -0.76, 0.75),
    spot('rock-small', 47.89, -35.05, 0.44, 0.55),
    spot('rock-large', 44.51, -30.75, 1.94, 0.8),
    spot('bush', 47.67, -28.17, -1.26, 0.9),
    spot('mud-patch', -48.11, -27.3, 2.33),
    spot('fence', -51.3, -27.4, 2.03),
    spot('fence', -50.35, -29.3, 2.03),
    spot('fence', -49.39, -31.21, 2.03),
    spot('fence', -48.44, -33.12, 2.03),
    spot('fence', -50.6, -25.3, -2.68),
    spot('fence', -48.7, -24.35, -2.68),
    spot('fence', -46.79, -23.39, -2.68),
    spot('bench', 20, 44, -0.43),
    spot('bench', 22.31, 43.28, -0.68),
    spot('bush', 18.19, 44.6, 3.11, 0.85),
    spot('bush', 24.08, 42.58, -1.37, 0.8),
    spot('rock-large', -50, 40, 2.1, 0.75),
    spot('rock-small', -52.05, 38.56, 1.2, 0.6),
    spot('rock-small', -49.33, 42.28, 3.1, 0.45),
    spot('rock-small', -52.19, 41.11, -1.69, 0.38),
    spot('rock-small', -47.58, 39.34, -0.29, 0.5),
  ],
  [LAKE.forestLake]: [
    // The waterfall on the far shore, two campsites, canoes on the banks, rock outcrops, a fire
    // ring, benches looking over the lake, and rubble in the woods.
    spot('waterfall', -1.5, 34.5, -2.75),
    spot('bush', -6.08, 35.63, -2.75, 0.9),
    spot('camping-tent', -42.97, 31.21, -1.9),
    spot('campfire', -40.37, 29.69, -2.2),
    spot('bench', -38.65, 31.03, 2.11),
    spot('rock-small', -41.07, 27.35, -1.8, 0.45),
    spot('camping-tent', 45.07, -22.54, 1.41),
    spot('campfire', 42.26, -21.46, 1.11),
    spot('bench', 40.78, -23.07, -0.86),
    spot('rock-small', 42.57, -19.05, 1.51, 0.45),
    spot('rock-small', 44.31, -24.95, -3.08, 0.55),
    spot('canoe', 28, -6, 3.03),
    spot('rock-small', 26.99, -9.26, 1.86, 0.45),
    spot('canoe', -30, 4, 0.32),
    spot('rock-large', 52, 42, -0.69, 1.15),
    spot('rock-small', 51.05, 45.09, 0.51, 0.75),
    spot('rock-small', 54.88, 40.98, 1.71, 0.55),
    spot('rock-large', 49.76, 39.04, -3.07, 0.8),
    spot('bush', 48.25, 42.83, 0.01, 0.9),
    spot('rock-large', -50, -42, 2.47, 1.15),
    spot('rock-small', -48.99, -45.07, -2.61, 0.75),
    spot('rock-small', -52.9, -41.04, -1.41, 0.55),
    spot('rock-large', -47.82, -39, 0.09, 0.8),
    spot('bush', -46.23, -42.75, -3.11, 0.9),
    spot('campfire', -22, -46, -0.45),
    spot('bench', -21.14, -44.2, 2.7),
    spot('bench', 16, 42, -0.36),
    spot('bench', 18.35, 41.43, -0.61),
    spot('bush', 14.15, 42.49, -3.11, 0.85),
    spot('bush', 20.16, 40.84, -1.31, 0.8),
    spot('rock-large', 10, 58, 1.03, 0.75),
    spot('rock-small', 7.75, 59.1, 0.13, 0.6),
    spot('rock-small', 12.32, 58.51, 2.03, 0.45),
    spot('rock-small', 9.92, 60.45, -2.75, 0.38),
    spot('rock-small', 10.59, 55.56, -1.35, 0.5),
  ],
  [LAKE.cityRiver]: [
    // The lighthouse on the far bank, benches along both embankments, canoes on the far bank, a
    // picnic spot, planters, and a rock outcrop.
    spot('lighthouse', -42, 50, -2.44),
    spot('bench', -35.7, 50.59, 2.27),
    spot('bush', -42.97, 43.7, -1.74),
    spot('rock-small', -47.19, 49.03, -1.24, 0.6),
    spot('bench', 32, -34, -2.39),
    spot('bench', 30.46, -35.86, -2.64),
    spot('bush', 33.25, -32.55, 1.16, 0.85),
    spot('bush', 29.14, -37.24, 2.96, 0.8),
    spot('bench', -40, -40, 2.36),
    spot('bench', -41.91, -38.52, 2.11),
    spot('bush', -38.52, -41.2, -0.39, 0.85),
    spot('bush', -43.32, -37.24, 1.41, 0.8),
    spot('canoe', 22, 30, -2.1),
    spot('canoe', 23.06, 31.45, -2.28),
    spot('rock-small', 24.56, 27.75, 3.01, 0.45),
    spot('campfire', 42, 56, 2.5),
    spot('bench', 40.74, 54.32, -0.64),
    spot('bench', 44.12, 55.16, 0.63),
    spot('rock-small', 40.02, 56.86, -3.09, 0.5),
    spot('bench', 44, -48, 0.74),
    spot('bush', 42.75, -49.15, 1.34, 0.85),
    spot('bush', 45.25, -46.85, 3.04, 0.85),
    spot('bench', -14, 54, -2.89),
    spot('bush', -12.35, 54.43, -2.29, 0.85),
    spot('bush', -15.65, 53.57, -0.59, 0.85),
    spot('rock-large', -56, -21.5, 2.14, 1.15),
    spot('rock-small', -56.05, -24.73, -2.95, 0.75),
    spot('rock-small', -58.43, -19.65, -1.75, 0.55),
    spot('bush', -52.68, -23.44, 2.84, 0.9),
  ],
  [LAKE.quarryLake]: [
    // The rock crusher with its rail siding, rubble and outcrops around the rim, a picnic spot
    // and a campsite of the quarry workers.
    spot('quarry-structures', -44, -38, 0.71),
    spot('rails', -39.75, -42.92, 2.28),
    spot('rock-large', -51.77, -43.39, 1.11),
    spot('rock-small', -48.44, -46.33, 2.01, 0.7),
    spot('rock-small', -38.21, -30.62, 2.71, 0.8),
    spot('rock-large', -34.9, -33.84, -2.57, 0.85),
    spot('rock-large', 42, -42, -1.16, 0.75),
    spot('rock-small', 44.19, -40.8, -2.06, 0.6),
    spot('rock-small', 41.08, -44.19, -0.16, 0.45),
    spot('rock-small', 44.05, -43.34, 1.34, 0.38),
    spot('rock-small', 39.67, -41.08, 2.74, 0.5),
    spot('rock-large', -52, 28, 2.28, 0.75),
    spot('rock-small', -53.75, 26.22, 1.38, 0.6),
    spot('rock-small', -51.75, 30.36, -3.01, 0.45),
    spot('rock-small', -54.35, 28.7, -1.51, 0.38),
    spot('rock-small', -49.5, 27.79, -0.11, 0.5),
    spot('rock-large', 46, 36, 0.29, 0.75),
    spot('rock-small', 45.07, 38.32, -0.61, 0.6),
    spot('rock-small', 48.06, 34.82, 1.29, 0.45),
    spot('rock-small', 47.58, 37.87, 2.79, 0.38),
    spot('rock-small', 44.81, 33.79, -2.09, 0.5),
    spot('rock-large', 2, 52, 0.16, 1.15),
    spot('rock-small', -0.95, 53.31, 1.36, 0.75),
    spot('rock-small', 4.66, 53.5, 2.56, 0.55),
    spot('rock-large', 2.76, 48.37, -2.22, 0.8),
    spot('bush', -1.09, 49.72, 0.86, 0.9),
    spot('rock-large', -30, -56, 2.85, 1.15),
    spot('rock-small', -27.92, -58.47, -2.23, 0.75),
    spot('rock-small', -33.05, -56.18, -1.03, 0.55),
    spot('rock-large', -29.09, -52.4, 0.47, 0.8),
    spot('bush', -26.22, -55.3, -2.73, 0.9),
    spot('campfire', 52, -18, 1.24),
    spot('bench', 50.02, -17.31, -1.9),
    spot('bench', 51.85, -20.28, -0.63),
    spot('rock-small', 52.21, -15.85, 1.94, 0.5),
    spot('bush', 54.79, -17.27, 2.34, 0.9),
    spot('rock-large', 20, -52, -1.57, 0.75),
    spot('rock-small', 22.49, -51.79, -2.47, 0.6),
    spot('rock-small', 18.27, -53.63, -0.57, 0.45),
    spot('rock-small', 21.33, -54.06, 0.93, 0.38),
    spot('rock-small', 18.24, -50.21, 2.33, 0.5),
    spot('camping-tent', -57.19, 6.13, -1.38),
    spot('campfire', -54.18, 6.11, -1.68),
    spot('bench', -53.36, 8.13, 2.63),
    spot('rock-small', -53.63, 3.73, -1.28, 0.45),
    spot('rock-small', -57.32, 8.66, 0.42, 0.55),
  ],
};

/** The world heading of a turn in a frame. */
function worldHeading(frame: LocationFrame, turn: number): number {
  const heading = frame.heading + turn;
  return headingOf(Math.sin(heading), Math.cos(heading));
}

/** The pieces of a lake's dressing in the world, by its location frame. */
export function lakeDressingPoses(lakeId: LakeId): LakeDressingPose[] {
  const frame = lakeFrame(lakeId);
  return LAKE_DRESSING[lakeId].map((item) => {
    const at = frameToWorld(frame, item.across, item.toward);
    const heading = worldHeading(frame, item.turn);
    return {
      lakeId,
      model: item.model,
      x: at.x,
      z: at.z,
      heading,
      scale: item.scale,
      outline: dressingOutline(item.model, { ...at, heading }, item.scale),
    };
  });
}

/** Points over a convex outline: its corners, points along its edges every meter, its middle. */
export function footingSamples(outline: readonly GroundSpot[]): GroundSpot[] {
  const samples: GroundSpot[] = [];
  let sumX = 0;
  let sumZ = 0;
  for (let index = 0; index < outline.length; index += 1) {
    const a = outline[index];
    const b = outline[(index + 1) % outline.length];
    if (a === undefined || b === undefined) continue;
    sumX += a.x;
    sumZ += a.z;
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z)));
    for (let step = 0; step < steps; step += 1) {
      samples.push({
        x: a.x + ((b.x - a.x) * step) / steps,
        z: a.z + ((b.z - a.z) * step) / steps,
      });
    }
  }
  samples.push({ x: sumX / outline.length, z: sumZ / outline.length });
  return samples;
}

/**
 * The pieces standing on a location's ground: each at the lowest ground under its outline, as
 * `ground` measures it (a ray onto the mounted location, or the shipped ground in the tests).
 * A piece without ground under some of its outline is left out.
 */
export function standOnGround(
  poses: readonly LakeDressingPose[],
  ground: (x: number, z: number) => number | undefined,
): LakeDressingPiece[] {
  const pieces: LakeDressingPiece[] = [];
  for (const pose of poses) {
    let low = Infinity;
    for (const sample of footingSamples(pose.outline)) {
      const height = ground(sample.x, sample.z);
      if (height === undefined) {
        low = Number.NaN;
        break;
      }
      low = Math.min(low, height);
    }
    if (Number.isFinite(low)) pieces.push({ ...pose, y: low });
  }
  return pieces;
}

/** The world point of the waterfall of Forest Lake, where its sound plays. */
/** Where the Quarry Lake rock crusher stands (its idle hum sounds there), if it is dressed. */
export function crusherPlace(): Place | undefined {
  const crusher = LAKE_DRESSING[LAKE.quarryLake].find((item) => item.model === 'quarry-structures');
  if (crusher === undefined) return undefined;
  return frameToWorld(lakeFrame(LAKE.quarryLake), crusher.across, crusher.toward);
}

export function waterfallPlace(): Place | undefined {
  const waterfall = LAKE_DRESSING[LAKE.forestLake].find((item) => item.model === 'waterfall');
  if (waterfall === undefined) return undefined;
  const frame = lakeFrame(LAKE.forestLake);
  // The water falls in front of the formation's middle. A turn `t` faces (-sin t, cos t) of
  // the frame (across, toward).
  const front = DRESSING_BOXES.waterfall.maxZ * 0.4 * waterfall.scale;
  return frameToWorld(
    frame,
    waterfall.across - Math.sin(waterfall.turn) * front,
    waterfall.toward + Math.cos(waterfall.turn) * front,
  );
}
