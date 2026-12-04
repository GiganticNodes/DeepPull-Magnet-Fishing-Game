import { useMemo } from 'react';

import { ModelSlot } from '../../assets/ModelSlot.tsx';
import { Group, MeshEntity } from '../../engine/scene/Group.tsx';
import { VERTEX_COLOR_MATERIAL } from '../shared/materials.ts';
import type { MergedParts } from './kit.ts';
import { merchantCounterPose } from './town-models.ts';

/**
 * The merchant's counter in front of the scrap shop (C-207, `town/merchant-counter` in the asset
 * lane): its top at 0.900 m under the counter scale and his hands, its back clear of him. Until
 * the asset pipeline ships its model, the placeholder parts stand in its place. It collides as
 * one block (`merchantCounterCollider`, through `TownSolids`).
 */
export function MerchantCounter({ fallback }: { readonly fallback: MergedParts }) {
  const pose = useMemo(merchantCounterPose, []);
  return (
    <Group name="merchant-counter" position={[pose.x, 0, pose.z]} rotation={[0, pose.heading, 0]}>
      <ModelSlot id="merchant-counter" castShadows receiveShadows>
        <MeshEntity mesh={fallback} material={VERTEX_COLOR_MATERIAL} castShadows receiveShadows />
      </ModelSlot>
    </Group>
  );
}
