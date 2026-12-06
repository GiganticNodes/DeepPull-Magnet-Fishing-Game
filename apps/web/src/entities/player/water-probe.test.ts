import { beforeAll, describe, expect, it } from 'vitest';

import { loadRapier, type Rapier, type RapierWorld } from '../../engine/physics/rapier.ts';
import { WALK_MAX_SLOPE, canClimb } from '../../systems/player/swim.ts';
import { createWaterProbe } from './water-probe.ts';

/**
 * The edge probe in front of a swimmer on real colliders (bug 58): a cut quarry ledge whose
 * wall rises from a shelf 1.15 m under the water, with a chamfered brow, as at Quarry Lake.
 * Before, the profile of the ground in front stopped a meter under the water, so the bed fell
 * out of it and the chamfer alone read as a gentle bank: the swimmer could not climb out.
 */

const LEVEL = -0.5;
const BED = -1.65;
const TOP = 0.81;
/** The wall's face stands this far along +Z; its brow is chamfered over `BEVEL` meters. */
const FACE = 1;
const BEVEL = 0.15;

let R: Rapier;
let world: RapierWorld;

beforeAll(async () => {
  R = await loadRapier();
  world = new R.World({ x: 0, y: -9.81, z: 0 });
  // The shelf under the water.
  world.createCollider(R.ColliderDesc.cuboid(10, 0.5, 10).setTranslation(0, BED - 0.5, 0));
  // The wall with its chamfered brow, as a closed prism across X: in the Z-Y plane the outline
  // runs bed -> up the face -> chamfer -> top, 4 m deep.
  const profile: [number, number][] = [
    [FACE, BED],
    [FACE, TOP - BEVEL],
    [FACE + BEVEL, TOP],
    [FACE + 4, TOP],
    [FACE + 4, BED],
  ];
  const positions: number[] = [];
  for (const x of [-5, 5]) for (const [z, y] of profile) positions.push(x, y, z);
  const n = profile.length;
  const indices: number[] = [];
  // The two caps (fans), then the sides between consecutive profile points.
  for (let i = 1; i < n - 1; i += 1) indices.push(0, i, i + 1, n, n + i + 1, n + i);
  for (let i = 0; i < n; i += 1) {
    const j = (i + 1) % n;
    indices.push(i, j, n + j, i, n + j, n + i);
  }
  world.createCollider(
    R.ColliderDesc.trimesh(Float32Array.from(positions), Uint32Array.from(indices)),
  );
  world.step();
});

describe('the edge probe at a quarry wall (bug 58)', () => {
  it('reads the wall as too steep to walk and lets the swimmer climb out, near or far', () => {
    const probe = createWaterProbe(world, R);
    const own = world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased());
    for (const z of [FACE - 1.2, FACE - 0.9, FACE - 0.6, FACE - 0.45, FACE - 0.36]) {
      const { facts, stand } = probe.edge(0, z, 0, LEVEL, BED, () => true, own);
      expect(facts.top?.y, `top from ${z}`).toBeCloseTo(TOP, 2);
      expect(facts.steepest ?? 0, `steepest from ${z}`).toBeGreaterThan(WALK_MAX_SLOPE);
      expect(canClimb(facts), `climb from ${z}`).toBe(true);
      expect(stand.z).toBeGreaterThan(FACE);
    }
    world.removeRigidBody(own);
  });
});
