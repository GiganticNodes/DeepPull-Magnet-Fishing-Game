import { useParent } from '@playcanvas/react/hooks';
import type { Entity } from 'playcanvas';
import { useLayoutEffect } from 'react';

/**
 * Something that draws under one entity and cleans up after itself: the terrain streamer, the
 * scatter field, and the batches of the road furniture.
 */
export interface EntityOwner {
  readonly root: Entity;
  /** Drops what it drew; it may draw again later under the same root. */
  dispose(): void;
}

/**
 * Hangs an owner's root under the parent entity while mounted (three's `<primitive object>`),
 * and disposes the owner when it is taken off. The root itself is never destroyed, so
 * StrictMode's second mount hangs the same root again.
 */
export function useAttached(owner: EntityOwner | undefined): void {
  const parent = useParent();
  useLayoutEffect(() => {
    if (owner === undefined) return undefined;
    parent.addChild(owner.root);
    return () => {
      parent.removeChild(owner.root);
      owner.dispose();
    };
  }, [parent, owner]);
}
