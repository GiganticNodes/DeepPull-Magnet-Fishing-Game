import { STRUCTURE_ASSETS } from '@deeppull/game-data';
import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshStandardMaterial,
  Shape,
  ShapeGeometry,
  SkinnedMesh,
  Vector2,
  Vector3,
  type Matrix4,
  type Object3D,
} from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';

import {
  LevelSwitch,
  finestBounds,
  floatAttribute,
  modelLevels,
} from '../../assets/model-levels.ts';
import { buildGroundSkirt } from '../../systems/locations/ground-skirt.ts';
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
import { LevelInstances, poseMatrix, type InstancePose } from './level-instances.ts';

/**
 * Turns a loaded location (its layout and every GLB it names) into scene objects: the ground
 * with its levels of detail, one `LevelInstances` per static asset type, the animated animals,
 * the water surface from the outline, the stance of the angler, and the triangles of the fixed
 * colliders. No React and no physics here: `LocationScene` mounts the result.
 */

/** A copy of an animated asset (an animal): its own skinned clone with levels of detail. */
export interface AnimatedPlacement {
  readonly key: string;
  /** Its place among the copies of the same asset, so copies of one kind do not move in step. */
  readonly index: number;
  readonly gltf: GLTF;
  readonly matrix: Matrix4;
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
  /** The ground and the instanced placements. */
  readonly root: Group;
  readonly ground: LevelSwitch;
  readonly batches: readonly LevelInstances[];
  readonly animated: readonly AnimatedPlacement[];
  readonly water: Mesh;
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

function hasSkin(root: Object3D): boolean {
  let skinned = false;
  root.traverse((object) => {
    if (object instanceof SkinnedMesh) skinned = true;
  });
  return skinned;
}

/** The world matrix of a placement. */
export function placementMatrix(frame: LocationFrame, placement: LocationPlacement): Matrix4 {
  const at = frameToWorld(frame, placement.across, placement.toward);
  return poseMatrix(
    at.x,
    placement.up,
    at.z,
    placementWorldYaw(frame, placement.rotationY),
    placement.scale,
  );
}

/** The flat water surface of the outline, in world coordinates. */
export function buildWater(data: LocationData, frame: LocationFrame): Mesh {
  // The shape lies in the (-across, -toward) plane; turned flat, it lies at (-across, toward),
  // which is where a frame point sits in a mesh turned by the frame heading.
  const shape = new Shape(
    data.water.outline.map(([across, toward]) => new Vector2(-across, -toward)),
  );
  const geometry = new ShapeGeometry(shape).rotateX(-Math.PI / 2);
  const material = new MeshStandardMaterial({
    color: WATER_COLORS[data.location] ?? '#3f7f86',
    roughness: 0.12,
    metalness: 0,
    transparent: true,
    opacity: 0.86,
  });
  const mesh = new Mesh(geometry, material);
  mesh.name = `${data.location}-water`;
  mesh.position.set(frame.origin.x, data.water.level, frame.origin.z);
  mesh.rotation.y = frame.heading;
  mesh.receiveShadow = true;
  mesh.updateMatrix();
  mesh.matrixAutoUpdate = false;
  return mesh;
}

/** The coarsest level a collider is built from, for a model of the given levels. */
function colliderLevel<T>(levels: readonly T[], finer: boolean): T | undefined {
  // The ground keeps its second level (a few thousand triangles); structures their coarsest.
  return finer ? (levels[1] ?? levels[0]) : levels.at(-1);
}

/** The triangles of geometries placed by a matrix, as one collider mesh. */
export function colliderMeshOf(
  geometries: readonly BufferGeometry[],
  matrix: Matrix4,
): ColliderMesh {
  const vertices: number[] = [];
  const indices: number[] = [];
  const point = new Vector3();
  for (const geometry of geometries) {
    const position = geometry.getAttribute('position');
    const base = vertices.length / 3;
    for (let index = 0; index < position.count; index += 1) {
      point.fromBufferAttribute(position, index).applyMatrix4(matrix);
      vertices.push(point.x, point.y, point.z);
    }
    const index = geometry.getIndex();
    if (index === null) {
      for (let corner = 0; corner < position.count; corner += 1) indices.push(base + corner);
    } else {
      for (let corner = 0; corner < index.count; corner += 1)
        indices.push(base + index.getX(corner));
    }
  }
  return { vertices: Float32Array.from(vertices), indices: Uint32Array.from(indices) };
}

/**
 * The skirt of one mesh of a ground level (`systems/locations/ground-skirt.ts`) as a geometry
 * with the mesh's own attributes, or undefined for a mesh without an edge on the area circle.
 */
export function groundSkirtGeometry(geometry: BufferGeometry): BufferGeometry | undefined {
  const position = geometry.getAttribute('position') as BufferAttribute | undefined;
  if (position === undefined) return undefined;
  const attributes = Object.entries(geometry.attributes)
    .filter(([name]) => name !== 'position')
    .map(([name, attribute]) => ({
      name,
      itemSize: attribute.itemSize,
      array: floatAttribute(attribute).array,
    }));
  const index = geometry.getIndex();
  const skirt = buildGroundSkirt({
    position: floatAttribute(position).array,
    index: index === null ? null : index.array,
    attributes,
  });
  if (skirt === undefined) return undefined;
  const result = new BufferGeometry();
  result.setAttribute('position', new BufferAttribute(skirt.position, 3));
  for (const attribute of skirt.attributes) {
    result.setAttribute(attribute.name, new BufferAttribute(attribute.array, attribute.itemSize));
  }
  result.setIndex(new BufferAttribute(skirt.index, 1));
  result.computeBoundingSphere();
  return result;
}

/** The ground rectangle a model covers in its own frame (a loaded scene is not placed). */
function footprintOf(root: Object3D): ModelFootprint {
  root.updateMatrixWorld(true);
  const box = new Box3().setFromObject(root);
  return { minX: box.min.x, maxX: box.max.x, minZ: box.min.z, maxZ: box.max.z };
}

/**
 * Builds a location from its layout and its models. A placement whose model failed to load is
 * left out; the caller checks the ground before it builds.
 */
export function buildLocation(
  data: LocationData,
  ground: GLTF,
  models: ReadonlyMap<string, GLTF | undefined>,
): BuiltLocation {
  const frame = frameOf(data);
  const root = new Group();
  root.name = `location-${data.location}`;
  const disposables: { dispose: () => void }[] = [];

  // The ground sits at the frame origin, turned by the heading; its levels switch by distance.
  const groundScene = ground.scene.clone(true);
  groundScene.position.set(frame.origin.x, 0, frame.origin.z);
  groundScene.rotation.y = frame.heading;
  groundScene.traverse((object) => {
    if (object instanceof Mesh) {
      object.receiveShadow = true;
      object.castShadow = false;
    }
  });
  root.add(groundScene);
  const groundLevels = modelLevels(ground.scene);
  // Each level's rim is a polygon inside the circle the region terrain leaves out: a skirt per
  // level fills the sliver, and switches with its level.
  for (const level of groundLevels) {
    for (const [part, { geometry, material }] of level.parts.entries()) {
      const skirt = groundSkirtGeometry(geometry);
      if (skirt === undefined) continue;
      const mesh = new Mesh(skirt, material);
      mesh.name = `${data.location}_skirt${part}_LOD${level.level}`;
      mesh.receiveShadow = true;
      groundScene.add(mesh);
      disposables.push(skirt);
    }
  }
  const groundSwitch = new LevelSwitch(groundScene);
  const colliders: ColliderMesh[] = [];
  const groundCollider = colliderLevel(groundLevels, true);
  if (groundCollider !== undefined) {
    colliders.push(
      colliderMeshOf(
        groundCollider.parts.map((part) => part.geometry),
        poseMatrix(frame.origin.x, 0, frame.origin.z, frame.heading, 1),
      ),
    );
  }
  for (const level of groundLevels) for (const part of level.parts) disposables.push(part.geometry);

  // The placements, grouped by model: one batch per static asset type.
  const byModel = new Map<string, LocationPlacement[]>();
  for (const placement of data.placements) {
    const list = byModel.get(placement.model) ?? [];
    list.push(placement);
    byModel.set(placement.model, list);
  }
  const batches: LevelInstances[] = [];
  const animated: AnimatedPlacement[] = [];
  const structures: { placement: LocationPlacement; footprint: ModelFootprint }[] = [];
  for (const [url, placements] of byModel) {
    const gltf = models.get(url);
    if (gltf === undefined) continue;
    const first = placements[0];
    if (first === undefined) continue;
    if (hasSkin(gltf.scene)) {
      for (const [index, placement] of placements.entries()) {
        animated.push({
          key: `${url}#${index}`,
          index,
          gltf,
          matrix: placementMatrix(frame, placement),
        });
      }
      continue;
    }
    const levels = modelLevels(gltf.scene);
    for (const level of levels) for (const part of level.parts) disposables.push(part.geometry);
    const poses: InstancePose[] = placements.map((placement) => {
      const matrix = placementMatrix(frame, placement);
      const at = frameToWorld(frame, placement.across, placement.toward);
      return { matrix, x: at.x, y: placement.up, z: at.z, scale: placement.scale };
    });
    const batch = new LevelInstances(first.slug, levels, poses, finestBounds(gltf.scene).radius);
    batches.push(batch);
    root.add(batch.group);
    if (STRUCTURE_ASSETS.has(first.asset)) {
      const footprint = footprintOf(gltf.scene);
      const level = colliderLevel(levels, false);
      for (const placement of placements) {
        structures.push({ placement, footprint });
        if (level !== undefined) {
          colliders.push(
            colliderMeshOf(
              level.parts.map((part) => part.geometry),
              placementMatrix(frame, placement),
            ),
          );
        }
      }
    }
  }

  const water = buildWater(data, frame);
  root.add(water);

  const stance = fishingStanceOf(data);
  const approachPoint = fishingApproach(data, structures);
  const approach =
    approachPoint === undefined
      ? undefined
      : frameToWorld(frame, approachPoint[0], approachPoint[1]);

  return {
    data,
    frame,
    root,
    ground: groundSwitch,
    batches,
    animated,
    water,
    stance,
    approach,
    colliders,
    dispose() {
      for (const batch of batches) batch.dispose();
      for (const item of disposables) item.dispose();
      water.geometry.dispose();
      (water.material as MeshStandardMaterial).dispose();
    },
  };
}

/** The material of channel ground beyond a location: vertex colored, both sides lit. */
export function createChannelMaterial(): MeshStandardMaterial {
  return new MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0,
    side: DoubleSide,
  });
}
