import {
  BUFFER_DYNAMIC,
  BoundingBox,
  Entity,
  Mat4,
  MeshInstance,
  Quat,
  Vec3,
  VertexBuffer,
  VertexFormat,
  type AppBase,
} from 'playcanvas';

import {
  instancedCullDistance,
  instancedLevelSwitches,
  levelForDistance,
  type ModelLevel,
} from '../../assets/model-levels.ts';
import { quatFromEuler } from '../../engine/math/euler.ts';

/**
 * Every copy of one asset in a location as instanced meshes (ADR 0003 and 0008): per level of
 * detail one instanced batch of the copies that cast shadows and one of those that do not, so an
 * asset type costs a draw call per level and part in view (and one more in the shadow pass),
 * and each copy is drawn at the one level its distance from the camera picks
 * (`instancedLevelSwitches`). Small assets vanish past their cull distance. Only large copies
 * near the camera cast shadows: the shadow map covers the near area only, and farther casters
 * would cost the shadow pass their triangles for nothing. The copies never move: only the
 * camera does, and the batches are refilled when it moved a few meters or the quality preset
 * changed.
 *
 * The instance matrices are world matrices (PlayCanvas draws an instance at its matrix alone),
 * so the batch's `group` must hang under an entity at the world origin.
 */

/** One copy: where it stands in the world and its whole transform. */
export interface InstancePose {
  readonly matrix: Mat4;
  /** Its position, for the distance to the camera. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Its uniform scale, which scales the distances at which it switches levels. */
  readonly scale: number;
}

/** The batches refill once the camera moved this far. */
const REFRESH_METERS = 2;
/**
 * Copies at least this large (bounding radius at their scale) cast shadows: trees and the
 * structures, not reeds, tufts, bushes, and stones, whose shadows the baked occlusion stands in
 * for.
 */
const SHADOW_RADIUS_METERS = 2.5;

/**
 * One instanced batch: an entity whose render component draws every part of one level, all
 * parts reading the same instance matrices.
 */
class Batch {
  readonly entity: Entity;
  private readonly instances: readonly MeshInstance[];
  private readonly buffer: VertexBuffer;
  private readonly matrices: Float32Array;
  private readonly bounds = new BoundingBox();
  private count = 0;

  constructor(app: AppBase, name: string, level: ModelLevel, capacity: number, cast: boolean) {
    const device = app.graphicsDevice;
    this.matrices = new Float32Array(capacity * 16);
    this.buffer = new VertexBuffer(
      device,
      VertexFormat.getDefaultInstancingFormat(device),
      capacity,
      { usage: BUFFER_DYNAMIC, data: this.matrices },
    );
    this.instances = level.parts.map((part) => {
      const instance = new MeshInstance(part.mesh, part.material);
      // Culled by the box around the copies drawn now (three's bounding sphere of them).
      instance.setInstancing(this.buffer, true);
      instance.instancingCount = 0;
      instance.visible = false;
      return instance;
    });
    this.entity = new Entity(name, app);
    this.entity.addComponent('render', {
      meshInstances: [...this.instances],
      castShadows: cast,
      receiveShadows: true,
    });
  }

  /** How many copies it draws now. */
  get drawn(): number {
    return this.count;
  }

  /** True when the batch casts shadows. */
  get casts(): boolean {
    return this.entity.render?.castShadows ?? false;
  }

  /** Writes the matrix of the copy at `slot`. */
  set(slot: number, pose: InstancePose): void {
    this.matrices.set(pose.matrix.data, slot * 16);
    PLACED.setFromTransformedAabb(this.partBounds(), pose.matrix);
    if (slot === 0) this.bounds.copy(PLACED);
    else this.bounds.add(PLACED);
  }

  /** Shows the first `count` copies and uploads them. */
  finish(count: number): void {
    this.count = count;
    for (const instance of this.instances) {
      instance.instancingCount = count;
      instance.visible = count > 0;
    }
    if (count === 0) return;
    this.buffer.setData(this.matrices);
    const render = this.entity.render;
    if (render !== undefined) render.customAabb = this.bounds;
  }

  destroy(): void {
    // The meshes belong to the levels (each holds its own reference), so they survive this.
    this.entity.destroy();
    this.buffer.destroy();
  }

  /** The box around every part of the level, in the model's frame. */
  private partBounds(): BoundingBox {
    let first = true;
    for (const instance of this.instances) {
      const mesh = instance.mesh;
      if (mesh === null) continue;
      if (first) PART.copy(mesh.aabb);
      else PART.add(mesh.aabb);
      first = false;
    }
    return PART;
  }
}

// Scratch boxes of `Batch.set`.
const PART = new BoundingBox();
const PLACED = new BoundingBox();

/** The batches of one level: the casting and the other copies. */
interface LevelBatches {
  readonly casting: Batch | undefined;
  readonly plain: Batch;
}

export class LevelInstances {
  readonly group: Entity;
  private readonly batches: readonly LevelBatches[];
  private readonly poses: readonly InstancePose[];
  private readonly radius: number;
  private readonly casts: boolean;
  private readonly shown: Int8Array;
  private readonly casting: Uint8Array;
  private lastX = Infinity;
  private lastY = Infinity;
  private lastZ = Infinity;
  private lastNear = -1;
  private lastFar = -1;
  private lastCast = -1;

  /**
   * @param app The application whose device draws the meshes of `levels`.
   * @param levels The levels of the asset, finest first, baked into its own frame. They stay
   * owned by the caller (`destroyLevels`).
   * @param radius The bounding radius of its finest level at scale 1.
   */
  constructor(
    app: AppBase,
    name: string,
    levels: readonly ModelLevel[],
    poses: readonly InstancePose[],
    radius: number,
  ) {
    this.group = new Entity(name, app);
    this.poses = poses;
    this.radius = radius;
    this.shown = new Int8Array(poses.length).fill(-1);
    this.casting = new Uint8Array(poses.length);
    this.casts = Math.max(...poses.map((pose) => pose.scale)) * radius >= SHADOW_RADIUS_METERS;
    const capacity = Math.max(1, poses.length);
    const make = (level: ModelLevel, cast: boolean) => {
      const batch = new Batch(
        app,
        `${name}_LOD${level.level}${cast ? '_cast' : ''}`,
        level,
        capacity,
        cast,
      );
      this.group.addChild(batch.entity);
      return batch;
    };
    // The casting batch of a level comes before its other batch, as three's meshes did.
    this.batches = levels.map((level) => ({
      casting: this.casts ? make(level, true) : undefined,
      plain: make(level, false),
    }));
  }

  /** How many copies the batches draw now, over every level. */
  get drawn(): number {
    let total = 0;
    for (const level of this.batches) total += (level.casting?.drawn ?? 0) + level.plain.drawn;
    return total;
  }

  /** The level each copy shows now (-1: culled), for tests and the debug overlay. */
  get levels(): readonly number[] {
    return [...this.shown];
  }

  /** Which copies cast shadows now, for tests and the debug overlay. */
  get castingCopies(): readonly boolean[] {
    return [...this.casting].map((value) => value === 1);
  }

  /**
   * The copies each batch draws now, casting batch then other batch per level (a level without
   * casters has no casting batch), and whether that batch casts shadows.
   */
  get batchCounts(): readonly { readonly drawn: number; readonly casts: boolean }[] {
    return this.batches.flatMap((level) =>
      [level.casting, level.plain]
        .filter((batch): batch is Batch => batch !== undefined)
        .map((batch) => ({ drawn: batch.drawn, casts: batch.casts })),
    );
  }

  /**
   * Puts every copy at the level its distance from the camera picks. Large copies within
   * `castDistance` of the camera on the ground (plus their own size) cast shadows; 0 turns
   * shadows off.
   */
  update(
    x: number,
    y: number,
    z: number,
    lodDistances: readonly [number, number],
    castDistance: number,
  ): void {
    const moved = Math.hypot(x - this.lastX, y - this.lastY, z - this.lastZ);
    if (
      moved < REFRESH_METERS &&
      lodDistances[0] === this.lastNear &&
      lodDistances[1] === this.lastFar &&
      castDistance === this.lastCast
    ) {
      return;
    }
    this.lastX = x;
    this.lastY = y;
    this.lastZ = z;
    [this.lastNear, this.lastFar] = lodDistances;
    this.lastCast = castDistance;

    const casting = this.batches.map(() => 0);
    const plain = this.batches.map(() => 0);
    for (const [index, pose] of this.poses.entries()) {
      const size = this.radius * pose.scale;
      const distance = Math.hypot(pose.x - x, pose.y - y, pose.z - z);
      const current = this.shown[index] ?? -1;
      const level =
        distance > instancedCullDistance(size, lodDistances)
          ? -1
          : levelForDistance(
              distance,
              instancedLevelSwitches(size, lodDistances),
              this.batches.length,
              current < 0 ? undefined : current,
            );
      this.shown[index] = level;
      const batches = this.batches[level];
      if (level < 0 || batches === undefined) {
        this.casting[index] = 0;
        continue;
      }
      const casts =
        batches.casting !== undefined &&
        castDistance > 0 &&
        Math.hypot(pose.x - x, pose.z - z) <= castDistance + size;
      this.casting[index] = casts ? 1 : 0;
      const counts = casts ? casting : plain;
      const slot = counts[level] ?? 0;
      const batch = casts ? batches.casting : batches.plain;
      batch.set(slot, pose);
      counts[level] = slot + 1;
    }
    for (const [level, batches] of this.batches.entries()) {
      batches.casting?.finish(casting[level] ?? 0);
      batches.plain.finish(plain[level] ?? 0);
    }
  }

  /** Frees the batches; the meshes of the levels stay with their owner. */
  dispose(): void {
    for (const level of this.batches) {
      level.casting?.destroy();
      level.plain.destroy();
    }
    this.group.destroy();
  }
}

/**
 * Releases the meshes of baked levels (`modelLevels`, `loadedModelLevels`): each holds a
 * reference of its own, so it is destroyed once no batch draws it any more.
 */
export function destroyLevels(levels: readonly ModelLevel[]): void {
  for (const level of levels) {
    for (const { mesh } of level.parts) {
      mesh.decRefCount();
      if (mesh.refCount < 1) mesh.destroy();
    }
  }
}

// Scratch values of `poseMatrix`.
const POSITION = new Vec3();
const TURN = new Quat();
const SCALE = new Vec3();

/** The world matrix of a translation, a turn about +Y, and a uniform scale. */
export function poseMatrix(
  x: number,
  y: number,
  z: number,
  yaw: number,
  scale: number,
  out = new Mat4(),
): Mat4 {
  return out.setTRS(
    POSITION.set(x, y, z),
    quatFromEuler(TURN, 0, yaw, 0),
    SCALE.set(scale, scale, scale),
  );
}
