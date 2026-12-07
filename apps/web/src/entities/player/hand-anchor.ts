import type { GraphNode } from 'playcanvas';

/**
 * The bones of the player model's hands, for gear held in them (the fishing magnet's rope): set
 * by the player model while it is placed, undefined before it loads and after it goes. The
 * knuckles are the middle fingers' first bones: the fist closes between them and the wrist.
 */
export const playerHands: {
  right: GraphNode | undefined;
  left: GraphNode | undefined;
  rightKnuckle: GraphNode | undefined;
  leftKnuckle: GraphNode | undefined;
} = {
  right: undefined,
  left: undefined,
  rightKnuckle: undefined,
  leftKnuckle: undefined,
};

/** How far from the wrist toward the knuckles a rope runs through the closed fist, as a share. */
export const GRIP_SHARE = 0.55;

/** A point written in place. */
interface Point {
  x: number;
  y: number;
  z: number;
}

/**
 * Where a rope held in the fist of `side` runs through it, in the world, written into `out`:
 * between the wrist and the knuckles (`GRIP_SHARE`). False, with `out` untouched, before the
 * model is placed; the wrist alone when the model has no knuckle bone.
 */
export function gripPoint(side: 'right' | 'left', out: Point): boolean {
  const hand = side === 'right' ? playerHands.right : playerHands.left;
  if (hand === undefined) return false;
  const wrist = hand.getPosition();
  out.x = wrist.x;
  out.y = wrist.y;
  out.z = wrist.z;
  const knuckle = side === 'right' ? playerHands.rightKnuckle : playerHands.leftKnuckle;
  if (knuckle === undefined) return true;
  const tip = knuckle.getPosition();
  out.x += (tip.x - out.x) * GRIP_SHARE;
  out.y += (tip.y - out.y) * GRIP_SHARE;
  out.z += (tip.z - out.z) * GRIP_SHARE;
  return true;
}
