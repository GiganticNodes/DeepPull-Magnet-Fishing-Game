import { readFileSync } from 'node:fs';
import path from 'node:path';

import {
  AppBase,
  AppOptions,
  BoxGeometry,
  Entity,
  Mat4,
  Mesh,
  MeshInstance,
  NullGraphicsDevice,
  RenderComponentSystem,
  SEMANTIC_NORMAL,
  SEMANTIC_POSITION,
  SEMANTIC_TEXCOORD0,
  Skin,
  StandardMaterial,
  Vec3,
} from 'playcanvas';
import { describe, expect, it } from 'vitest';

import { STRUCTURE_ASSETS } from '@deeppull/game-data';

import type { LoadedModel } from '../../assets/loaders.ts';
import { locationAvailable, locationPath, type LocationSlug } from '../../assets/manifest.ts';
import { isHerdAnimal } from '../../entities/animals/habitats.ts';
import { floatStream } from '../../assets/model-levels.ts';
import {
  frameOf,
  frameToWorld,
  parseLocation,
  placementWorldYaw,
  type LocationData,
} from '../../systems/locations/location-data.ts';
import { SCATTER_STRIDE } from '../../systems/terrain/scatter.ts';
import { placedTrees } from '../../systems/terrain/tree-sources.ts';
import { forwardOf } from '../../systems/world-layout.ts';
import {
  buildLocation,
  groundSkirtMesh,
  idleStart,
  placedTreeKind,
  placementMatrix,
  waterMesh,
} from './location-build.ts';
import { signedArea } from './polygon-fill.ts';

const device = new NullGraphicsDevice({ width: 1, height: 1 });

// Entities need an application with the render component system; nothing is drawn.
const app = new AppBase(document.createElement('canvas'));
const options = new AppOptions();
options.graphicsDevice = device;
options.componentSystems = [RenderComponentSystem];
app.init(options);

const PUBLIC = path.resolve(import.meta.dirname, '..', '..', '..', 'public');

function layout(slug: LocationSlug): LocationData {
  const raw = JSON.parse(readFileSync(path.join(PUBLIC, locationPath(slug)), 'utf8')) as unknown;
  return parseLocation(raw, slug);
}

/**
 * A stand in for a loaded GLB: a container whose instances are a root with `<name>_LOD<n>`
 * meshes, skinned or not.
 */
function fakeModel(name: string, levels: number, skinned = false): LoadedModel {
  const material = new StandardMaterial();
  const instantiateRenderEntity = (): Entity => {
    const root = new Entity(name, app);
    for (let level = 0; level < levels; level += 1) {
      const mesh = Mesh.fromGeometry(device, new BoxGeometry({ halfExtents: new Vec3(1, 1, 1) }));
      if (skinned) mesh.skin = new Skin(device, [new Mat4()], ['bone']);
      const node = new Entity(`${name}_LOD${level}`, app);
      node.addComponent('render', { meshInstances: [new MeshInstance(mesh, material)] });
      root.addChild(node);
    }
    return root;
  };
  return { instantiateRenderEntity, animations: [] } as unknown as LoadedModel;
}

describe.skipIf(!locationAvailable('village-pond'))('buildLocation', () => {
  it('instances every static asset type once and leaves the animals to the herds', () => {
    const data = layout('village-pond');
    const urls = [...new Set(data.placements.map((placement) => placement.model))];
    const models = new Map(
      urls.map((url) => [url, fakeModel(path.basename(url, '.glb'), 2, url.includes('/animals/'))]),
    );
    const built = buildLocation(app, data, fakeModel('village-pond', 3), models);
    // The layout's ducks idle no more in place: the herds of Village Pond live there.
    const animals = data.placements.filter((placement) => placement.model.includes('/animals/'));
    expect(animals.length).toBeGreaterThan(0);
    expect(animals.every((placement) => isHerdAnimal(placement))).toBe(true);
    expect(built.animated).toHaveLength(0);
    // The region's tree models join the region's trees (`tree-sources.ts`): no batch of their own.
    const ownTrees = data.placements.filter((placement) => placedTreeKind(placement.model));
    expect(ownTrees.length).toBeGreaterThan(0);
    expect(built.batches).toHaveLength(
      urls.filter((url) => !url.includes('/animals/') && placedTreeKind(url) === undefined).length,
    );
    const registered = placedTrees('broadleaf').find(
      (props) => props.length === ownTrees.length * SCATTER_STRIDE,
    );
    expect(registered).toBeDefined();
    // Each tree stands where its placement's matrix puts the model, turned and scaled alike.
    const first = ownTrees[0];
    if (first !== undefined && registered !== undefined) {
      const matrix = placementMatrix(built.frame, first).data;
      expect(registered[0]).toBeCloseTo(matrix[12] ?? Number.NaN, 4);
      expect(registered[1]).toBeCloseTo(matrix[13] ?? Number.NaN, 4);
      expect(registered[2]).toBeCloseTo(matrix[14] ?? Number.NaN, 4);
      const heading = registered[3] ?? 0;
      const scale = registered[4] ?? 0;
      expect(Math.cos(heading) * scale).toBeCloseTo(matrix[0] ?? Number.NaN, 4);
      expect(-Math.sin(heading) * scale).toBeCloseTo(matrix[2] ?? Number.NaN, 4);
    }
    // The ground and each structure (the jetty) get a fixed collider.
    const structures = data.placements.filter((placement) => STRUCTURE_ASSETS.has(placement.asset));
    expect(built.colliders).toHaveLength(1 + structures.length);
    for (const collider of built.colliders) {
      expect(collider.indices.length % 3).toBe(0);
      expect(Math.max(...collider.indices)).toBeLessThan(collider.vertices.length / 3);
    }
    // The water lies at the layout's level, the ground has its three levels.
    expect(built.water.getLocalPosition().y).toBeCloseTo(data.water.level, 5);
    expect(built.ground.count).toBe(3);
    // The angler walks onto the low jetty deck: the approach is the stance.
    expect(built.stance).toBeDefined();
    expect(built.approach?.x).toBeCloseTo(built.stance?.x ?? Number.NaN, 6);
    built.dispose();
    expect(placedTrees('broadleaf')).not.toContain(registered);
  });

  it('puts a placement where the frame says, turned by the lane convention', () => {
    const data = layout('village-pond');
    const frame = frameOf(data);
    for (const placement of data.placements) {
      const matrix = placementMatrix(frame, placement);
      const at = frameToWorld(frame, placement.across, placement.toward);
      // PlayCanvas matrices hold 32 bit floats: world positions are good to about 1e-5.
      const m = [...matrix.data];
      const [m0 = 0, m1 = 0, m2 = 0, , , m5 = 0, , , m8 = 0, m9 = 0, m10 = 0] = m;
      expect(m[12]).toBeCloseTo(at.x, 4);
      expect(m[13]).toBeCloseTo(placement.up, 5);
      expect(m[14]).toBeCloseTo(at.z, 4);
      // The model's front (+Z in its file) faces the heading the convention gives, upright and
      // at the placement's uniform scale.
      const s = placement.scale;
      const front = forwardOf(placementWorldYaw(frame, placement.rotationY));
      expect(m8 / s).toBeCloseTo(front.x, 6);
      expect(m9 / s).toBeCloseTo(0, 6);
      expect(m10 / s).toBeCloseTo(front.z, 6);
      expect(m5).toBeCloseTo(s, 6);
      expect(Math.hypot(m0, m1, m2)).toBeCloseTo(s, 6);
    }
    // rotationY 0 turns a model's front to the landing, against the frame's heading; a quarter
    // turn more faces the frame's right (+across), as seen from the landing.
    const base = data.placements[0];
    if (base === undefined) throw new Error('Village Pond places something.');
    const forward = forwardOf(frame.heading);
    const facing = (rotationY: number) => {
      const m = placementMatrix(frame, { ...base, rotationY, scale: 1 }).data;
      return { x: m[8] ?? Number.NaN, z: m[10] ?? Number.NaN };
    };
    expect(facing(0).x).toBeCloseTo(-forward.x, 6);
    expect(facing(0).z).toBeCloseTo(-forward.z, 6);
    const right = frameToWorld({ origin: { x: 0, z: 0 }, heading: frame.heading }, 1, 0);
    const quarter = facing(Math.PI / 2);
    expect(quarter.x * right.x + quarter.z * right.z).toBeCloseTo(1, 6);
    expect(quarter.x * forward.x + quarter.z * forward.z).toBeCloseTo(0, 6);
  });

  it('gives each animal of a kind its own place among the copies', () => {
    const data = layout('village-pond');
    const urls = [...new Set(data.placements.map((placement) => placement.model))];
    const models = new Map(
      urls.map((url) => [url, fakeModel(path.basename(url, '.glb'), 2, url.includes('/animals/'))]),
    );
    const built = buildLocation(app, data, fakeModel('village-pond', 3), models);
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

/** three's `CircleGeometry(radius, segments)` turned flat: a fan around the center, facing up. */
function disc(radius: number, segments: number): Mesh {
  const positions = [0, 0, 0];
  const normals = [0, 1, 0];
  const uvs = [0.5, 0.5];
  const indices: number[] = [];
  for (let segment = 0; segment <= segments; segment += 1) {
    const angle = (segment / segments) * Math.PI * 2;
    positions.push(radius * Math.cos(angle), 0, -radius * Math.sin(angle));
    normals.push(0, 1, 0);
    uvs.push((Math.cos(angle) + 1) / 2, (Math.sin(angle) + 1) / 2);
    if (segment > 0) indices.push(segment, segment + 1, 0);
  }
  const mesh = new Mesh(device);
  mesh.setPositions(positions);
  mesh.setNormals(normals);
  mesh.setUvs(0, uvs);
  mesh.setIndices(indices);
  mesh.update();
  return mesh;
}

describe('the ground skirt of a location', () => {
  it('turns a ground mesh with its rim on the area circle into a skirt with its streams', () => {
    const skirt = groundSkirtMesh(device, disc(75, 24));
    if (skirt === undefined) throw new Error('A 75 m disc has a rim.');
    const vertices = (floatStream(skirt, SEMANTIC_POSITION)?.data.length ?? 0) / 3;
    expect(vertices).toBeGreaterThan(0);
    expect((floatStream(skirt, SEMANTIC_NORMAL)?.data.length ?? 0) / 3).toBe(vertices);
    expect((floatStream(skirt, SEMANTIC_TEXCOORD0)?.data.length ?? 0) / 2).toBe(vertices);
    expect(skirt.getIndices([])).toBeGreaterThan(0);
    // A ground that stops short of the circle has nothing to fill.
    expect(groundSkirtMesh(device, disc(60, 24))).toBeUndefined();
  });
});

describe('the water of a location', () => {
  it('fills the outline with triangles facing up, where the frame puts the outline', () => {
    // An L shaped outline, counter-clockwise in (across, toward), so not convex.
    const outline: [number, number][] = [
      [0, 0],
      [10, 0],
      [10, 4],
      [4, 4],
      [4, 10],
      [0, 10],
    ];
    const mesh = waterMesh(device, outline);
    const positions: number[] = [];
    mesh.getPositions(positions);
    const indices: number[] = [];
    mesh.getIndices(indices);
    expect(indices).toHaveLength((outline.length - 2) * 3);
    let area = 0;
    for (let at = 0; at < indices.length; at += 3) {
      const corner = (offset: number) => {
        const index = (indices[at + offset] ?? 0) * 3;
        return [positions[index] ?? 0, positions[index + 1] ?? 0, positions[index + 2] ?? 0];
      };
      const [ax = 0, , az = 0] = corner(0);
      const [bx = 0, , bz = 0] = corner(1);
      const [cx = 0, , cz = 0] = corner(2);
      // The y of the normal: positive when the triangle faces up.
      const up = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
      expect(up).toBeGreaterThan(0);
      area += up / 2;
    }
    expect(area).toBeCloseTo(Math.abs(signedArea(outline)) / 2, 6);
    // A frame point (across, toward) lies at (-across, 0, toward).
    expect(positions.slice(3, 6)).toEqual([-10, 0, 0]);
  });
});
