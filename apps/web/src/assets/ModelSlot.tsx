import { Suspense, useMemo, type ReactNode } from 'react';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';

import { useSlotModel } from './loaders.ts';
import { modelSlotOf, type ModelSlotId } from './manifest.ts';

export interface ModelSlotProps {
  readonly id: ModelSlotId;
  /** The primitive placeholder, shown while the slot has no file or while the file loads. */
  readonly children: ReactNode;
}

function LoadedModel({ id, children }: ModelSlotProps) {
  const gltf = useSlotModel(id);
  // Each mount gets its own copy: one object can only hang in one place of the scene.
  const scene = useMemo(() => (gltf === undefined ? undefined : clone(gltf.scene)), [gltf]);
  return scene === undefined ? children : <primitive object={scene} />;
}

/**
 * A model of the manifest in the scene, or its placeholder (open world plan ruling 6). Use it
 * for single models; repeated props take the geometry of `useSlotModel` into instancing.
 */
export function ModelSlot({ id, children }: ModelSlotProps) {
  if (!modelSlotOf(id).available) return children;
  return (
    <Suspense fallback={children}>
      <LoadedModel id={id}>{children}</LoadedModel>
    </Suspense>
  );
}
