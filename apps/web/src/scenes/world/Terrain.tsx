import { useFrame } from '@react-three/fiber';
import { useRapier } from '@react-three/rapier';
import { useEffect, useMemo } from 'react';

import { useWorldStore } from '../../state/world-store.ts';
import { QUALITY_PRESETS } from '../../systems/quality.ts';
import type { ScatterKind } from '../../systems/terrain/scatter.ts';
import { VERTEX_COLOR_MATERIAL } from '../shared/materials.ts';
import { LOD_CAMERA } from './instancing.ts';
import { buildScatterGeometries } from './prop-geometries.ts';
import { ScatterField, type KindModel } from './scatter-field.ts';
import { useSlotMesh, type SlotMesh } from './slot-mesh.ts';
import { TerrainStreamer } from './terrain-streamer.ts';

/** The models of the scattered kinds: the asset when its file exists, else the placeholder. */
function useScatterModels(): Readonly<Record<ScatterKind, KindModel>> {
  const placeholders = useMemo(buildScatterGeometries, []);
  useEffect(
    () => () => {
      for (const levels of Object.values(placeholders)) {
        levels.near.dispose();
        levels.far?.dispose();
      }
    },
    [placeholders],
  );
  const broadleaf = useSlotMesh('tree-broadleaf');
  const conifer = useSlotMesh('tree-conifer');
  const palm = useSlotMesh('tree-palm');
  const bush = useSlotMesh('bush');
  const rockSmall = useSlotMesh('rock-small');
  const rockLarge = useSlotMesh('rock-large');
  return useMemo(() => {
    const pick = (kind: ScatterKind, asset: SlotMesh | undefined): KindModel => {
      const placeholder = placeholders[kind];
      return asset === undefined
        ? { near: placeholder.near, far: placeholder.far, material: VERTEX_COLOR_MATERIAL }
        : // The asset is the near level; distant trees keep the cheap placeholder level.
          { near: asset.geometry, far: placeholder.far, material: asset.material };
    };
    return {
      broadleaf: pick('broadleaf', broadleaf),
      conifer: pick('conifer', conifer),
      palm: pick('palm', palm),
      bush: pick('bush', bush),
      rockSmall: pick('rockSmall', rockSmall),
      rockLarge: pick('rockLarge', rockLarge),
    };
  }, [placeholders, broadleaf, conifer, palm, bush, rockSmall, rockLarge]);
}

/**
 * The ground of the region (Task 1): terrain chunks streamed around the camera with their
 * heightfield colliders, and the trees, bushes, and rocks scattered on them. The radius, the
 * level of detail distances, and the prop density follow the quality preset the world renders
 * at now; nothing here sets React state per frame (ADR 0003).
 */
export function Terrain() {
  const { world, rapier } = useRapier();
  const streamer = useMemo(
    () => new TerrainStreamer(world, rapier, VERTEX_COLOR_MATERIAL),
    [world, rapier],
  );
  useEffect(
    () => () => {
      streamer.dispose();
    },
    [streamer],
  );
  const models = useScatterModels();
  const field = useMemo(() => new ScatterField(models), [models]);
  useEffect(
    () => () => {
      field.dispose();
    },
    [field],
  );

  useFrame(({ camera }) => {
    const preset = QUALITY_PRESETS[useWorldStore.getState().quality];
    const { x, z } = camera.position;
    LOD_CAMERA.value.set(x, z);
    streamer.update(x, z, preset.loadRadius);
    field.update(() => streamer.visibleChunks(), streamer.version, x, z, preset);
  });

  return (
    <>
      <primitive object={streamer.group} />
      <primitive object={field.group} />
    </>
  );
}
