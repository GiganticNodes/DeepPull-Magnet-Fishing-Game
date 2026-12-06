import type { RapierCollider } from '../../engine/physics/rapier.ts';
import { COLLISION_GROUP } from '../collision/collision-groups.ts';
import type { ImpactMaterial } from './vehicle-feed.ts';

/**
 * What a collider is made of, for the sound of a crash into it (audio v2, section A 5). The
 * world's solids are made under a key that names their model (`lot:house-a:3`, `lamp:12`,
 * `fence:40`, `town:fuel-pump:1`); the colliders note their key here when they are made, and the
 * crash reads the material from it. A collider without a key (a location's structure, a traffic
 * car, a character) is judged by its shape and body. Presentation only.
 */

const keys = new Map<number, string>();

/** Notes the key of a world solid's collider (`scenes/world/solid-colliders.ts`). */
export function tagCollider(handle: number, key: string): void {
  keys.set(handle, key);
}

/** Forgets a collider that was removed. */
export function untagCollider(handle: number): void {
  keys.delete(handle);
}

/** Words of a key and the material they name, checked in order. */
const KEY_WORDS: readonly (readonly [RegExp, ImpactMaterial])[] = [
  [/glass|window|case/, 'glass'],
  [/bush|hedge|reed/, 'bush'],
  [/tree|broadleaf|conifer|palm|trunk|pine|oak/, 'tree'],
  [/character|angler|merchant|mechanic|curator|vendor|kid|person/, 'body'],
  [/travel-post|signpost|finger|bench|fence/, 'wood'],
  [/lamp|post|sign|pole|bollard/, 'post'],
  [/pump|crusher|rail|crane|barrel|bin|car|truck|van|metal|tank/, 'metal'],
  [
    /fence|bench|canoe|jetty|dock|deck|stall|crate|table|travel-post|board|plank|wood|cabin|shed/,
    'wood',
  ],
  [
    /house|building|shop|museum|garage|station|lighthouse|quay|wall|rock|boulder|stone|shore|cliff|church|barn/,
    'stone',
  ],
];

/** The material a solid's key names, or undefined when it names none. */
export function materialOfKey(key: string): ImpactMaterial | undefined {
  const lower = key.toLowerCase();
  for (const [words, material] of KEY_WORDS) if (words.test(lower)) return material;
  return undefined;
}

/** Rapier's shape types by number (`ShapeType`). */
const CUBOID = 1;
const CAPSULE = 2;
const CYLINDER = 10;
const ROUND_CUBOID = 12;
/** A trunk is thicker than a lamp post or a sign's post, meters. */
export const TRUNK_RADIUS = 0.12;

/** What the collider tells of itself when its key names nothing. */
export interface ColliderTraits {
  readonly shape: number;
  /** The radius of a cylinder or capsule, m. */
  readonly radius: number;
  /** Its body: `fixed`, `dynamic`, or `kinematic`. */
  readonly body: 'fixed' | 'dynamic' | 'kinematic';
  /** The groups it is a member of (`COLLISION_GROUP` bits). */
  readonly members: number;
}

/** The material of a collider from its shape, body, and groups. Pure. */
export function materialOfTraits(traits: ColliderTraits): ImpactMaterial {
  const { shape, body } = traits;
  if (shape === CAPSULE) return 'body';
  if (body !== 'fixed' && (shape === CUBOID || shape === ROUND_CUBOID)) return 'car';
  const member = (bit: number): boolean =>
    traits.members !== 0xffff && (traits.members & (1 << bit)) !== 0;
  if (member(COLLISION_GROUP.character)) return 'body';
  if (shape === CYLINDER) return traits.radius >= TRUNK_RADIUS ? 'tree' : 'post';
  if (member(COLLISION_GROUP.thin)) return 'wood';
  return 'stone';
}

/** The material of a collider the vehicle met. */
export function materialOf(collider: RapierCollider): ImpactMaterial {
  const key = keys.get(collider.handle);
  const named = key === undefined ? undefined : materialOfKey(key);
  if (named !== undefined) return named;
  const parent = collider.parent();
  const shape: number = collider.shapeType();
  const body =
    parent === null || parent.isFixed() ? 'fixed' : parent.isDynamic() ? 'dynamic' : 'kinematic';
  return materialOfTraits({
    shape,
    radius: shape === CYLINDER || shape === CAPSULE ? collider.radius() : 0,
    body,
    members: collider.collisionGroups() >>> 16,
  });
}
