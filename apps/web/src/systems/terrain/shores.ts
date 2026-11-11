import { forLake, type LakeId } from '@deeppull/game-data';

import { forwardOf, headingOf, lakeSite } from '../world-layout.ts';
import { LAKE_BIOMES } from './biomes.ts';
import type { PropPose } from './furniture.ts';
import { groundHeight } from './ground.ts';
import { between, createRandom, type Random } from './random.ts';

/**
 * The shore of each lake in its biome (PRD 15.3 group 1): reeds and stones at Village Pond,
 * reeds, logs, and boulders at Forest Lake, a concrete quay with bollards at City River, and
 * half sunken boulders at Quarry Lake. The water itself belongs to the lake scene. The near
 * shore, where the road ends and the angler stands, stays clear for the jetty, the dock, and
 * the crane pad. Pure and deterministic.
 */

export type ShoreKind = 'reed' | 'boulder' | 'log' | 'bollard';

export interface ShoreProp extends PropPose {
  readonly kind: ShoreKind;
  readonly scale: number;
}

/** A block of the quay: centered at its pose, `length` along its heading, `depth` across. */
export interface QuayBlock extends PropPose {
  readonly length: number;
  readonly depth: number;
  /** Height of the top above `y`, and of the bottom below it. */
  readonly top: number;
  readonly bottom: number;
}

/** Depth of the quay from the water's edge inland: it covers the bank. */
export const QUAY_DEPTH_METERS = 3.2;
const QUAY_TOP = 0.12;
/** Bollards stand on the quay this far from the water's edge. */
const BOLLARD_SETBACK_METERS = 0.6;
const QUAY_BOTTOM = -1.4;
/** The near shore is kept clear this far along the side shores. */
export const NEAR_SHORE_CLEAR_METERS = 9;

const SHORE_SEED = 0x5407e;

/** A shore edge of the water square, in lake coordinates. */
interface Edge {
  /** Unit direction from the center to the edge, in lake coordinates (across, along). */
  readonly outA: number;
  readonly outB: number;
  /** Range of the coordinate along the edge. */
  readonly from: number;
  readonly to: number;
}

function edgesOf(half: number): readonly Edge[] {
  return [
    // Left shore (across = -half), right shore (across = +half), far shore (along = +half).
    { outA: -1, outB: 0, from: -half + NEAR_SHORE_CLEAR_METERS, to: half },
    { outA: 1, outB: 0, from: -half + NEAR_SHORE_CLEAR_METERS, to: half },
    { outA: 0, outB: 1, from: -half, to: half },
  ];
}

/** World position of lake coordinates. */
function worldOf(lakeId: LakeId, across: number, along: number): { x: number; z: number } {
  const site = lakeSite(lakeId);
  const forward = forwardOf(site.heading);
  // Right of the heading is (-forward.z, forward.x).
  return {
    x: site.center.x - forward.z * across + forward.x * along,
    z: site.center.z + forward.x * across + forward.z * along,
  };
}

/** A point `outward` meters out of the water from edge position `t`. */
function edgePoint(
  lakeId: LakeId,
  edge: Edge,
  t: number,
  outward: number,
): { x: number; z: number } {
  const half = lakeSite(lakeId).size / 2;
  const across = edge.outA !== 0 ? edge.outA * (half + outward) : t;
  const along = edge.outB !== 0 ? edge.outB * (half + outward) : t;
  return worldOf(lakeId, across, along);
}

/** The heading of a direction given in lake coordinates. */
function headingIn(lakeId: LakeId, across: number, along: number): number {
  const site = lakeSite(lakeId);
  const forward = forwardOf(site.heading);
  return headingOf(-forward.z * across + forward.x * along, forward.x * across + forward.z * along);
}

function prop(
  lakeId: LakeId,
  kind: ShoreKind,
  edge: Edge,
  t: number,
  outward: number,
  scale: number,
  heading: number,
): ShoreProp {
  const at = edgePoint(lakeId, edge, t, outward);
  return { kind, x: at.x, z: at.z, y: groundHeight(at.x, at.z), heading, scale };
}

function walk(
  lakeId: LakeId,
  step: number,
  visit: (edge: Edge, t: number, random: Random) => void,
): void {
  const random = createRandom(SHORE_SEED + lakeId * 7919);
  for (const edge of edgesOf(lakeSite(lakeId).size / 2)) {
    for (let t = edge.from + step / 2; t < edge.to; t += step) visit(edge, t, random);
  }
}

const cache = new Map<LakeId, readonly ShoreProp[]>();

/** The props on the shore of a lake. */
export function shoreProps(lakeId: LakeId): readonly ShoreProp[] {
  const cached = cache.get(lakeId);
  if (cached !== undefined) return cached;
  const props: ShoreProp[] = [];
  const biome = forLake(LAKE_BIOMES, lakeId);
  const spin = (random: Random) => random() * Math.PI * 2;
  switch (biome) {
    case 'meadow':
      walk(lakeId, 2.2, (edge, t, random) => {
        const roll = random();
        const outward = between(random, -1.6, 0.4);
        if (roll < 0.55) {
          props.push(
            prop(lakeId, 'reed', edge, t, outward, between(random, 0.7, 1.3), spin(random)),
          );
        } else if (roll < 0.61) {
          const scale = between(random, 0.4, 0.9);
          props.push(
            prop(lakeId, 'boulder', edge, t, between(random, 0.6, 2.4), scale, spin(random)),
          );
        }
      });
      break;
    case 'woods':
      walk(lakeId, 2.6, (edge, t, random) => {
        const roll = random();
        if (roll < 0.25) {
          const outward = between(random, -1.4, 0.3);
          props.push(
            prop(lakeId, 'reed', edge, t, outward, between(random, 0.8, 1.4), spin(random)),
          );
        } else if (roll < 0.31) {
          const along = headingIn(lakeId, edge.outB, -edge.outA) + between(random, -0.4, 0.4);
          props.push(
            prop(lakeId, 'log', edge, t, between(random, 1, 3), between(random, 0.8, 1.2), along),
          );
        } else if (roll < 0.39) {
          const scale = between(random, 0.6, 1.4);
          props.push(
            prop(lakeId, 'boulder', edge, t, between(random, -0.5, 2.5), scale, spin(random)),
          );
        }
      });
      break;
    case 'urban':
      walk(lakeId, 8, (edge, t) => {
        const facing = headingIn(lakeId, -edge.outA, -edge.outB);
        props.push(prop(lakeId, 'bollard', edge, t, BOLLARD_SETBACK_METERS, 1, facing));
      });
      break;
    case 'rock':
      walk(lakeId, 3, (edge, t, random) => {
        const roll = random();
        if (roll < 0.45) {
          const scale = between(random, 1.2, 3);
          props.push(
            prop(lakeId, 'boulder', edge, t, between(random, -1, 1.2), scale, spin(random)),
          );
        } else if (roll < 0.6) {
          const scale = between(random, 2, 4.5);
          props.push(prop(lakeId, 'boulder', edge, t, between(random, 3, 7), scale, spin(random)));
        }
      });
      break;
  }
  // Bollards stand on the quay; give them its height rather than the bank under it.
  const settled = props.map((item) => (item.kind === 'bollard' ? { ...item, y: QUAY_TOP } : item));
  cache.set(lakeId, settled);
  return settled;
}

/** The blocks of the concrete quay of a lake with an urban bank; none elsewhere. */
export function quayBlocks(lakeId: LakeId): readonly QuayBlock[] {
  if (forLake(LAKE_BIOMES, lakeId) !== 'urban') return [];
  const half = lakeSite(lakeId).size / 2;
  const middle = half + QUAY_DEPTH_METERS / 2;
  const block = (across: number, along: number, dirA: number, dirB: number, length: number) => {
    const at = worldOf(lakeId, across, along);
    return {
      x: at.x,
      z: at.z,
      y: 0,
      heading: headingIn(lakeId, dirA, dirB),
      length,
      depth: QUAY_DEPTH_METERS,
      top: QUAY_TOP,
      bottom: QUAY_BOTTOM,
    };
  };
  return [
    // The side quays run along the lake from the near shore to the far shore.
    block(-middle, 0, 0, 1, half * 2),
    block(middle, 0, 0, 1, half * 2),
    // The far quay runs across and covers both far corners.
    block(0, middle, 1, 0, half * 2 + QUAY_DEPTH_METERS * 2),
  ];
}
