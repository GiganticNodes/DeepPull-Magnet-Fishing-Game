import { createObstacle, type CarState, type Obstacle, type ObstacleKind } from './car-brain.ts';

/**
 * The circles the ambient cars keep clear of, gathered each frame without allocating: every
 * active car as two circles along its length, the player on foot as one, the player's vehicle
 * as a row of circles along its hull, and every animal and pedestrian as one. Circles of one
 * body share a group, so a car passing it treats the whole body as one. Pure.
 */

/** Groups of the bodies that are not cars (cars use their own index). */
export const PLAYER_GROUP = -10;
export const VEHICLE_GROUP = -11;
/** An animal's group is `ANIMAL_GROUP_BASE - index`; a pedestrian's `PEDESTRIAN_GROUP_BASE + index`. */
export const ANIMAL_GROUP_BASE = -100;
export const PEDESTRIAN_GROUP_BASE = 1000;

/** A fixed list of obstacles and how many of them count this frame. */
export interface ObstacleList {
  readonly items: readonly Obstacle[];
  count: number;
}

export function createObstacleList(capacity: number): ObstacleList {
  return { items: Array.from({ length: capacity }, createObstacle), count: 0 };
}

/** Adds one circle; a full list drops it (the capacity covers every body the scene has). */
export function addCircle(
  list: ObstacleList,
  x: number,
  z: number,
  radius: number,
  speed: number,
  kind: ObstacleKind,
  group: number,
  owner = -1,
): void {
  const obstacle = list.items[list.count];
  if (obstacle === undefined) return;
  obstacle.x = x;
  obstacle.z = z;
  obstacle.radius = radius;
  obstacle.speed = speed;
  obstacle.kind = kind;
  obstacle.owner = owner;
  obstacle.group = group;
  list.count += 1;
}

/**
 * Adds a box on the ground (heading 0 faces +Z) as a row of circles of its half width along its
 * length, the ends of the row at the ends of the box less that radius.
 */
export function addBox(
  list: ObstacleList,
  x: number,
  z: number,
  heading: number,
  halfWidth: number,
  halfLength: number,
  speed: number,
  kind: ObstacleKind,
  group: number,
  owner = -1,
): void {
  const reach = Math.max(0, halfLength - halfWidth);
  const count = reach <= 0 ? 1 : Math.max(2, Math.ceil(reach / halfWidth) + 1);
  const fx = Math.sin(heading);
  const fz = Math.cos(heading);
  for (let index = 0; index < count; index += 1) {
    const along = count === 1 ? 0 : -reach + (2 * reach * index) / (count - 1);
    addCircle(list, x + fx * along, z + fz * along, halfWidth, speed, kind, group, owner);
  }
}

/** Adds every active car: two circles each, a wreck while it is knocked loose. */
export function addCars(list: ObstacleList, cars: readonly CarState[]): void {
  for (const car of cars) {
    if (!car.active) continue;
    const reach = car.spec.halfLength - car.spec.halfWidth;
    const fx = Math.sin(car.heading) * reach;
    const fz = Math.cos(car.heading) * reach;
    const kind: ObstacleKind = car.mode === 'crash' ? 'wreck' : 'car';
    const speed = Math.abs(car.speed);
    const radius = car.spec.halfWidth;
    addCircle(list, car.x + fx, car.z + fz, radius, speed, kind, car.index, car.index);
    addCircle(list, car.x - fx, car.z - fz, radius, speed, kind, car.index, car.index);
  }
}
