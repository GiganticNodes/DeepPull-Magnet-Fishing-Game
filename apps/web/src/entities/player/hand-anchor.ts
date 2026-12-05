import type { GraphNode } from 'playcanvas';

/**
 * The bones of the player model's hands, for gear held in them (the fishing magnet's rope): set
 * by the player model while it is placed, undefined before it loads and after it goes.
 */
export const playerHands: { right: GraphNode | undefined; left: GraphNode | undefined } = {
  right: undefined,
  left: undefined,
};
