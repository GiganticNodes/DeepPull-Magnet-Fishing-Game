import { Group, InstancedMesh, Matrix4, Quaternion, Vector3 } from 'three';

import {
  instancedCullDistance,
  instancedLevelSwitches,
  levelForDistance,
  type ModelLevel,
} from '../../assets/model-levels.ts';

/**
 * Every copy of one asset in a location as instanced meshes (ADR 0003 and 0008): per level of
 * detail and mesh one `InstancedMesh` of the copies that cast shadows and one of those that do
 * not, so an asset type costs a draw call per level in view (and one more in the shadow pass),
 * and each copy is drawn at the one level its distance from the camera picks
 * (`instancedLevelSwitches`). Small assets vanish past their cull distance. Only large copies
 * near the camera cast shadows: the shadow map covers the near area only, and farther casters
 * would cost the shadow pass their triangles for nothing. The copies never move: only the
 * camera does, and the batches are refilled when it moved a few meters or the quality preset
 * changed.
 */

/** One copy: where it stands in the world and its whole transform. */
export interface InstancePose {
  readonly matrix: Matrix4;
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

/** The meshes of one level of the asset: the casting and the other copies of each part. */
interface LevelMeshes {
  readonly casting: readonly InstancedMesh[];
  readonly plain: readonly InstancedMesh[];
}

export class LevelInstances {
  readonly group = new Group();
  private readonly meshes: readonly LevelMeshes[];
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
   * @param levels The levels of the asset, finest first, baked into its own frame.
   * @param radius The bounding radius of its finest level at scale 1.
   */
  constructor(
    name: string,
    levels: readonly ModelLevel[],
    poses: readonly InstancePose[],
    radius: number,
  ) {
    this.group.name = name;
    this.poses = poses;
    this.radius = radius;
    this.shown = new Int8Array(poses.length).fill(-1);
    this.casting = new Uint8Array(poses.length);
    this.casts = Math.max(...poses.map((pose) => pose.scale)) * radius >= SHADOW_RADIUS_METERS;
    const capacity = Math.max(1, poses.length);
    const make = (level: ModelLevel, cast: boolean) =>
      level.parts.map((part) => {
        const mesh = new InstancedMesh(part.geometry, part.material, capacity);
        mesh.name = `${name}_LOD${level.level}${cast ? '_cast' : ''}`;
        mesh.castShadow = cast;
        mesh.receiveShadow = true;
        mesh.matrixAutoUpdate = false;
        mesh.count = 0;
        mesh.visible = false;
        this.group.add(mesh);
        return mesh;
      });
    this.meshes = levels.map((level) => ({
      casting: this.casts ? make(level, true) : [],
      plain: make(level, false),
    }));
  }

  /** How many copies the batches draw now, over every level. */
  get drawn(): number {
    let total = 0;
    for (const level of this.meshes) {
      total += (level.casting[0]?.count ?? 0) + (level.plain[0]?.count ?? 0);
    }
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

    const casting = this.meshes.map(() => 0);
    const plain = this.meshes.map(() => 0);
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
              this.meshes.length,
              current < 0 ? undefined : current,
            );
      this.shown[index] = level;
      const meshes = this.meshes[level];
      if (level < 0 || meshes === undefined) {
        this.casting[index] = 0;
        continue;
      }
      const casts =
        this.casts && castDistance > 0 && Math.hypot(pose.x - x, pose.z - z) <= castDistance + size;
      this.casting[index] = casts ? 1 : 0;
      const counts = casts ? casting : plain;
      const slot = counts[level] ?? 0;
      for (const mesh of casts ? meshes.casting : meshes.plain) mesh.setMatrixAt(slot, pose.matrix);
      counts[level] = slot + 1;
    }
    for (const [level, meshes] of this.meshes.entries()) {
      finish(meshes.casting, casting[level] ?? 0);
      finish(meshes.plain, plain[level] ?? 0);
    }
  }

  dispose(): void {
    for (const level of this.meshes) {
      for (const mesh of [...level.casting, ...level.plain]) {
        this.group.remove(mesh);
        mesh.dispose();
      }
    }
  }
}

/** Shows the first `count` copies of each mesh and uploads only them. */
function finish(meshes: readonly InstancedMesh[], count: number): void {
  for (const mesh of meshes) {
    mesh.count = count;
    mesh.visible = count > 0;
    if (count === 0) continue;
    mesh.instanceMatrix.clearUpdateRanges();
    mesh.instanceMatrix.addUpdateRange(0, count * 16);
    mesh.instanceMatrix.needsUpdate = true;
    // The bounds of the copies drawn now, so a batch behind the camera is culled.
    mesh.computeBoundingSphere();
  }
}

// Scratch values of `placementMatrix`.
const POSITION = new Vector3();
const TURN = new Quaternion();
const SCALE = new Vector3();
const UP = new Vector3(0, 1, 0);

/** The world matrix of a translation, a turn about +Y, and a uniform scale. */
export function poseMatrix(
  x: number,
  y: number,
  z: number,
  yaw: number,
  scale: number,
  out = new Matrix4(),
): Matrix4 {
  return out.compose(
    POSITION.set(x, y, z),
    TURN.setFromAxisAngle(UP, yaw),
    SCALE.set(scale, scale, scale),
  );
}
