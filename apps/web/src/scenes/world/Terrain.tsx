import { StandardMaterial, Vec3, type AppBase } from 'playcanvas';
import { Suspense, use, useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from 'react';

import { loadImpostor } from '../../assets/impostors.ts';
import { loadModel } from '../../assets/loaders.ts';
import { assetUrl, modelSlotOf, type ModelSlotId } from '../../assets/manifest.ts';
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
import { bakedSlotMesh } from './slot-mesh.ts';
import { installTreeProbe } from './tree-probe.ts';
import { GrassField } from './grass-field.ts';
import {
  exposeGroundDebug,
  groundMacroTexture,
  loadGroundLayers,
  makeGroundMaterial,
} from './terrain-material.ts';
import { TerrainStreamer } from './terrain-streamer.ts';

/**
 * The material of the terrain chunks: the textured ground splat over the vertex tints
 * (`terrain-material.ts`), and no ground where a location or a channel draws its own (the
 * ground holes). One per graphics device (`SharedMaterial`).
 */
const TERRAIN_MATERIAL = new SharedMaterial('terrain', (device) => {
  const ground = new StandardMaterial();
  ground.name = 'terrain-ground';
  makeGroundMaterial(device, ground);
  const material = createHoledMaterial(ground);
  // The ground darkens and shines in the rain (`scenes/sky/wet-surfaces.ts`).
  registerWetSurface(material, 'ground');
  return material;
});

/** The model slot of each scattered kind, and whether its far band is a baked impostor. */
const SCATTER_SLOTS: Readonly<Record<ScatterKind, { slot: ModelSlotId; impostor: boolean }>> = {
  broadleaf: { slot: 'tree-broadleaf', impostor: true },
  conifer: { slot: 'tree-conifer', impostor: true },
  palm: { slot: 'tree-palm', impostor: true },
  bush: { slot: 'bush', impostor: false },
  rockSmall: { slot: 'rock-small', impostor: false },
  rockLarge: { slot: 'rock-large', impostor: false },
};

type ScatterModels = Readonly<Record<ScatterKind, KindModel>>;

const scatterLoads = new WeakMap<AppBase, Promise<ScatterModels>>();

/**
 * Loads the models of the scattered kinds once per application: the asset when its file exists,
 * else the placeholder, and the baked impostor of each tree for the far band. The asset's levels
 * stand near the camera; beyond them thousands of distant trees stand in view, too many for any
 * level of an asset: each is a picture of its model (the impostor).
 */
function loadScatterModels(app: AppBase): Promise<ScatterModels> {
  let pending = scatterLoads.get(app);
  if (pending === undefined) {
    const device = app.graphicsDevice;
    const kinds = Object.keys(SCATTER_SLOTS) as ScatterKind[];
    pending = Promise.all(
      kinds.map(async (kind): Promise<[ScatterKind, KindModel]> => {
        const { slot, impostor } = SCATTER_SLOTS[kind];
        const file = modelSlotOf(slot);
        const [model, far] = await Promise.all([
          file.available ? loadModel(app, assetUrl(file.path)) : undefined,
          impostor ? loadImpostor(app, slot) : undefined,
        ]);
        const asset = model === undefined ? undefined : bakedSlotMesh(device, model);
        return [
          kind,
          {
            levels: asset?.levels ?? [],
            material: asset?.material,
            placeholder: SCATTER_MESHES[kind].get(device),
            placeholderMaterial: VERTEX_COLOR_MATERIAL.get(device),
            impostor: far,
          },
        ];
      }),
    ).then((entries) => Object.fromEntries(entries) as Record<ScatterKind, KindModel>);
    scatterLoads.set(app, pending);
  }
  return pending;
}

/**
 * The models of the scattered kinds. One `use` of one promise after the only context read: a
 * component that suspends on a `use` between other hooks is replayed by React with a different
 * hook order (React's development warning about the order of Hooks in `Scatter`).
 */
function useScatterModels(): ScatterModels {
  const { app } = useEngine();
  return use(loadScatterModels(app));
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
  // `window.deepPullTrees` in development: the nearest trees, their bands and views.
  useEffect(
    () =>
      installTreeProbe({
        treesNear: (x, z, count) => built.treesNear(x, z, count, CAMERA.x, CAMERA.z),
        impostorOf: (kind) => built.impostorOf(kind)?.data,
        camera: () => [CAMERA.x, CAMERA.y, CAMERA.z],
        force: (tier) => {
          built.force(tier);
        },
        batches: () => built.treeBatches,
      }),
    [built],
  );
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
  // The scans of the ground splat stream in behind the loading screen.
  useEffect(() => {
    loadGroundLayers(app, TERRAIN_MATERIAL.get(app.graphicsDevice));
  }, [app]);
  // The grass blades near the camera (`grass-field.ts`).
  const grass = useMemo(() => new GrassField(app, groundMacroTexture(app.graphicsDevice)), [app]);
  useAttached(grass);
  useEffect(() => {
    exposeGroundDebug(TERRAIN_MATERIAL.get(app.graphicsDevice), grass);
  }, [app, grass]);
  const field = useRef<ScatterField | null>(null);
  const solids = useMemo(() => new ScatterSolids(physics), [physics]);
  useEffect(
    () => () => {
      solids.dispose();
    },
    [solids],
  );

  useFrame(({ camera, elapsed }) => {
    const quality = useWorldStore.getState().quality;
    const preset = QUALITY_PRESETS[quality];
    CAMERA.copy(camera.getPosition());
    const { x, z } = CAMERA;
    setLodCamera(x, z);
    setImpostorTime(elapsed);
    streamer.update(x, z, preset.loadRadius);
    field.current?.update(() => streamer.visibleChunks(), streamer.version, x, z, preset, elapsed);
    solids.update(() => streamer.visibleChunks(), streamer.version, preset.propDensity, elapsed);
    grass.update(camera, quality, () => streamer.visibleChunks(), streamer.version);
  });

  return (
    <Suspense fallback={null}>
      <Scatter field={field} solids={solids} />
    </Suspense>
  );
}
