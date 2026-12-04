import { useParent } from '@playcanvas/react/hooks';
import { Vec3, type AppBase, type Entity } from 'playcanvas';
import { Suspense, use, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';

import { ErrorBoundary } from '../../app/ErrorBoundary.tsx';
import { loadLocation, loadModel, modelTracks, type LoadedModel } from '../../assets/loaders.ts';
import { assetUrl, locationAvailable, type LocationSlug } from '../../assets/manifest.ts';
import { LevelSwitch, finestBounds, levelSwitches } from '../../assets/model-levels.ts';
import { useEngine, useFrame } from '../../engine/host/engine-context.ts';
import { RAD_TO_DEG } from '../../engine/math/scalar.ts';
import { splitBlendPasses } from '../../engine/scene/blend-passes.ts';
import { usePhysics } from '../../engine/physics/physics-context.ts';
import { ModelAnimator } from '../../entities/characters/model-animator.ts';
import { useLocationStore, type MountedLocation } from '../../state/location-store.ts';
import { useWorldStore } from '../../state/world-store.ts';
import {
  frameOfSlug,
  locationDisc,
  type LocationData,
} from '../../systems/locations/location-data.ts';
import { locationVisible, shouldStreamIn } from '../../systems/locations/location-streaming.ts';
import { QUALITY_PRESETS, shadowCastDistance } from '../../systems/quality.ts';
import { useReducedMotion } from '../../systems/use-reduced-motion.ts';
import { LAKE_AREA_RADIUS_METERS } from '../../systems/world-layout.ts';
import { registerWetModel } from '../sky/wet-surfaces.ts';
import { openGroundHole } from '../world/ground-holes.ts';
import {
  buildLocation,
  idleStart,
  type AnimatedPlacement,
  type BuiltLocation,
} from './location-build.ts';
import { useLocationSolids } from './location-solids.ts';

interface LocationModels {
  readonly ground: LoadedModel | undefined;
  readonly models: ReadonlyMap<string, LoadedModel | undefined>;
}

/** Models live on the device of the application that loaded them: one load per application. */
const modelLoads = new WeakMap<AppBase, Map<LocationSlug, Promise<LocationModels>>>();

/** Loads the ground and every model a location places, once per visit and application. */
function loadLocationModels(app: AppBase, data: LocationData): Promise<LocationModels> {
  let loads = modelLoads.get(app);
  if (loads === undefined) {
    loads = new Map();
    modelLoads.set(app, loads);
  }
  let pending = loads.get(data.location);
  if (pending === undefined) {
    const urls = [...new Set(data.placements.map((placement) => placement.model))];
    pending = Promise.all([
      loadModel(app, assetUrl(data.groundModel)),
      ...urls.map((url) => loadModel(app, assetUrl(url))),
    ]).then(([ground, ...models]) => ({
      ground,
      models: new Map(urls.map((url, index) => [url, models[index]])),
    }));
    loads.set(data.location, pending);
  }
  return pending;
}

// Scratch vectors of the frame loops.
const WORLD = new Vec3();
const CAMERA = new Vec3();

/** One animal as placed: its entity tree, its idle, and its levels of detail. */
interface PlacedAnimal {
  readonly entity: Entity;
  readonly animator: ModelAnimator;
  readonly levels: LevelSwitch;
  readonly radius: number;
}

/**
 * An animal of the layout: its own skinned copy, idling, at one level of detail. It hangs under
 * the location's root, so it hides with the location, and while it is hidden its clips and its
 * level of detail do not run.
 */
function Animal({
  placement,
  root,
}: {
  readonly placement: AnimatedPlacement;
  readonly root: Entity;
}) {
  const reducedMotion = useReducedMotion();
  const [animal, setAnimal] = useState<PlacedAnimal | undefined>(undefined);

  useLayoutEffect(() => {
    const entity = placement.model.instantiateRenderEntity({
      castShadows: false,
      receiveShadows: false,
    });
    splitBlendPasses(entity);
    entity.setLocalPosition(placement.x, placement.y, placement.z);
    entity.setLocalEulerAngles(0, placement.yaw * RAD_TO_DEG, 0);
    entity.setLocalScale(placement.scale, placement.scale, placement.scale);
    root.addChild(entity);
    const animator = new ModelAnimator(entity, modelTracks(placement.model));
    const idleTrack = modelTracks(placement.model).find((track) => track.name === 'idle');
    if (idleTrack !== undefined) {
      animator.play('idle', { loop: true, time: idleStart(placement.index, idleTrack.duration) });
    }
    setAnimal({
      entity,
      animator,
      levels: new LevelSwitch(entity),
      radius: finestBounds(entity).radius,
    });
    return () => {
      setAnimal(undefined);
      animator.destroy();
      entity.destroy();
    };
  }, [placement, root]);

  useFrame(({ camera }, delta) => {
    if (animal === undefined || !root.enabled) return;
    WORLD.copy(animal.entity.getPosition());
    CAMERA.copy(camera.getPosition());
    const { lodDistances } = QUALITY_PRESETS[useWorldStore.getState().quality];
    animal.levels.update(CAMERA.distance(WORLD), levelSwitches(animal.radius, lodDistances));
    animal.animator.update(reducedMotion ? 0 : delta);
  });
  return null;
}

function LoadedLocation({ slug }: { readonly slug: LocationSlug }) {
  const { app } = useEngine();
  const parent = useParent();
  const physics = usePhysics();
  const data = use(loadLocation(slug, app));
  const { ground, models } = use(loadLocationModels(app, data));
  const [built, setBuilt] = useState<BuiltLocation | undefined>(undefined);

  // The entities of the location, made in an effect so StrictMode's second mount builds anew.
  useLayoutEffect(() => {
    if (ground === undefined) return undefined;
    const location = buildLocation(app, data, ground, models);
    parent.addChild(location.root);
    setBuilt(location);
    return () => {
      setBuilt(undefined);
      location.dispose();
    };
  }, [app, parent, data, ground, models]);

  // The ground darkens and shines in the rain (`scenes/sky/wet-surfaces.ts`).
  useLayoutEffect(() => (ground === undefined ? undefined : registerWetModel(ground)), [ground]);

  // The trees, rocks, and sign of the location stop the player and the vehicle.
  useLocationSolids(built, models);

  // The fixed colliders, the hole in the region terrain, and the entry in the location store.
  useLayoutEffect(() => {
    if (built === undefined) return;
    const { world, rapier } = physics;
    const colliders = built.colliders.map((mesh) =>
      world.createCollider(rapier.ColliderDesc.trimesh(mesh.vertices, mesh.indices)),
    );
    const mounted: MountedLocation = {
      data: built.data,
      frame: built.frame,
      stance: built.stance,
      approach: built.approach,
      colliders: new Set(colliders.map((collider) => collider.handle)),
    };
    const closeHole = openGroundHole(`location:${slug}`, {
      kind: 'disc',
      ...locationDisc(built.frame),
    });
    useLocationStore.getState().mount(slug, mounted);
    return () => {
      useLocationStore.getState().unmount(slug, mounted);
      closeHole();
      if (!physics.alive()) return;
      for (const collider of colliders) {
        try {
          // Rapier returns null for a handle it no longer knows, whatever its types say.
          const known = world.getCollider(collider.handle) as typeof collider | null;
          if (known !== null) world.removeCollider(collider, false);
        } catch {
          // The physics world is already gone, and its colliders with it.
        }
      }
    };
  }, [built, physics, slug]);

  useFrame(({ camera }) => {
    if (built === undefined) return;
    const preset = QUALITY_PRESETS[useWorldStore.getState().quality];
    const { lodDistances, loadRadius } = preset;
    const { x, y, z } = CAMERA.copy(camera.getPosition());
    const visible = locationVisible(CAMERA, built.frame.origin, loadRadius);
    built.root.enabled = visible;
    if (!visible) return;
    // The ground is one large model: its level follows the distance to its edge.
    const fromCenter = Math.hypot(x - built.frame.origin.x, z - built.frame.origin.z);
    built.ground.update(Math.max(0, fromCenter - LAKE_AREA_RADIUS_METERS), lodDistances);
    const cast = shadowCastDistance(preset);
    for (const batch of built.batches) batch.update(x, y, z, lodDistances, cast);
  });

  // Loaded but not built yet: nothing for one frame, never the region's stand-in.
  if (built === undefined) return null;
  return (
    <>
      {built.animated.map((placement) => (
        <Animal key={placement.key} placement={placement} root={built.root} />
      ))}
    </>
  );
}

/**
 * Asks for a location once the camera comes within reach of it (ADR 0003), or earlier when the
 * world asks for it (`scenes/world-start-set.ts`: the lake the player is at, a trip's
 * destination): until then it is not loaded at all, and `children` stand in beyond the fog.
 * While its files load nothing is drawn in its place. A location asked for once stays loaded.
 */
function StreamedLocation({ slug, children }: LocationSceneProps) {
  const requested = useLocationStore((state) => state.requested[slug] === true);
  const center = useMemo(() => frameOfSlug(slug).origin, [slug]);
  useFrame(({ camera }) => {
    if (useLocationStore.getState().requested[slug] === true) return;
    const { loadRadius } = QUALITY_PRESETS[useWorldStore.getState().quality];
    // A rare event (once per location and visit): the only store write of this loop.
    if (shouldStreamIn(CAMERA.copy(camera.getPosition()), center, loadRadius)) {
      useLocationStore.getState().request(slug);
    }
  });
  if (!requested) return children;
  return (
    <ErrorBoundary fallback={children}>
      <Suspense fallback={null}>
        <LoadedLocation slug={slug} />
      </Suspense>
    </ErrorBoundary>
  );
}

export interface LocationSceneProps {
  readonly slug: LocationSlug;
  /** What the region shows while the location is missing, not asked for yet, or failed. */
  readonly children: ReactNode;
}

/**
 * A fishing location built in Blender (ADR 0008), in the world: its ground at the location's
 * frame, every placement of its layout instanced per asset type with distance levels of detail,
 * its animals idling, the water of its outline, and fixed colliders for the ground and the
 * structures. It streams in (ADR 0003): its files load once the camera comes within reach, and
 * once loaded it stays and is shown or hidden by distance. While it is mounted the region
 * terrain leaves a hole for it and the location store lists it. Without its files, before it
 * is asked for (beyond the fog), or when they fail, `children` stand in; while its files load,
 * nothing does, so a stand-in never pops in front of the player.
 */
export function LocationScene({ slug, children }: LocationSceneProps) {
  if (!locationAvailable(slug)) return children;
  return <StreamedLocation slug={slug}>{children}</StreamedLocation>;
}
