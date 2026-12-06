import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { TOOL_CLASSES } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { glbGeometry, parseGlb } from '../../assets/glb-geometry.ts';
import type { SolidGeometry } from '../collision/solid-shapes.ts';
import { VEHICLE_SPECS } from '../driving/vehicle-specs.ts';
import { STICKER_SHEET } from './cosmetic-looks.ts';
import {
  STICKER_OFFSET,
  STICKER_SPOTS,
  chainScale,
  stickerQuad,
  stickerSize,
  stickerSpotOf,
  toNodeFrame,
  type StickerSpot,
} from './sticker-spots.ts';

const VEHICLES = path.resolve(
  import.meta.dirname,
  '..',
  '..',
  '..',
  'public',
  'assets',
  'models',
  'vehicles',
);

const DESIGN = { name: 'test', uv: [0.25, 0.5, 0.5, 0.75], aspect: 1.25 } as const;

/**
 * The file with its scene cut down to the branch that holds `nodeName`: the topmost ancestor
 * below the model's root node, so the node keeps its place in the model frame.
 */
function branchOf(file: Uint8Array, nodeName: string): Uint8Array {
  const { json } = parseGlb(file);
  const nodes = json.nodes ?? [];
  const parent = new Map<number, number>();
  nodes.forEach((node, index) => {
    for (const child of node.children ?? []) parent.set(child, index);
  });
  let index = nodes.findIndex((node) => node.name === nodeName);
  if (index < 0) throw new Error(`No node ${nodeName}.`);
  for (let up = parent.get(index); up !== undefined && parent.has(up); up = parent.get(up)) {
    index = up;
  }
  const scenes = json.scenes ?? [];
  const cut = { ...json, scenes: scenes.map((scene) => ({ ...scene, nodes: [index] })) };
  // Rewrite the JSON chunk; the binary chunk follows unchanged.
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const jsonLength = view.getUint32(12, true);
  const text = new TextEncoder().encode(JSON.stringify(cut));
  const padded = new Uint8Array(Math.ceil(text.length / 4) * 4).fill(0x20);
  padded.set(text);
  const rest = file.subarray(20 + jsonLength);
  const out = new Uint8Array(20 + padded.length + rest.length);
  const outView = new DataView(out.buffer);
  out.set(file.subarray(0, 12));
  outView.setUint32(8, out.length, true);
  outView.setUint32(12, padded.length, true);
  outView.setUint32(16, view.getUint32(16, true), true);
  out.set(padded, 20);
  out.set(rest, 20 + padded.length);
  return out;
}

/** The outermost surface x on `side` along a ray across the model at height y and length z. */
function surfaceX(geometry: SolidGeometry, y: number, z: number, side: 1 | -1): number | undefined {
  const p = geometry.positions;
  const indices = geometry.indices ?? Array.from({ length: p.length / 3 }, (_, index) => index);
  let best: number | undefined;
  for (let t = 0; t < indices.length; t += 3) {
    const a = (indices[t] ?? 0) * 3;
    const b = (indices[t + 1] ?? 0) * 3;
    const c = (indices[t + 2] ?? 0) * 3;
    const [ay, az, by, bz, cy, cz] = [
      p[a + 1] ?? 0,
      p[a + 2] ?? 0,
      p[b + 1] ?? 0,
      p[b + 2] ?? 0,
      p[c + 1] ?? 0,
      p[c + 2] ?? 0,
    ];
    const det = (by - ay) * (cz - az) - (cy - ay) * (bz - az);
    if (Math.abs(det) < 1e-12) continue;
    const u = ((y - ay) * (cz - az) - (cy - ay) * (z - az)) / det;
    const v = ((by - ay) * (z - az) - (y - ay) * (bz - az)) / det;
    if (u < 0 || v < 0 || u + v > 1) continue;
    const ax = p[a] ?? 0;
    const x = ax + u * ((p[b] ?? 0) - ax) + v * ((p[c] ?? 0) - ax);
    if (best === undefined || x * side > best * side) best = x;
  }
  return best;
}

/** The surface under the sticker area of a spot on one side, sampled on a 5 by 5 grid. */
function panelSamples(geometry: SolidGeometry, spot: StickerSpot, side: 1 | -1) {
  const xs: (number | undefined)[] = [];
  const [, y, z] = spot.center;
  for (let i = 0; i <= 4; i += 1) {
    for (let j = 0; j <= 4; j += 1) {
      const sy = y - spot.height / 2 + (spot.height * i) / 4;
      const sz = z - spot.width / 2 + (spot.width * j) / 4;
      xs.push(surfaceX(geometry, sy, sz, side));
    }
  }
  return xs;
}

describe('sticker spots', () => {
  it('has a spot for every player vehicle', () => {
    for (const vehicleClass of TOOL_CLASSES) {
      expect(stickerSpotOf(vehicleClass), VEHICLE_SPECS[vehicleClass].slot).toBeDefined();
    }
  });

  it('sizes a design to fit its spot at its own aspect', () => {
    const spot = STICKER_SPOTS.pickup;
    if (spot === undefined) throw new Error('No pickup spot.');
    const wide = stickerSize(spot, { ...DESIGN, aspect: 4 });
    expect(wide.width).toBeCloseTo(spot.width);
    expect(wide.height).toBeCloseTo(spot.width / 4);
    const tall = stickerSize(spot, { ...DESIGN, aspect: 0.5 });
    expect(tall.height).toBeCloseTo(spot.height);
    expect(tall.width).toBeCloseTo(spot.height / 2);
    // Every design of the sheet fits every spot.
    for (const design of STICKER_SHEET?.designs ?? []) {
      for (const each of Object.values(STICKER_SPOTS)) {
        const size = stickerSize(each, design);
        expect(size.width).toBeLessThanOrEqual(each.width + 1e-9);
        expect(size.height).toBeLessThanOrEqual(each.height + 1e-9);
      }
    }
  });

  it('stands each quad off its panel, facing out, upright, cut from its cell', () => {
    const spot = STICKER_SPOTS['starter-car'];
    if (spot === undefined) throw new Error('No starter car spot.');
    for (const side of [1, -1] as const) {
      const quad = stickerQuad(spot, DESIGN, side);
      const xs = [0, 1, 2, 3].map((corner) => quad.positions[corner * 3] ?? 0);
      for (const x of xs) expect(x).toBeCloseTo(side * (spot.center[0] + STICKER_OFFSET));
      // The winding faces out: (p1 - p0) x (p2 - p0) points along the normal.
      const at = (corner: number, axis: number) => quad.positions[corner * 3 + axis] ?? 0;
      const e1 = [at(1, 1) - at(0, 1), at(1, 2) - at(0, 2)];
      const e2 = [at(2, 1) - at(0, 1), at(2, 2) - at(0, 2)];
      const facing = (e1[0] ?? 0) * (e2[1] ?? 0) - (e1[1] ?? 0) * (e2[0] ?? 0);
      expect(Math.sign(facing)).toBe(side);
      expect(quad.normals.slice(0, 3)).toEqual([side, 0, 0]);
      // Bottom corners low, top corners high; the top samples the top of the cell.
      expect(at(0, 1)).toBeLessThan(at(3, 1));
      expect(quad.uvs).toEqual([0.25, 0.5, 0.5, 0.5, 0.5, 0.25, 0.25, 0.25]);
    }
  });

  it('turns a model point into the frame of a node down a chain', () => {
    const chain = [
      { translation: [0.9, 0, 0.8] as const, scale: 1 },
      { translation: [0.02, 1.2, -0.45] as const, scale: 0.5 },
    ];
    for (const value of toNodeFrame([0.92, 1.2, 0.35], chain)) expect(value).toBeCloseTo(0, 9);
    const [x, y, z] = toNodeFrame([1.02, 1.3, 0.35], chain);
    expect(x).toBeCloseTo(0.2);
    expect(y).toBeCloseTo(0.2);
    expect(z).toBeCloseTo(0);
    expect(chainScale(chain)).toBe(0.5);
  });

  // The shipped models are pipeline output; a checkout without them has nothing to measure.
  it.skipIf(!existsSync(VEHICLES))(
    'sits every spot on a flat panel of the node that carries it, on both sides',
    async () => {
      for (const [slot, spot] of Object.entries(STICKER_SPOTS)) {
        const file = new Uint8Array(readFileSync(path.join(VEHICLES, `${slot}.glb`)));
        for (const [side, nodeName] of [
          [1, spot.driverNode],
          [-1, spot.passengerNode],
        ] as const) {
          const what = `${slot} ${side > 0 ? 'driver' : 'passenger'} side`;
          // The whole model: the panel is the outermost surface there, within 1 mm of flat.
          const whole = panelSamples(await glbGeometry(file), spot, side);
          expect(
            whole.every((x) => x !== undefined),
            what,
          ).toBe(true);
          const values = whole.filter((x): x is number => x !== undefined);
          expect(Math.max(...values) - Math.min(...values), what).toBeLessThan(0.001);
          for (const x of values) {
            expect(Math.abs(x - side * spot.center[0]), what).toBeLessThan(0.001);
          }
          // The node the sticker hangs under draws that very surface (the door carries it).
          const own = panelSamples(await glbGeometry(branchOf(file, nodeName)), spot, side);
          own.forEach((x, index) => {
            expect(x, `${what}: sample ${String(index)}`).toBeCloseTo(values[index] ?? 0, 4);
          });
        }
      }
    },
    120_000,
  );
});
