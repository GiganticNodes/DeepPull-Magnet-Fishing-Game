import { Mat4, SEMANTIC_POSITION, Vec3, type Mesh } from 'playcanvas';

import type { LoadedModel } from '../../assets/loaders.ts';
import { floatStream, levelOf } from '../../assets/model-levels.ts';
import { quatFromEuler } from '../../engine/math/euler.ts';
import type { PhysicsApi } from '../../engine/physics/physics-context.ts';
import type { RapierCollider, RapierColliderDesc } from '../../engine/physics/rapier.ts';
import type { WorldSolid } from '../../systems/collision/solid-placement.ts';
import { tagCollider, untagCollider } from '../../systems/audio/impact-material.ts';
import { solidOf, type SolidRule } from '../../systems/collision/solid-rules.ts';
import type { SolidGeometry, SolidShape } from '../../systems/collision/solid-shapes.ts';
import {
  measureTerraces,
  type TerraceRule,
  type Terraces,
} from '../../systems/collision/terraces.ts';

/**
 * The scene side of the solid props (`systems/collision/*`): the triangles of a mesh or a
 * loaded model as the input of the measuring rules, the measured shape cached per model, and
 * fixed Rapier colliders made from world solids and freed again. Colliders without a body are
 * fixed in world space, as the terrain's are.
 */

/** Friction of the solid props against the vehicle's hull and the walk. */
const SOLID_FRICTION = 0.5;
/** A little bounce, so a vehicle that hits a wall rebounds instead of sticking to it. */
const SOLID_RESTITUTION = 0.15;

/** The positions (as floats, in the mesh's frame) and indices of a mesh. */
export function meshGeometry(mesh: Mesh): SolidGeometry | undefined {
  const stream = floatStream(mesh, SEMANTIC_POSITION);
  if (stream === undefined) return undefined;
  const { data, components } = stream;
  const count = data.length / components;
  const positions = new Float32Array(count * 3);
  for (let vertex = 0; vertex < count; vertex += 1) {
    positions[vertex * 3] = data[vertex * components] ?? 0;
    positions[vertex * 3 + 1] = data[vertex * components + 1] ?? 0;
    positions[vertex * 3 + 2] = data[vertex * components + 2] ?? 0;
  }
  const indices: number[] = [];
  return {
    positions,
    indices: mesh.getIndices(indices) === 0 ? undefined : Uint32Array.from(indices),
  };
}

const POINT = new Vec3();

/**
 * The triangles of a loaded model's finest level, in the frame of the model's root: an
 * instance is made, read, and destroyed again. Skinned meshes (characters, animals) are left
 * out; they get capsules.
 */
export function modelGeometry(model: LoadedModel): SolidGeometry | undefined {
  const root = model.instantiateRenderEntity();
  try {
    const renders = root.findComponents('render');
    let finest = Infinity;
    for (const render of renders) finest = Math.min(finest, levelOf(render.entity) ?? 0);
    const inverse = new Mat4().copy(root.getWorldTransform()).invert();
    const relative = new Mat4();
    const positions: number[] = [];
    const indices: number[] = [];
    for (const render of renders) {
      if ((levelOf(render.entity) ?? 0) !== finest) continue;
      relative.mul2(inverse, render.entity.getWorldTransform());
      for (const instance of render.meshInstances) {
        const mesh = instance.mesh;
        if (instance.skinInstance !== null || mesh === null) continue;
        const own = meshGeometry(mesh);
        if (own === undefined) continue;
        const base = positions.length / 3;
        for (let at = 0; at + 2 < own.positions.length; at += 3) {
          POINT.set(own.positions[at] ?? 0, own.positions[at + 1] ?? 0, own.positions[at + 2] ?? 0);
          relative.transformPoint(POINT, POINT);
          positions.push(POINT.x, POINT.y, POINT.z);
        }
        const count = own.positions.length / 3;
        if (own.indices === undefined) {
          for (let vertex = 0; vertex < count; vertex += 1) indices.push(base + vertex);
        } else {
          for (const index of Array.from(own.indices)) indices.push(base + index);
        }
      }
    }
    if (positions.length === 0) return undefined;
    return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) };
  } finally {
    root.destroy();
  }
}

/** Shapes measured once per source (a model, a mesh, a placeholder geometry) and rule. */
const measured = new WeakMap<object, Map<SolidRule, SolidShape | null>>();

/**
 * The shape a rule measures from a source, measured the first time and kept as long as the
 * source: models load once per visit, so this runs once per kind of prop.
 */
export function measuredShape(
  source: object,
  rule: SolidRule,
  geometry: () => SolidGeometry | undefined,
): SolidShape | undefined {
  let byRule = measured.get(source);
  if (byRule === undefined) {
    byRule = new Map();
    measured.set(source, byRule);
  }
  let shape = byRule.get(rule);
  if (shape === undefined) {
    const triangles = geometry();
    shape = (triangles === undefined ? undefined : solidOf(rule, triangles)) ?? null;
    byRule.set(rule, shape);
  }
  return shape ?? undefined;
}

/** Terraces measured once per model and rule. */
const terraced = new WeakMap<object, Map<TerraceRule, Terraces>>();

/**
 * The terraces a rule measures from a model (`terraces.ts`), measured the first time and kept
 * as long as the model: a building's model loads once per visit.
 */
export function measuredTerraces(
  source: object,
  rule: TerraceRule,
  geometry: () => SolidGeometry | undefined,
): Terraces {
  let byRule = terraced.get(source);
  if (byRule === undefined) {
    byRule = new Map();
    terraced.set(source, byRule);
  }
  let terraces = byRule.get(rule);
  if (terraces === undefined) {
    const triangles = geometry();
    terraces =
      triangles === undefined
        ? { boxes: [], ramps: [], stairs: [] }
        : measureTerraces(triangles, rule);
    byRule.set(rule, terraces);
  }
  return terraces;
}

const TURN = { x: 0, y: 0, z: 0, w: 1 };

/** The Rapier description of a world solid; undefined for a hull Rapier cannot build. */
function describe(physics: PhysicsApi, solid: WorldSolid): RapierColliderDesc | undefined {
  const { ColliderDesc } = physics.rapier;
  switch (solid.kind) {
    case 'cylinder':
      return ColliderDesc.cylinder(solid.halfHeight, solid.radius).setTranslation(
        solid.x,
        solid.y,
        solid.z,
      );
    case 'capsule':
      return ColliderDesc.capsule(solid.halfHeight, solid.radius).setTranslation(
        solid.x,
        solid.y,
        solid.z,
      );
    case 'cuboid':
      return ColliderDesc.cuboid(solid.halfX, solid.halfY, solid.halfZ)
        .setTranslation(solid.x, solid.y, solid.z)
        .setRotation(quatFromEuler(TURN, 0, solid.yaw, 0, 'XYZ'));
    case 'hull':
      return ColliderDesc.convexHull(solid.points) ?? undefined;
  }
}

/** Makes a fixed collider for a world solid, in the given collision groups. */
export function createSolidCollider(
  physics: PhysicsApi,
  solid: WorldSolid,
  groups: number,
): RapierCollider | undefined {
  const description = describe(physics, solid);
  if (description === undefined) return undefined;
  description
    .setCollisionGroups(groups)
    .setFriction(SOLID_FRICTION)
    .setRestitution(SOLID_RESTITUTION);
  return physics.world.createCollider(description);
}

/** Frees a collider made here, unless the world or the collider is already gone. */
export function removeColliderSafely(physics: PhysicsApi, collider: RapierCollider): void {
  if (!physics.alive()) return;
  try {
    // Rapier returns null for a handle it no longer knows, whatever its types say.
    const known = physics.world.getCollider(collider.handle) as RapierCollider | null;
    if (known !== null) physics.world.removeCollider(collider, false);
  } catch {
    // The physics world is already gone, and its colliders with it.
  }
}

/** A set of fixed colliders by key: the streamed props of one source. */
export class SolidSet {
  private readonly held = new Map<string, RapierCollider | null>();
  private readonly physics: PhysicsApi;

  constructor(physics: PhysicsApi) {
    this.physics = physics;
  }

  get size(): number {
    return this.held.size;
  }

  has(key: string): boolean {
    return this.held.has(key);
  }

  /** Makes the collider of a key once; a solid Rapier cannot build is remembered as none. */
  add(key: string, solid: WorldSolid, groups: number): void {
    if (this.held.has(key)) return;
    const collider = createSolidCollider(this.physics, solid, groups);
    // The key names the model: the crash sound reads its material (`impact-material.ts`).
    if (collider !== undefined) tagCollider(collider.handle, key);
    this.held.set(key, collider ?? null);
  }

  delete(key: string): void {
    const collider = this.held.get(key);
    if (collider !== undefined && collider !== null) {
      untagCollider(collider.handle);
      removeColliderSafely(this.physics, collider);
    }
    this.held.delete(key);
  }

  /** Frees every collider whose key `keep` rejects. */
  retain(keep: (key: string) => boolean): void {
    for (const key of [...this.held.keys()]) if (!keep(key)) this.delete(key);
  }

  clear(): void {
    for (const key of [...this.held.keys()]) this.delete(key);
  }
}
