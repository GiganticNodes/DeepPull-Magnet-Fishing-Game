import { readFileSync } from 'node:fs';
import path from 'node:path';

import {
  Bone,
  BoxGeometry,
  CircleGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  Skeleton,
  SkinnedMesh,
  type Object3D,
} from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { describe, expect, it } from 'vitest';

import { STRUCTURE_ASSETS } from '@deeppull/game-data';

import { locationAvailable, locationPath, type LocationSlug } from '../../assets/manifest.ts';
import {
  frameOf,
  frameToWorld,
  parseLocation,
  placementWorldYaw,
  type LocationData,
} from '../../systems/locations/location-data.ts';
import { forwardOf } from '../../systems/world-layout.ts';
import {
  buildLocation,
  groundSkirtGeometry,
  idleStart,
  placementMatrix,
} from './location-build.ts';

const PUBLIC = path.resolve(import.meta.dirname, '..', '..', '..', 'public');

function layout(slug: LocationSlug): LocationData {
  const raw = JSON.parse(readFileSync(path.join(PUBLIC, locationPath(slug)), 'utf8')) as unknown;
  return parseLocation(raw, slug);
}

/** A stand in for a loaded GLB: a root with `<name>_LOD<n>` meshes, or a skinned one. */
function fakeGltf(name: string, levels: number, skinned = false): GLTF {
  const scene: Object3D = new Group();
  scene.name = name;
  const material = new MeshStandardMaterial();
  for (let level = 0; level < levels; level += 1) {
    const geometry = new BoxGeometry(2, 2, 2);
    let mesh: Mesh;
    if (skinned) {
      const bone = new Bone();
      const skinnedMesh = new SkinnedMesh(geometry, material);
      skinnedMesh.add(bone);
      skinnedMesh.bind(new Skeleton([bone]));
      mesh = skinnedMesh;
    } else {
      mesh = new Mesh(geometry, material);
    }
    mesh.name = `${name}_LOD${level}`;
    scene.add(mesh);
  }
  return { scene, scenes: [scene], animations: [], cameras: [], asset: {} } as unknown as GLTF;
}

describe.skipIf(!locationAvailable('village-pond'))('buildLocation', () => {
  it('instances every static asset type once and gives the animals their own copies', () => {
    const data = layout('village-pond');
    const urls = [...new Set(data.placements.map((placement) => placement.model))];
    const models = new Map(
      urls.map((url) => [url, fakeGltf(path.basename(url, '.glb'), 2, url.includes('/animals/'))]),
    );
    const built = buildLocation(data, fakeGltf('village-pond', 3), models);
    const animals = data.placements.filter((placement) => placement.model.includes('/animals/'));
    expect(built.animated).toHaveLength(animals.length);
    expect(built.batches).toHaveLength(urls.filter((url) => !url.includes('/animals/')).length);
    // The ground and each structure (the jetty) get a fixed collider.
    const structures = data.placements.filter((placement) => STRUCTURE_ASSETS.has(placement.asset));
    expect(built.colliders).toHaveLength(1 + structures.length);
    for (const collider of built.colliders) {
      expect(collider.indices.length % 3).toBe(0);
      expect(Math.max(...collider.indices)).toBeLessThan(collider.vertices.length / 3);
    }
    // The water lies at the layout's level, the ground has its three levels.
    expect(built.water.position.y).toBe(data.water.level);
    expect(built.ground.count).toBe(3);
    // The angler walks onto the low jetty deck: the approach is the stance.
    expect(built.stance).toBeDefined();
    expect(built.approach?.x).toBeCloseTo(built.stance?.x ?? Number.NaN, 6);
    built.dispose();
  });

  it('puts a placement where the frame says, turned by the lane convention', () => {
    const data = layout('village-pond');
    const frame = frameOf(data);
    for (const placement of data.placements) {
      const matrix = placementMatrix(frame, placement);
      const at = frameToWorld(frame, placement.across, placement.toward);
      const m = matrix.elements;
      expect(m[12]).toBeCloseTo(at.x, 9);
      expect(m[13]).toBeCloseTo(placement.up, 9);
      expect(m[14]).toBeCloseTo(at.z, 9);
      // The model's front (+Z in its file) faces the heading the convention gives, upright and
      // at the placement's uniform scale.
      const s = placement.scale;
      const front = forwardOf(placementWorldYaw(frame, placement.rotationY));
      expect(m[8] / s).toBeCloseTo(front.x, 6);
      expect(m[9] / s).toBeCloseTo(0, 9);
      expect(m[10] / s).toBeCloseTo(front.z, 6);
      expect(m[5]).toBeCloseTo(s, 9);
      expect(Math.hypot(m[0], m[1], m[2])).toBeCloseTo(s, 9);
    }
    // rotationY 0 turns a model's front to the landing, against the frame's heading; a quarter
    // turn more faces the frame's right (+across), as seen from the landing.
    const base = data.placements[0];
    if (base === undefined) throw new Error('Village Pond places something.');
    const forward = forwardOf(frame.heading);
    const facing = (rotationY: number) => {
      const m = placementMatrix(frame, { ...base, rotationY, scale: 1 }).elements;
      return { x: m[8], z: m[10] };
    };
    expect(facing(0).x).toBeCloseTo(-forward.x, 9);
    expect(facing(0).z).toBeCloseTo(-forward.z, 9);
    const right = frameToWorld({ origin: { x: 0, z: 0 }, heading: frame.heading }, 1, 0);
    const quarter = facing(Math.PI / 2);
    expect(quarter.x * right.x + quarter.z * right.z).toBeCloseTo(1, 9);
    expect(quarter.x * forward.x + quarter.z * forward.z).toBeCloseTo(0, 9);
  });

  it('gives each animal of a kind its own place among the copies', () => {
    const data = layout('village-pond');
    const urls = [...new Set(data.placements.map((placement) => placement.model))];
    const models = new Map(
      urls.map((url) => [url, fakeGltf(path.basename(url, '.glb'), 2, url.includes('/animals/'))]),
    );
    const built = buildLocation(data, fakeGltf('village-pond', 3), models);
    const byModel = new Map<string, number[]>();
    for (const animal of built.animated) {
      const model = animal.key.split('#')[0] ?? '';
      byModel.set(model, [...(byModel.get(model) ?? []), animal.index]);
    }
    for (const indices of byModel.values()) {
      expect(indices).toEqual(indices.map((_, position) => position));
    }
    built.dispose();
    // The two ducks of the pond (and any number of copies) start their idle apart.
    const starts = [0, 1, 2, 3].map((index) => idleStart(index, 2.4));
    expect(new Set(starts.map((start) => start.toFixed(3))).size).toBe(4);
    for (const start of starts) {
      expect(start).toBeGreaterThanOrEqual(0);
      expect(start).toBeLessThan(2.4);
    }
  });
});

describe('the ground skirt of a location', () => {
  it('turns a ground mesh with its rim on the area circle into a skirt with its attributes', () => {
    const disc = new CircleGeometry(75, 24).rotateX(-Math.PI / 2);
    const skirt = groundSkirtGeometry(disc);
    if (skirt === undefined) throw new Error('A 75 m disc has a rim.');
    expect(skirt.getAttribute('normal').count).toBe(skirt.getAttribute('position').count);
    expect(skirt.getAttribute('uv').count).toBe(skirt.getAttribute('position').count);
    expect(skirt.getIndex()?.count ?? 0).toBeGreaterThan(0);
    // A ground that stops short of the circle has nothing to fill.
    expect(groundSkirtGeometry(new CircleGeometry(60, 24).rotateX(-Math.PI / 2))).toBeUndefined();
  });
});
