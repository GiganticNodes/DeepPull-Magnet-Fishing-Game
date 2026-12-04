import { useFrame } from '@react-three/fiber';
import { useRapier } from '@react-three/rapier';
import { Suspense, use, useEffect, useMemo, type ReactNode } from 'react';
import { AnimationMixer, LoopRepeat, Vector3, type Group, type Object3D } from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';

import { ErrorBoundary } from '../../app/ErrorBoundary.tsx';
import { loadLocation, loadModel } from '../../assets/loaders.ts';
import { assetUrl, locationAvailable, type LocationSlug } from '../../assets/manifest.ts';
import { LevelSwitch, finestBounds, levelSwitches } from '../../assets/model-levels.ts';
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
import { openGroundHole } from '../world/ground-holes.ts';
import { buildLocation, idleStart, type AnimatedPlacement } from './location-build.ts';

interface LocationModels {
  readonly ground: GLTF | undefined;
  readonly models: ReadonlyMap<string, GLTF | undefined>;
}

const modelLoads = new Map<LocationSlug, Promise<LocationModels>>();

/** Loads the ground and every model a location places, once per visit. */
function loadLocationModels(data: LocationData): Promise<LocationModels> {
  let pending = modelLoads.get(data.location);
  if (pending === undefined) {
    const urls = [...new Set(data.placements.map((placement) => placement.model))];
    pending = Promise.all([
      loadModel(assetUrl(data.groundModel)),
      ...urls.map((url) => loadModel(assetUrl(url))),
    ]).then(([ground, ...models]) => ({
      ground,
      models: new Map(urls.map((url, index) => [url, models[index]])),
    }));
    modelLoads.set(data.location, pending);
  }
  return pending;
}

// Scratch vector of the frame loops.
const WORLD = new Vector3();

/**
 * An animal of the layout: its own skinned copy, idling, at one level of detail. It hangs under
 * the location's root, so it hides with the location, and while it is hidden its mixer and its
 * level of detail do not run.
 */
function Animal({
  placement,
  root,
}: {
  readonly placement: AnimatedPlacement;
  readonly root: Group;
}) {
  const reducedMotion = useReducedMotion();
  const model = useMemo(() => {
    const scene: Object3D = clone(placement.gltf.scene);
    scene.matrixAutoUpdate = false;
    scene.matrix.copy(placement.matrix);
    scene.matrixWorldNeedsUpdate = true;
    const mixer = new AnimationMixer(scene);
    const idle = placement.gltf.animations.find((clip) => clip.name === 'idle');
    if (idle !== undefined) {
      const action = mixer.clipAction(idle);
      action.setLoop(LoopRepeat, Infinity);
      action.time = idleStart(placement.index, idle.duration);
      action.play();
    }
    return { scene, mixer, levels: new LevelSwitch(scene), radius: finestBounds(scene).radius };
  }, [placement]);
  useEffect(
    () => () => {
      model.mixer.stopAllAction();
    },
    [model],
  );
  useFrame(({ camera }, delta) => {
    if (!root.visible) return;
    WORLD.setFromMatrixPosition(model.scene.matrixWorld);
    const { lodDistances } = QUALITY_PRESETS[useWorldStore.getState().quality];
    model.levels.update(
      camera.position.distanceTo(WORLD),
      levelSwitches(model.radius, lodDistances),
    );
    model.mixer.update(reducedMotion ? 0 : delta);
  });
  return <primitive object={model.scene} />;
}

function LoadedLocation({ slug, fallback }: { slug: LocationSlug; fallback: ReactNode }) {
  const data = use(loadLocation(slug));
  const { ground, models } = use(loadLocationModels(data));
  const { world, rapier } = useRapier();
  const built = useMemo(
    () => (ground === undefined ? undefined : buildLocation(data, ground, models)),
    [data, ground, models],
  );
  useEffect(
    () => () => {
      built?.dispose();
    },
    [built],
  );

  // The fixed colliders, the hole in the region terrain, and the entry in the location store.
  useEffect(() => {
    if (built === undefined) return;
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
  }, [built, world, rapier, slug]);

  useFrame(({ camera }) => {
    if (built === undefined) return;
    const preset = QUALITY_PRESETS[useWorldStore.getState().quality];
    const { lodDistances, loadRadius } = preset;
    const visible = locationVisible(camera.position, built.frame.origin, loadRadius);
    built.root.visible = visible;
    if (!visible) return;
    const { x, y, z } = camera.position;
    // The ground is one large model: its level follows the distance to its edge.
    const fromCenter = Math.hypot(x - built.frame.origin.x, z - built.frame.origin.z);
    built.ground.update(Math.max(0, fromCenter - LAKE_AREA_RADIUS_METERS), lodDistances);
    const cast = shadowCastDistance(preset);
    for (const batch of built.batches) batch.update(x, y, z, lodDistances, cast);
  });

  if (built === undefined) return fallback;
  return (
    <primitive object={built.root}>
      {built.animated.map((placement) => (
        <Animal key={placement.key} placement={placement} root={built.root} />
      ))}
    </primitive>
  );
}

/**
 * Asks for a location once the camera comes within reach of it (ADR 0003): until then it is
 * not loaded at all, and `children` stand in. A location asked for once stays loaded.
 */
function StreamedLocation({ slug, children }: LocationSceneProps) {
  const requested = useLocationStore((state) => state.requested[slug] === true);
  const center = useMemo(() => frameOfSlug(slug).origin, [slug]);
  useFrame(({ camera }) => {
    if (useLocationStore.getState().requested[slug] === true) return;
    const { loadRadius } = QUALITY_PRESETS[useWorldStore.getState().quality];
    // A rare event (once per location and visit): the only store write of this loop.
    if (shouldStreamIn(camera.position, center, loadRadius)) {
      useLocationStore.getState().request(slug);
    }
  });
  if (!requested) return children;
  return (
    <ErrorBoundary fallback={children}>
      <Suspense fallback={children}>
        <LoadedLocation slug={slug} fallback={children} />
      </Suspense>
    </ErrorBoundary>
  );
}

export interface LocationSceneProps {
  readonly slug: LocationSlug;
  /** What the region shows while the location is missing, far away, loading, or failed. */
  readonly children: ReactNode;
}

/**
 * A fishing location built in Blender (ADR 0008), in the world: its ground at the location's
 * frame, every placement of its layout instanced per asset type with distance levels of detail,
 * its animals idling, the water of its outline, and fixed colliders for the ground and the
 * structures. It streams in (ADR 0003): its files load once the camera comes within reach, and
 * once loaded it stays and is shown or hidden by distance. While it is mounted the region
 * terrain leaves a hole for it and the location store lists it. Without its files, before the
 * camera comes near, while they load, or when they fail, `children` stand in.
 */
export function LocationScene({ slug, children }: LocationSceneProps) {
  if (!locationAvailable(slug)) return children;
  return <StreamedLocation slug={slug}>{children}</StreamedLocation>;
}
