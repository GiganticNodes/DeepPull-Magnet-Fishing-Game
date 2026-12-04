import { STRUCTURE_ASSETS } from '@deeppull/game-data';
import {
  BLEND_NORMAL,
  BoundingBox,
  CULLFACE_NONE,
  Color,
  Entity,
  Mat4,
  Mesh,
  MeshInstance,
  PRIMITIVE_TRIANGLES,
  Quat,
  SEMANTIC_COLOR,
  SEMANTIC_NORMAL,
  SEMANTIC_POSITION,
  SEMANTIC_TANGENT,
  SEMANTIC_TEXCOORD0,
  SEMANTIC_TEXCOORD1,
  StandardMaterial,
  Vec3,
  type AppBase,
  type GraphicsDevice,
} from 'playcanvas';

import type { LoadedModel } from '../../assets/loaders.ts';
import {
  LevelSwitch,
  finestBounds,
  floatStream,
  modelLevels,
  type ModelLevel,
} from '../../assets/model-levels.ts';
import { quatFromEuler } from '../../engine/math/euler.ts';
import { isHerdAnimal } from '../../entities/animals/habitats.ts';
import { splitBlendPasses } from '../../engine/scene/blend-passes.ts';
import { meshFromArrays } from '../../engine/scene/mesh-data.ts';
import { foliageField, plantsOf, type FoliagePlant } from '../../systems/foliage/foliage-field.ts';
import { LOCATION_FOLIAGE, type FoliageKind } from '../../systems/foliage/foliage-kinds.ts';
import { buildGroundSkirt, type SkirtAttribute } from '../../systems/locations/ground-skirt.ts';
import {
  fishingApproach,
  fishingStanceOf,
  frameOf,
  frameToWorld,
  placementWorldYaw,
  type FishingStance,
  type LocationData,
  type LocationFrame,
  type LocationPlacement,
  type ModelFootprint,
} from '../../systems/locations/location-data.ts';
import type { Place } from '../../systems/world-layout.ts';
import { foliageMaterial, plantShapeOf } from '../world/foliage-bend.ts';
import { LevelInstances, destroyLevels, poseMatrix, type InstancePose } from './level-instances.ts';
import { openContour, triangulatePolygon, type PolygonPoint } from './polygon-fill.ts';

/**
 * Turns a loaded location (its layout and every GLB it names) into entities: the ground with its
 * levels of detail, one `LevelInstances` per static asset type, the animated animals, the water
 * surface from the outline, the stance of the angler, and the triangles of the fixed colliders.
 * No React and no physics here: `LocationScene` mounts the result.
 */

/** A copy of an animated asset (an animal): its own skinned placement with levels of detail. */
export interface AnimatedPlacement {
  readonly key: string;
  /** Its place among the copies of the same asset, so copies of one kind do not move in step. */
  readonly index: number;
  readonly model: LoadedModel;
  /** Where it stands in the world, its turn about +Y, and its uniform scale. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly scale: number;
}

/** The golden ratio spreads any number of copies evenly over a clip. */
const IDLE_SPREAD = 0.618_034;

/**
 * Where in its idle clip an animal starts, by its index among the copies of its asset, so two
 * ducks of one pond never move in step.
 */
export function idleStart(index: number, duration: number): number {
  return ((index * IDLE_SPREAD) % 1) * duration;
}

/** Triangles of one fixed collider, in world coordinates. */
export interface ColliderMesh {
  readonly vertices: Float32Array;
  readonly indices: Uint32Array;
}

export interface BuiltLocation {
  readonly data: LocationData;
  readonly frame: LocationFrame;
  /** The ground, the instanced placements, and the water, under one entity at the origin. */
  readonly root: Entity;
  readonly ground: LevelSwitch;
  readonly batches: readonly LevelInstances[];
  readonly animated: readonly AnimatedPlacement[];
  readonly water: Entity;
  readonly stance: FishingStance | undefined;
  readonly approach: Place | undefined;
  readonly colliders: readonly ColliderMesh[];
  /** Frees what the build created; the loaded models stay cached. */
  readonly dispose: () => void;
}

/** One color of water per location; the full water shader comes with the fishing camera. */
const WATER_COLORS: Readonly<Record<string, string>> = {
  'village-pond': '#3f7f86',
  'forest-lake': '#2f6158',
  'city-river': '#4d6f78',
  'quarry-lake': '#2c7c81',
  'bridge-creek': '#4a7466',
};

/** True when any mesh under `root` is skinned. */
function hasSkin(root: Entity): boolean {
  return root
    .findComponents('render')
    .some((render) =>
      render.meshInstances.some(
        (instance) => instance.skinInstance !== null || (instance.mesh?.skin ?? null) !== null,
      ),
    );
}

/**
 * The levels of a soft plant drawn with bending copies of their materials. The meshes stay those
 * of `levels` (owned and freed with them); the copies live as long as the model's materials.
 */
function foliageLevels(
  device: GraphicsDevice,
  levels: readonly ModelLevel[],
  kind: FoliageKind,
): ModelLevel[] {
  return levels.map((level) => ({
    ...level,
    parts: level.parts.map((part) => ({
      ...part,
      material: foliageMaterial(device, part.material, kind, plantShapeOf(part.mesh.aabb)),
    })),
  }));
}

/** The copies of a soft plant, for the foliage field: their size from the finest level. */
function locationPlants(
  levels: readonly ModelLevel[],
  poses: readonly InstancePose[],
  kind: FoliageKind,
): FoliagePlant[] {
  const box = new BoundingBox();
  const parts = levels[0]?.parts ?? [];
  for (const [index, { mesh }] of parts.entries()) {
    if (index === 0) box.copy(mesh.aabb);
    else box.add(mesh.aabb);
  }
  const radius = Math.max(box.halfExtents.x, box.halfExtents.z);
  const height = box.halfExtents.y * 2;
  return poses.map((pose) => ({
    x: pose.x,
    y: pose.y,
    z: pose.z,
    radius: radius * pose.scale,
    height: height * pose.scale,
    kind,
  }));
}

/** The world matrix of a placement. */
export function placementMatrix(frame: LocationFrame, placement: LocationPlacement): Mat4 {
  const at = frameToWorld(frame, placement.across, placement.toward);
  return poseMatrix(
    at.x,
    placement.up,
    at.z,
    placementWorldYaw(frame, placement.rotationY),
    placement.scale,
  );
}

// Scratch rotation of `placeEntity`.
const TURN = new Quat();

/** Sets an entity's local transform to a position and a turn about +Y. */
function placeEntity(entity: Entity, x: number, y: number, z: number, yaw: number): void {
  entity.setLocalPosition(x, y, z);
  entity.setLocalRotation(quatFromEuler(TURN, 0, yaw, 0));
}

/**
 * The flat water surface of an outline as a mesh in the frame of the location (before its
 * heading turns it): a frame point `(across, toward)` lies at `(-across, 0, toward)`, as three's
 * shape geometry turned flat put it. Faces point up.
 */
export function waterMesh(device: GraphicsDevice, outline: readonly PolygonPoint[]): Mesh {
  // The shape lies in the (-across, -toward) plane; turned flat, it lies at (-across, toward).
  const shape = openContour(outline.map(([across, toward]): PolygonPoint => [-across, -toward]));
  const positions: number[] = [];
  const normals: number[] = [];
  for (const [u, v] of shape) {
    positions.push(u, 0, -v);
    normals.push(0, 1, 0);
  }
  return meshFromArrays(device, {
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    indices: Uint32Array.from(triangulatePolygon(shape)),
  });
}

/** The water material of a location: clear, smooth, a little see through. */
function waterMaterial(color: string): StandardMaterial {
  const material = new StandardMaterial();
  material.name = 'location-water';
  material.diffuse = new Color().fromString(color);
  material.useMetalness = true;
  material.metalness = 0;
  // three's roughness 0.12.
  material.gloss = 0.88;
  material.opacity = 0.86;
  material.blendType = BLEND_NORMAL;
  material.update();
  return material;
}

/** The flat water surface of the outline, in world coordinates. */
export function buildWater(
  app: AppBase,
  data: LocationData,
  frame: LocationFrame,
): { readonly entity: Entity; readonly material: StandardMaterial } {
  const material = waterMaterial(WATER_COLORS[data.location] ?? '#3f7f86');
  const entity = new Entity(`${data.location}-water`, app);
  entity.addComponent('render', {
    meshInstances: [new MeshInstance(waterMesh(app.graphicsDevice, data.water.outline), material)],
    castShadows: false,
    receiveShadows: true,
  });
  placeEntity(entity, frame.origin.x, data.water.level, frame.origin.z, frame.heading);
  return { entity, material };
}

/** The coarsest level a collider is built from, for a model of the given levels. */
function colliderLevel<T>(levels: readonly T[], finer: boolean): T | undefined {
  // The ground keeps its second level (a few thousand triangles); structures their coarsest.
  return finer ? (levels[1] ?? levels[0]) : levels.at(-1);
}

/** The triangles of meshes placed by a matrix, as one collider mesh. */
export function colliderMeshOf(meshes: readonly Mesh[], matrix: Mat4): ColliderMesh {
  const vertices: number[] = [];
  const indices: number[] = [];
  const point = new Vec3();
  for (const mesh of meshes) {
    const position = floatStream(mesh, SEMANTIC_POSITION);
    if (position === undefined) continue;
    const { data, components } = position;
    const count = data.length / components;
    const base = vertices.length / 3;
    for (let index = 0; index < count; index += 1) {
      const at = index * components;
      point.set(data[at] ?? 0, data[at + 1] ?? 0, data[at + 2] ?? 0);
      matrix.transformPoint(point, point);
      vertices.push(point.x, point.y, point.z);
    }
    const index: number[] = [];
    if (mesh.getIndices(index) === 0) {
      for (let corner = 0; corner < count; corner += 1) indices.push(base + corner);
    } else {
      for (const corner of index) indices.push(base + corner);
    }
  }
  return { vertices: Float32Array.from(vertices), indices: Uint32Array.from(indices) };
}

/** The vertex streams a skirt carries over from its ground mesh, besides the position. */
const SKIRT_STREAMS = [
  SEMANTIC_NORMAL,
  SEMANTIC_TANGENT,
  SEMANTIC_TEXCOORD0,
  SEMANTIC_TEXCOORD1,
  SEMANTIC_COLOR,
] as const;

/**
 * The skirt of one mesh of a ground level (`systems/locations/ground-skirt.ts`) as a mesh with
 * the ground mesh's own streams, or undefined for a mesh without an edge on the area circle.
 */
export function groundSkirtMesh(device: GraphicsDevice, source: Mesh): Mesh | undefined {
  const stream = floatStream(source, SEMANTIC_POSITION);
  if (stream === undefined) return undefined;
  // The skirt reads x, y, z per vertex.
  const count = stream.data.length / stream.components;
  const position = new Float32Array(count * 3);
  for (let vertex = 0; vertex < count; vertex += 1) {
    for (let axis = 0; axis < 3; axis += 1) {
      position[vertex * 3 + axis] = stream.data[vertex * stream.components + axis] ?? 0;
    }
  }
  const attributes: SkirtAttribute[] = [];
  for (const semantic of SKIRT_STREAMS) {
    const values = floatStream(source, semantic);
    if (values !== undefined) {
      attributes.push({ name: semantic, itemSize: values.components, array: values.data });
    }
  }
  const index: number[] = [];
  const skirt = buildGroundSkirt({
    position,
    index: source.getIndices(index) === 0 ? null : index,
    attributes,
  });
  if (skirt === undefined) return undefined;
  const mesh = new Mesh(device);
  mesh.setPositions(skirt.position);
  for (const attribute of skirt.attributes) {
    mesh.setVertexStream(attribute.name, attribute.array, attribute.itemSize);
  }
  mesh.setIndices(skirt.index);
  mesh.update(PRIMITIVE_TRIANGLES);
  return mesh;
}

/** The ground rectangle a model covers in its own frame (a fresh instance is not placed). */
function footprintOf(root: Entity): ModelFootprint {
  const inverse = new Mat4().copy(root.getWorldTransform()).invert();
  const relative = new Mat4();
  const placed = new BoundingBox();
  let box: BoundingBox | undefined;
  for (const render of root.findComponents('render')) {
    relative.mul2(inverse, render.entity.getWorldTransform());
    for (const instance of render.meshInstances) {
      if (instance.mesh === null) continue;
      placed.setFromTransformedAabb(instance.mesh.aabb, relative);
      if (box === undefined) box = placed.clone();
      else box.add(placed);
    }
  }
  if (box === undefined) return { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
  const min = box.getMin();
  const max = box.getMax();
  return { minX: min.x, maxX: max.x, minZ: min.z, maxZ: max.z };
}

/** What a static model gives the build: its levels, its size, and its ground rectangle. */
interface StaticModel {
  readonly levels: readonly ModelLevel[];
  readonly radius: number;
  readonly footprint: ModelFootprint;
}

/**
 * Builds a location from its layout and its models, on the device of `app`. A placement whose
 * model failed to load is left out; the caller checks the ground before it builds. The caller
 * adds `root` to the scene and calls `dispose` when it unmounts.
 */
export function buildLocation(
  app: AppBase,
  data: LocationData,
  ground: LoadedModel,
  models: ReadonlyMap<string, LoadedModel | undefined>,
): BuiltLocation {
  const device = app.graphicsDevice;
  const frame = frameOf(data);
  const root = new Entity(`location-${data.location}`, app);
  const ownedLevels: (readonly ModelLevel[])[] = [];

  // The ground sits at the frame origin, turned by the heading; its levels switch by distance.
  // It receives shadows and casts none.
  const groundRoot = ground.instantiateRenderEntity({ castShadows: false, receiveShadows: true });
  const groundLevels = modelLevels(device, groundRoot);
  ownedLevels.push(groundLevels);
  placeEntity(groundRoot, frame.origin.x, 0, frame.origin.z, frame.heading);
  root.addChild(groundRoot);
  // Each level's rim is a polygon inside the circle the region terrain leaves out: a skirt per
  // level fills the sliver, and switches with its level.
  for (const level of groundLevels) {
    for (const [part, { mesh, material }] of level.parts.entries()) {
      const skirt = groundSkirtMesh(device, mesh);
      if (skirt === undefined) continue;
      const entity = new Entity(`${data.location}_skirt${part}_LOD${level.level}`, app);
      entity.addComponent('render', {
        meshInstances: [new MeshInstance(skirt, material)],
        castShadows: false,
        receiveShadows: true,
      });
      groundRoot.addChild(entity);
    }
  }
  // After the levels are baked and the skirts added, so both draw blended parts in passes.
  splitBlendPasses(groundRoot);
  const groundSwitch = new LevelSwitch(groundRoot);
  const colliders: ColliderMesh[] = [];
  const groundCollider = colliderLevel(groundLevels, true);
  if (groundCollider !== undefined) {
    colliders.push(
      colliderMeshOf(
        groundCollider.parts.map((part) => part.mesh),
        poseMatrix(frame.origin.x, 0, frame.origin.z, frame.heading, 1),
      ),
    );
  }

  // The placements, grouped by model: one batch per static asset type.
  const byModel = new Map<string, LocationPlacement[]>();
  for (const placement of data.placements) {
    // The herds own the animals (`isHerdAnimal`): a placed one could only idle in place.
    if (isHerdAnimal(placement)) continue;
    const list = byModel.get(placement.model) ?? [];
    list.push(placement);
    byModel.set(placement.model, list);
  }
  const batches: LevelInstances[] = [];
  const plants: FoliagePlant[] = [];
  const animated: AnimatedPlacement[] = [];
  const structures: { placement: LocationPlacement; footprint: ModelFootprint }[] = [];
  for (const [url, placements] of byModel) {
    const model = models.get(url);
    if (model === undefined) continue;
    const first = placements[0];
    if (first === undefined) continue;
    // One fresh instance tells whether the model is skinned, and gives its levels and size.
    const probe = model.instantiateRenderEntity();
    let found: StaticModel | undefined;
    try {
      if (!hasSkin(probe)) {
        found = {
          levels: modelLevels(device, probe),
          radius: finestBounds(probe).radius,
          footprint: footprintOf(probe),
        };
      }
    } finally {
      probe.destroy();
    }
    if (found === undefined) {
      for (const [index, placement] of placements.entries()) {
        const at = frameToWorld(frame, placement.across, placement.toward);
        animated.push({
          key: `${url}#${index}`,
          index,
          model,
          x: at.x,
          y: placement.up,
          z: at.z,
          yaw: placementWorldYaw(frame, placement.rotationY),
          scale: placement.scale,
        });
      }
      continue;
    }
    const { levels, radius, footprint } = found;
    ownedLevels.push(levels);
    const poses: InstancePose[] = placements.map((placement) => {
      const matrix = placementMatrix(frame, placement);
      const at = frameToWorld(frame, placement.across, placement.toward);
      return { matrix, x: at.x, y: placement.up, z: at.z, scale: placement.scale };
    });
    // Bushes, reeds, and tufts bend away from what pushes through them (`foliage-bend.ts`).
    const plant = LOCATION_FOLIAGE.get(first.asset);
    const drawn = plant === undefined ? levels : foliageLevels(device, levels, plant);
    if (plant !== undefined) plants.push(...locationPlants(levels, poses, plant));
    const batch = new LevelInstances(app, first.slug, drawn, poses, radius);
    batches.push(batch);
    root.addChild(batch.group);
    if (STRUCTURE_ASSETS.has(first.asset)) {
      const level = colliderLevel(levels, false);
      for (const placement of placements) {
        structures.push({ placement, footprint });
        if (level !== undefined) {
          colliders.push(
            colliderMeshOf(
              level.parts.map((part) => part.mesh),
              placementMatrix(frame, placement),
            ),
          );
        }
      }
    }
  }

  const water = buildWater(app, data, frame);
  root.addChild(water.entity);

  const stance = fishingStanceOf(data);
  const approachPoint = fishingApproach(data, structures);
  const approach =
    approachPoint === undefined
      ? undefined
      : frameToWorld(frame, approachPoint[0], approachPoint[1]);

  // The walk, the vehicle, and the leaf bursts find the soft plants in the foliage field.
  const releasePlants = foliageField.set(`location:${data.location}`, plantsOf(plants));

  return {
    data,
    frame,
    root,
    ground: groundSwitch,
    batches,
    animated,
    water: water.entity,
    stance,
    approach,
    colliders,
    dispose() {
      releasePlants();
      for (const batch of batches) batch.dispose();
      // The ground, its skirts, and the water go with the root; the meshes of their instances
      // with them.
      root.destroy();
      for (const levels of ownedLevels) destroyLevels(levels);
      water.material.destroy();
    },
  };
}

/** The material of channel ground beyond a location: vertex colored, both sides lit. */
export function createChannelMaterial(): StandardMaterial {
  const material = new StandardMaterial();
  material.name = 'channel-ground';
  material.diffuseVertexColor = true;
  material.useMetalness = true;
  material.metalness = 0;
  // three's roughness 0.92.
  material.gloss = 0.08;
  // three's `DoubleSide`: both faces drawn, the back faces lit from their own side.
  material.cull = CULLFACE_NONE;
  material.twoSidedLighting = true;
  material.update();
  return material;
}
