import { Vec3 } from 'playcanvas';
import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from 'react';

import { useImpostor, type LoadedImpostor } from '../../assets/impostors.ts';
import { useEngine, useFrame } from '../../engine/host/engine-context.ts';
import { usePhysics } from '../../engine/physics/physics-context.ts';
import { SharedMaterial } from '../../engine/scene/shared-material.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { QUALITY_PRESETS } from '../../systems/quality.ts';
import type { ScatterKind } from '../../systems/terrain/scatter.ts';
import { VERTEX_COLOR_MATERIAL } from '../shared/materials.ts';
import { registerWetSurface } from '../sky/wet-surfaces.ts';
import { useAttached } from './attached-entity.ts';
import { createHoledMaterial } from './ground-holes.ts';
import { setImpostorTime } from './impostor/impostor-material.ts';
import { setLodCamera } from './instancing.ts';
import { SCATTER_MESHES } from './prop-geometries.ts';
import { ScatterField, type KindModel } from './scatter-field.ts';
import { ScatterSolids } from './scatter-solids.ts';
import { useSlotMesh, type SlotMesh } from './slot-mesh.ts';
import { TerrainStreamer } from './terrain-streamer.ts';

/**
 * The material of the terrain chunks: vertex colors, and no ground where a location or a
 * channel draws its own (the ground holes). One per graphics device (`SharedMaterial`).
 */
const TERRAIN_MATERIAL = new SharedMaterial('terrain', (device) => {
  const material = createHoledMaterial(VERTEX_COLOR_MATERIAL.get(device));
  // The ground darkens and shines in the rain (`scenes/sky/wet-surfaces.ts`).
  registerWetSurface(material, 'ground');
  return material;
});

/**
 * The models of the scattered kinds: the asset when its file exists, else the placeholder, and
 * the baked impostor of each tree for the far band.
 */
function useScatterModels(): Readonly<Record<ScatterKind, KindModel>> {
  const { app } = useEngine();
  const broadleaf = useSlotMesh('tree-broadleaf');
  const conifer = useSlotMesh('tree-conifer');
  const palm = useSlotMesh('tree-palm');
  const bush = useSlotMesh('bush');
  const rockSmall = useSlotMesh('rock-small');
  const rockLarge = useSlotMesh('rock-large');
  const broadleafFar = useImpostor('tree-broadleaf');
  const coniferFar = useImpostor('tree-conifer');
  const palmFar = useImpostor('tree-palm');
  return useMemo(() => {
    const device = app.graphicsDevice;
    // The asset's levels near the camera; beyond them thousands of distant trees stand in view,
    // too many for any level of an asset: each is a picture of its model (the impostor).
    const pick = (
      kind: ScatterKind,
      asset: SlotMesh | undefined,
      impostor?: LoadedImpostor,
    ): KindModel => ({
      levels: asset?.levels ?? [],
      material: asset?.material,
      placeholder: SCATTER_MESHES[kind].get(device),
      placeholderMaterial: VERTEX_COLOR_MATERIAL.get(device),
      impostor,
    });
    return {
      broadleaf: pick('broadleaf', broadleaf, broadleafFar),
      conifer: pick('conifer', conifer, coniferFar),
      palm: pick('palm', palm, palmFar),
      bush: pick('bush', bush),
      rockSmall: pick('rockSmall', rockSmall),
      rockLarge: pick('rockLarge', rockLarge),
    };
  }, [
    app,
    broadleaf,
    conifer,
    palm,
    bush,
    rockSmall,
    rockLarge,
    broadleafFar,
    coniferFar,
    palmFar,
  ]);
}

// Scratch vector of the frame loop: one terrain exists.
const CAMERA = new Vec3();

/**
 * The trees, bushes, and rocks: the field is built once the models of the scattered kinds have
 * loaded, and handed to the terrain's frame loop through `field`.
 */
function Scatter({
  field,
  solids,
}: {
  readonly field: RefObject<ScatterField | null>;
  readonly solids: ScatterSolids;
}) {
  const { app } = useEngine();
  const models = useScatterModels();
  const built = useMemo(() => new ScatterField(app, models), [app, models]);
  useAttached(built);
  // The trees and rocks near the player and the vehicle collide with the shape of what is drawn.
  useLayoutEffect(() => {
    solids.setModels(models);
  }, [solids, models]);
  useLayoutEffect(() => {
    field.current = built;
    return () => {
      if (field.current === built) field.current = null;
    };
  }, [field, built]);
  return null;
}

/**
 * The ground of the region (Task 1): terrain chunks streamed around the camera with their
 * heightfield colliders, and the trees, bushes, and rocks scattered on them. The chunks do not
 * draw inside the ground holes of the locations and channels. The radius, the level of detail
 * distances, and the prop density follow the quality preset the world renders at now; nothing
 * here sets React state per frame (ADR 0003).
 *
 * The scatter waits for its models behind a boundary of its own, so the ground stays drawn (and
 * collides) while they load.
 */
export function Terrain() {
  const { app } = useEngine();
  const physics = usePhysics();
  // The streamer builds its entities lazily and drops them on dispose: StrictMode's second
  // mount, and any remount, starts it over at the next frame.
  const streamer = useMemo(
    () => new TerrainStreamer(app, physics, TERRAIN_MATERIAL.get(app.graphicsDevice)),
    [app, physics],
  );
  useAttached(streamer);
  const field = useRef<ScatterField | null>(null);
  const solids = useMemo(() => new ScatterSolids(physics), [physics]);
  useEffect(
    () => () => {
      solids.dispose();
    },
    [solids],
  );

  useFrame(({ camera, elapsed }) => {
    const preset = QUALITY_PRESETS[useWorldStore.getState().quality];
    CAMERA.copy(camera.getPosition());
    const { x, z } = CAMERA;
    setLodCamera(x, z);
    setImpostorTime(elapsed);
    streamer.update(x, z, preset.loadRadius);
    field.current?.update(() => streamer.visibleChunks(), streamer.version, x, z, preset);
    solids.update(() => streamer.visibleChunks(), streamer.version, preset.propDensity, elapsed);
  });

  return (
    <Suspense fallback={null}>
      <Scatter field={field} solids={solids} />
    </Suspense>
  );
}
