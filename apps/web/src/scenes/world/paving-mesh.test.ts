import { describe, expect, it } from 'vitest';

import { roadsideLots } from '../../systems/placement/roadside-lots.ts';
import { groundSurface, surfaceHeight } from '../../systems/terrain/ground-layers.ts';
import { mergeParts } from '../town/kit.ts';
import { squareParts, squarePaving } from '../town/town-models.ts';
import { openGround } from './paving-exposure.ts';
import { PAVING_LOOKS } from './paving-look.ts';
import {
  buildPavingMesh,
  buildPavingMeshes,
  convexHull,
  insetOutline,
  outlineWidth,
  pavingPieceOfPart,
  type PavingMesh,
  type PavingPiece,
} from './paving-mesh.ts';
import { LOT_PAVING_KINDS, lotPaving, lotPavingParts } from './roadside-paving.ts';

/** The edge share (green) of every vertex of a mesh. */
function edgeShares(mesh: PavingMesh): number[] {
  const shares: number[] = [];
  for (let vertex = 0; vertex < mesh.vertexCount; vertex += 1) {
    shares.push(mesh.colors[vertex * 4 + 1] ?? NaN);
  }
  return shares;
}

/** The area of the up-facing triangles of a mesh, seen from above. */
function topArea(positions: Float32Array): number {
  let area = 0;
  for (let at = 0; at + 8 < positions.length; at += 9) {
    const ax = positions[at] ?? 0;
    const az = positions[at + 2] ?? 0;
    const bx = positions[at + 3] ?? 0;
    const bz = positions[at + 5] ?? 0;
    const cx = positions[at + 6] ?? 0;
    const cz = positions[at + 8] ?? 0;
    area += -((bx - ax) * (cz - az) - (bz - az) * (cx - ax)) / 2;
  }
  return area;
}

const SLAB: PavingPiece = {
  kind: 'concrete',
  outline: [
    [-3, -5],
    [3, -5],
    [3, 5],
    [-3, 5],
  ],
  top: 0.01,
  x: 0,
  z: 0,
  heading: 0,
};

describe('paving outlines', () => {
  it('takes the hull of points counter-clockwise', () => {
    const hull = convexHull([
      [0, 0],
      [2, 0],
      [1, 1],
      [2, 2],
      [0, 2],
      [1, 0],
    ]);
    expect(hull).toEqual([
      [0, 0],
      [2, 0],
      [2, 2],
      [0, 2],
    ]);
  });

  it('insets an outline by the same distance on every side', () => {
    const inner = insetOutline(SLAB.outline, 0.5);
    expect(inner).toEqual([
      [-2.5, -4.5],
      [2.5, -4.5],
      [2.5, 4.5],
      [-2.5, 4.5],
    ]);
    expect(outlineWidth(SLAB.outline)).toBeCloseTo(6);
  });

  it('keeps the outline and height of the kit part it paves', () => {
    for (const part of [...squareParts(), ...lotPavingParts(roadsideLots().slice(0, 20))]) {
      const piece = pavingPieceOfPart(part, part.shape === 'cylinder' ? 'stone' : 'gravel');
      const merged = mergeParts([part]);
      let top = -Infinity;
      for (let at = 1; at < merged.positions.length; at += 3) {
        top = Math.max(top, merged.positions[at] ?? 0);
      }
      expect(piece.top).toBeCloseTo(top, 6);
      const drawn = buildPavingMesh([piece], () => true);
      const kit = groundSurface(merged.positions);
      // The same footprint as the slab's top face.
      const outlineArea = Math.abs(
        piece.outline.reduce((sum, point, i) => {
          const next = piece.outline[(i + 1) % piece.outline.length] ?? point;
          return sum + (point[0] * next[1] - next[0] * point[1]) / 2;
        }, 0),
      );
      expect(topArea(drawn.positions)).toBeCloseTo(outlineArea, 3);
      // Points of the drawn top lie on the slab's top face, at its height: just inside every
      // edge and in the middle.
      const surface = groundSurface(drawn.positions);
      const probes: (readonly [number, number])[] = [[piece.x + 0.013, piece.z + 0.007]];
      piece.outline.forEach((a, i) => {
        const b = piece.outline[(i + 1) % piece.outline.length] ?? a;
        const px = a[0] + (b[0] - a[0]) * 0.37;
        const pz = a[1] + (b[1] - a[1]) * 0.37;
        const toward = Math.hypot(piece.x - px, piece.z - pz) || 1;
        probes.push([px + ((piece.x - px) / toward) * 0.02, pz + ((piece.z - pz) / toward) * 0.02]);
      });
      for (const [x, z] of probes) {
        expect(surfaceHeight(surface, x, z)).toBeCloseTo(top, 6);
        expect(surfaceHeight(kit, x, z)).toBeCloseTo(top, 6);
      }
    }
  });
});

describe('paving mesh', () => {
  it('faces every triangle up with an up normal', () => {
    const mesh = buildPavingMesh([SLAB], () => true);
    expect(mesh.vertexCount % 3).toBe(0);
    for (let at = 0; at + 8 < mesh.positions.length; at += 9) {
      const ax = mesh.positions[at] ?? 0;
      const az = mesh.positions[at + 2] ?? 0;
      const ux = (mesh.positions[at + 3] ?? 0) - ax;
      const uz = (mesh.positions[at + 5] ?? 0) - az;
      const vx = (mesh.positions[at + 6] ?? 0) - ax;
      const vz = (mesh.positions[at + 8] ?? 0) - az;
      // The y of (u x v): positive when the face points up.
      expect(uz * vx - ux * vz).toBeGreaterThan(0);
    }
    for (let vertex = 0; vertex < mesh.vertexCount; vertex += 1) {
      expect([...mesh.normals.subarray(vertex * 3, vertex * 3 + 3)]).toEqual([0, 1, 0]);
    }
  });

  it('frays only the edges that meet open ground', () => {
    // Open ground only on the -z end: the band reads 0 there and 1 on the other edges.
    const mesh = buildPavingMesh([SLAB], (_x, z) => z < -5);
    let frayed = 0;
    for (let vertex = 0; vertex < mesh.vertexCount; vertex += 1) {
      const z = mesh.positions[vertex * 3 + 2] ?? 0;
      const share = mesh.colors[vertex * 4 + 1] ?? NaN;
      if (share === 0) {
        frayed += 1;
        expect(z).toBeCloseTo(-5, 6);
      }
      expect(share).toBeGreaterThanOrEqual(0);
      expect(share).toBeLessThanOrEqual(1);
    }
    expect(frayed).toBeGreaterThan(0);
    // Closed everywhere: no vertex frays.
    expect(edgeShares(buildPavingMesh([SLAB], () => false)).every((share) => share === 1)).toBe(
      true,
    );
  });

  it('carries the frame of the piece: across and along its heading', () => {
    const turned: PavingPiece = { ...SLAB, x: 10, z: 20, heading: Math.PI / 2 };
    const outline = SLAB.outline.map(([x, z]) => [10 + z, 20 - x] as const);
    const mesh = buildPavingMesh([{ ...turned, outline }], () => true);
    for (let vertex = 0; vertex < mesh.vertexCount; vertex += 1) {
      const x = mesh.positions[vertex * 3] ?? 0;
      const z = mesh.positions[vertex * 3 + 2] ?? 0;
      // Heading +X (`forwardOf`: sin, cos): along is the world x from the origin.
      expect(mesh.colors[vertex * 4 + 3]).toBeCloseTo(x - 10, 5);
      expect(mesh.colors[vertex * 4 + 2]).toBeCloseTo(-(z - 20), 5);
    }
  });

  it('draws one mesh per kind, in a handful of draw calls', () => {
    const square = buildPavingMeshes(squarePaving(), openGround);
    expect([...square.keys()]).toEqual(['stone', 'gravel']);
    const lots = buildPavingMeshes(lotPaving(roadsideLots()), openGround);
    expect([...lots.keys()].sort()).toEqual(
      [...new Set(Object.values(LOT_PAVING_KINDS))].filter((kind) => lots.has(kind)).sort(),
    );
    expect(lots.size).toBeGreaterThanOrEqual(3);
    // About as light as the kit's slabs were (12 triangles each): the bands split only where
    // the exposure changes.
    const pieces = lotPaving(roadsideLots()).length;
    const triangles = [...lots.values()].reduce((sum, mesh) => sum + mesh.vertexCount / 3, 0);
    expect(triangles / pieces).toBeLessThan(24);
  });

  it('gives Town square a kerb along the grass and keeps it under the roads', () => {
    const [square] = squarePaving();
    expect(square?.kind).toBe('stone');
    if (square === undefined) return;
    const mesh = buildPavingMesh([square], openGround);
    const shares = edgeShares(mesh);
    // Part of the rim meets the lawns (kerb), part the roads and paths (clean).
    expect(shares.some((share) => share === 0)).toBe(true);
    expect(PAVING_LOOKS.stone.kerb).toBeGreaterThan(0);
    for (let vertex = 0; vertex < mesh.vertexCount; vertex += 1) {
      if (shares[vertex] !== 0) continue;
      const x = mesh.positions[vertex * 3] ?? 0;
      const z = mesh.positions[vertex * 3 + 2] ?? 0;
      const radius = Math.hypot(x - square.x, z - square.z);
      expect(radius).toBeGreaterThan(19.5);
    }
  });
});
