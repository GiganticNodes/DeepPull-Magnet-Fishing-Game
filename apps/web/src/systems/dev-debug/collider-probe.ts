import type {
  Rapier,
  RapierCollider,
  RapierRigidBody,
  RapierWorld,
} from '../../engine/physics/rapier.ts';
import { COLLISION_GROUP } from '../collision/collision-groups.ts';

/**
 * The physics side of the development debug API (development builds only): which Rapier
 * colliders stand around a place, with their shape, size, body, and collision groups; what the
 * vehicle touches right now; and the lines of a collider debug draw around the player. Used to
 * find colliders without a visible mesh (an invisible wall the vehicle crashes into). Reads the
 * physics world only, never changes it, and never touches the chain.
 */

export interface Point3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** One collider as the probe reports it. */
export interface ColliderEntry {
  readonly handle: number;
  readonly shape: string;
  /** The center of its bounding box in world space. */
  readonly center: Point3;
  /** Half the size of its bounding box in world space. */
  readonly half: Point3;
  /** Horizontal distance from the probe's center to the nearest point of the box, meters. */
  readonly distance: number;
  /** The shape's own measures: half extents, radius, half height, or the vertex count. */
  readonly size: Record<string, number>;
  /** Yaw of the collider in radians (cuboids and cylinders). */
  readonly yaw: number;
  readonly body: 'none' | 'fixed' | 'dynamic' | 'kinematicPosition' | 'kinematicVelocity';
  readonly bodyHandle: number | null;
  /** The groups it is a member of, by name (`COLLISION_GROUP`), or `default` for all. */
  readonly groups: readonly string[];
  readonly sensor: boolean;
  readonly enabled: boolean;
  /** A guess of what made it, from its body, shape, and groups. */
  readonly owner: string;
}

/** A vehicle contact the log kept, with when and where it happened. */
export interface LoggedContact extends VehicleContact {
  readonly at: number;
  readonly vehicle: Point3;
  readonly speed: number;
}

/**
 * The physics world the probe reads, set by the development probe inside `Physics`, and the
 * switches of the debug draw and of the vehicle's contact log.
 */
export const devPhysics: {
  current: { world: RapierWorld; rapier: Rapier } | undefined;
  /** Radius of the collider debug draw around the player or the vehicle; 0 when off. */
  drawRadius: number;
  /** True while the vehicle's contacts other than the ground are logged. */
  logging: boolean;
  log: LoggedContact[];
} = {
  current: undefined,
  drawRadius: 0,
  logging: false,
  log: [],
};

/** The most contacts the log keeps (the latest). */
export const CONTACT_LOG_LIMIT = 200;

const SHAPES: Readonly<Record<number, string>> = {
  0: 'ball',
  1: 'cuboid',
  2: 'capsule',
  3: 'segment',
  4: 'polyline',
  5: 'triangle',
  6: 'trimesh',
  7: 'heightfield',
  9: 'convexHull',
  10: 'cylinder',
  11: 'cone',
  12: 'roundCuboid',
  13: 'roundTriangle',
  14: 'roundCylinder',
  15: 'roundCone',
  16: 'roundConvexHull',
  17: 'halfSpace',
  18: 'voxels',
};

const BODY_TYPES = ['dynamic', 'fixed', 'kinematicPosition', 'kinematicVelocity'] as const;

/** A Rapier enum value as its plain number, for the tables here. */
function enumCode(value: number): number {
  return value;
}

/** The name of a Rapier shape type. */
export function shapeName(type: number): string {
  return SHAPES[type] ?? `shape${String(type)}`;
}

/** The names of the groups a collider is a member of (the high 16 bits of its groups). */
export function groupNames(groups: number): readonly string[] {
  const members = groups >>> 16;
  if (members === 0xffff) return ['default'];
  const names: string[] = [];
  for (const [name, bit] of Object.entries(COLLISION_GROUP)) {
    if ((members & (1 << bit)) !== 0) names.push(name);
  }
  return names;
}

/** A guess of what made a collider (`scenes/world/*`, `scenes/town/*`, the rigs). */
export function ownerGuess(
  shape: string,
  body: ColliderEntry['body'],
  groups: readonly string[],
  isVehicle: boolean,
): string {
  if (isVehicle) return 'vehicle (driven or parked)';
  if (body === 'kinematicPosition' || body === 'kinematicVelocity') {
    return shape === 'capsule' ? 'player or character (kinematic)' : 'traffic car (kinematic)';
  }
  if (body === 'dynamic') return shape === 'capsule' ? 'animal or person' : 'traffic car (rammed)';
  if (groups.includes('ramp')) return 'building ramp (vehicle only)';
  if (groups.includes('stair')) return 'stair wedge (walk and vehicle)';
  if (groups.includes('character')) return 'character capsule';
  if (groups.includes('bulk')) return 'bulk prop (building, rock, wall)';
  if (groups.includes('thin')) return 'thin prop (post, sign, bench, fence, trunk, lamp)';
  if (shape === 'heightfield' || shape === 'trimesh') return 'terrain or structure mesh';
  return 'default group (terrain, structure, or untagged)';
}

/** The world space bounding box of a set of points, as center and half size. */
export function boxOf(points: ArrayLike<number>): { center: Point3; half: Point3 } | undefined {
  if (points.length < 3) return undefined;
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let at = 0; at + 2 < points.length; at += 3) {
    const x = points[at] ?? 0;
    const y = points[at + 1] ?? 0;
    const z = points[at + 2] ?? 0;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    minZ = Math.min(minZ, z);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
    maxZ = Math.max(maxZ, z);
  }
  return {
    center: { x: (minX + maxX) / 2, y: (minY + maxY) / 2, z: (minZ + maxZ) / 2 },
    half: { x: (maxX - minX) / 2, y: (maxY - minY) / 2, z: (maxZ - minZ) / 2 },
  };
}

/** Horizontal distance from a point to a box given by center and half size (0 inside). */
export function flatDistanceToBox(x: number, z: number, center: Point3, half: Point3): number {
  const dx = Math.max(0, Math.abs(x - center.x) - half.x);
  const dz = Math.max(0, Math.abs(z - center.z) - half.z);
  return Math.hypot(dx, dz);
}

/** Rotates a local point by a unit quaternion. */
function rotate(q: { x: number; y: number; z: number; w: number }, p: Point3): Point3 {
  const ix = q.w * p.x + q.y * p.z - q.z * p.y;
  const iy = q.w * p.y + q.z * p.x - q.x * p.z;
  const iz = q.w * p.z + q.x * p.y - q.y * p.x;
  const iw = -q.x * p.x - q.y * p.y - q.z * p.z;
  return {
    x: ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y,
    y: iy * q.w + iw * -q.y + iz * -q.x - ix * -q.z,
    z: iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x,
  };
}

/** The yaw of a unit quaternion, radians. */
function yawOf(q: { x: number; y: number; z: number; w: number }): number {
  const forward = rotate(q, { x: 0, y: 0, z: 1 });
  return Math.atan2(forward.x, forward.z);
}

/** The world space points that bound a collider's shape (corners, or its vertices). */
function boundPoints(collider: RapierCollider): { points: number[]; size: Record<string, number> } {
  // Rapier's shape types by number (`ShapeType`), as the table above names them.
  const type = enumCode(collider.shapeType());
  const at = collider.translation();
  const q = collider.rotation();
  const corners = (hx: number, hy: number, hz: number): number[] => {
    const points: number[] = [];
    for (const sx of [-1, 1])
      for (const sy of [-1, 1])
        for (const sz of [-1, 1]) {
          const p = rotate(q, { x: sx * hx, y: sy * hy, z: sz * hz });
          points.push(at.x + p.x, at.y + p.y, at.z + p.z);
        }
    return points;
  };
  switch (type) {
    case 0: {
      const r = collider.radius();
      return { points: corners(r, r, r), size: { radius: r } };
    }
    case 1:
    case 12: {
      const h = collider.halfExtents();
      return { points: corners(h.x, h.y, h.z), size: { halfX: h.x, halfY: h.y, halfZ: h.z } };
    }
    case 2:
    case 10:
    case 14: {
      const r = collider.radius();
      const hh = collider.halfHeight();
      const reach = type === 2 ? hh + r : hh;
      return { points: corners(r, reach, r), size: { radius: r, halfHeight: hh } };
    }
    case 6:
    case 9:
    case 16: {
      const local = collider.vertices();
      const points: number[] = [];
      for (let index = 0; index + 2 < local.length; index += 3) {
        const p = rotate(q, {
          x: local[index] ?? 0,
          y: local[index + 1] ?? 0,
          z: local[index + 2] ?? 0,
        });
        points.push(at.x + p.x, at.y + p.y, at.z + p.z);
      }
      return { points, size: { vertices: local.length / 3 } };
    }
    case 7: {
      const scale = collider.heightfieldScale();
      const heights = collider.heightfieldHeights();
      let low = Infinity;
      let high = -Infinity;
      for (const height of heights) {
        low = Math.min(low, height * scale.y);
        high = Math.max(high, height * scale.y);
      }
      const points = [
        at.x - scale.x / 2,
        at.y + low,
        at.z - scale.z / 2,
        at.x + scale.x / 2,
        at.y + high,
        at.z + scale.z / 2,
      ];
      return {
        points,
        size: { rows: collider.heightfieldNRows(), cols: collider.heightfieldNCols() },
      };
    }
    default:
      return { points: [at.x, at.y, at.z], size: {} };
  }
}

/** The vehicle's body: the dynamic body nearest the vehicle's telemetry, within 1.5 m. */
export function vehicleBodyNear(
  world: RapierWorld,
  vehicle: Point3 | undefined,
): RapierRigidBody | undefined {
  if (vehicle === undefined) return undefined;
  let best: RapierRigidBody | undefined;
  let bestDistance = 1.5;
  world.forEachRigidBody((body) => {
    if (!body.isDynamic()) return;
    const at = body.translation();
    const distance = Math.hypot(at.x - vehicle.x, at.y - vehicle.y, at.z - vehicle.z);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = body;
    }
  });
  return best;
}

/** Describes one collider for the report. */
export function describeCollider(
  collider: RapierCollider,
  from: { readonly x: number; readonly z: number },
  vehicleBody: RapierRigidBody | undefined,
): ColliderEntry {
  const { points, size } = boundPoints(collider);
  const box = boxOf(points) ?? {
    center: collider.translation(),
    half: { x: 0, y: 0, z: 0 },
  };
  const parent = collider.parent();
  const body: ColliderEntry['body'] =
    parent === null ? 'none' : (BODY_TYPES[enumCode(parent.bodyType())] ?? 'fixed');
  const groups = groupNames(collider.collisionGroups());
  const shape = shapeName(enumCode(collider.shapeType()));
  const round = (value: number) => Number(value.toFixed(3));
  return {
    handle: collider.handle,
    shape,
    center: { x: round(box.center.x), y: round(box.center.y), z: round(box.center.z) },
    half: { x: round(box.half.x), y: round(box.half.y), z: round(box.half.z) },
    distance: round(flatDistanceToBox(from.x, from.z, box.center, box.half)),
    size: Object.fromEntries(Object.entries(size).map(([key, value]) => [key, round(value)])),
    yaw: round(yawOf(collider.rotation())),
    body,
    bodyHandle: parent === null ? null : parent.handle,
    groups,
    sensor: collider.isSensor(),
    enabled: collider.isEnabled(),
    owner: ownerGuess(
      shape,
      body,
      groups,
      vehicleBody !== undefined && parent !== null && parent.handle === vehicleBody.handle,
    ),
  };
}

/** Options of `collidersNear`. */
export interface NearOptions {
  /** Leave out the ground (heightfields, and trimeshes wider than 30 m). Default true. */
  readonly skipGround?: boolean;
  readonly vehicle?: Point3;
}

/** True for the ground: a heightfield, or a trimesh wider than a building. */
export function isGroundEntry(entry: Pick<ColliderEntry, 'shape' | 'half'>): boolean {
  if (entry.shape === 'heightfield') return true;
  return entry.shape === 'trimesh' && Math.max(entry.half.x, entry.half.z) > 15;
}

/** Every collider whose box comes within `radius` meters of `(x, z)`, nearest first. */
export function collidersNear(
  world: RapierWorld,
  center: Point3,
  radius: number,
  options: NearOptions = {},
): ColliderEntry[] {
  const vehicleBody = vehicleBodyNear(world, options.vehicle);
  const entries: ColliderEntry[] = [];
  world.collidersWithAabbIntersectingAabb(
    { x: center.x, y: center.y, z: center.z },
    { x: radius, y: 200, z: radius },
    (collider) => {
      const entry = describeCollider(collider, center, vehicleBody);
      if (entry.distance > radius) return true;
      if ((options.skipGround ?? true) && isGroundEntry(entry)) return true;
      entries.push(entry);
      return true;
    },
  );
  return entries.sort((a, b) => a.distance - b.distance);
}

/** A contact of the vehicle with another collider. */
export interface VehicleContact {
  readonly other: ColliderEntry;
  /** The contact normal from the vehicle into the other collider. */
  readonly normal: Point3;
  readonly points: number;
  /** The deepest contact distance (negative when overlapping), meters. */
  readonly depth: number;
  /** The contact's world height above the vehicle's body origin, meters (low = wheel level). */
  readonly heightOverBody: number;
  readonly ground: boolean;
}

/** What the vehicle's colliders touch right now (narrow phase), ground contacts included. */
export function vehicleContacts(world: RapierWorld, vehicle: Point3): VehicleContact[] {
  const body = vehicleBodyNear(world, vehicle);
  if (body === undefined) return [];
  const contacts: VehicleContact[] = [];
  const bodyAt = body.translation();
  for (let index = 0; index < body.numColliders(); index += 1) {
    const own = body.collider(index);
    world.contactPairsWith(own, (other) => {
      world.contactPair(own, other, (manifold, flipped) => {
        const count = manifold.numContacts();
        if (count === 0) return;
        const raw = manifold.normal();
        const sign = flipped ? -1 : 1;
        const normal = { x: raw.x * sign, y: raw.y * sign, z: raw.z * sign };
        let depth = Infinity;
        let height = 0;
        for (let point = 0; point < count; point += 1)
          depth = Math.min(depth, manifold.contactDist(point));
        if (manifold.numSolverContacts() > 0) height = manifold.solverContactPoint(0).y - bodyAt.y;
        contacts.push({
          other: describeCollider(other, vehicle, body),
          normal: {
            x: Number(normal.x.toFixed(3)),
            y: Number(normal.y.toFixed(3)),
            z: Number(normal.z.toFixed(3)),
          },
          points: count,
          depth: Number(depth.toFixed(4)),
          heightOverBody: Number(height.toFixed(3)),
          ground: Math.abs(normal.y) >= 0.7,
        });
      });
    });
  }
  return contacts;
}

/**
 * The line segments and colors of a collider debug draw (Rapier's own debug render), for the
 * colliders within `radius` of `(x, z)`, the ground left out. Flat arrays: three floats per
 * point, four per color.
 */
export function debugLines(
  world: RapierWorld,
  center: Point3,
  radius: number,
): { positions: number[]; colors: number[] } {
  const near = new Set(collidersNear(world, center, radius).map((entry) => entry.handle));
  const buffers = world.debugRender(undefined, (collider) => near.has(collider.handle));
  const positions = Array.from(buffers.vertices);
  const colors: number[] = [];
  // Magenta and opaque, so thin colliders read against the paving and the grass.
  for (let point = 0; point < positions.length / 3; point += 1) colors.push(1, 0.1, 0.9, 1);
  return { positions, colors };
}
