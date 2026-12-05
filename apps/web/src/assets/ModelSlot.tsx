import { useParent } from '@playcanvas/react/hooks';
import { Vec3, type Entity } from 'playcanvas';
import { Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

import { useEngine, useFrame } from '../engine/host/engine-context.ts';
import { splitBlendPasses } from '../engine/scene/blend-passes.ts';
import { shadowOnlyLayer } from '../engine/scene/shadow-layer.ts';
import { useWorldStore } from '../state/world-store.ts';
import { QUALITY_PRESETS } from '../systems/quality.ts';
import { useReducedMotion } from '../systems/use-reduced-motion.ts';
import { noteStandIn } from './fallback-report.ts';
import { modelTracks, useSlotModel } from './loaders.ts';
import { modelSlotOf, type ModelSlotId } from './manifest.ts';
import { LevelSwitch, finestBounds, levelSwitches } from './model-levels.ts';
import { ShadowProxy } from './shadow-proxy.ts';
import { SlotClips } from './slot-clips.ts';

/** Farther than this from the camera a model's clips hold their pose, in meters. */
const CLIP_METERS = 60;

export interface ModelSlotProps {
  readonly id: ModelSlotId;
  /**
   * Whether the model casts shadows. Off by default, as three's meshes were: the placements that
   * cast shadows say so.
   */
  readonly castShadows?: boolean;
  /** Whether the model receives shadows. Off by default, as three's meshes were. */
  readonly receiveShadows?: boolean;
  /**
   * With `castShadows`: beyond a few meters from the camera the shadow comes from the next
   * coarser level of detail (`shadow-proxy.ts`). For models without clips; off by default.
   */
  readonly coarseShadows?: boolean;
  /**
   * Scales the distances at which the model switches to its coarser levels (1 by default): the
   * ambient traffic, many copies at once, takes its coarser levels sooner.
   */
  readonly levelScale?: number;
  /**
   * Called with the clips of the placed model once it is placed (undefined for a model without
   * clips), and with undefined when the placement goes. A model with an `idle` clip idles on its
   * own; the caller picks other clips through the handle. The slot advances the clips.
   */
  readonly onClips?: (clips: SlotClips | undefined) => void;
  /**
   * Called with the root entity of the placed model once it is placed, for callers that move
   * named nodes of the model (a vehicle's wheels and door); the cleanup it returns runs before
   * the placement goes.
   */
  readonly onPlace?: (root: Entity) => (() => void) | undefined;
  /**
   * The primitive placeholder, shown only while the asset pipeline has shipped no file for the
   * slot (the stand-in check lists it, `fallback-report.ts`). Never shown while the file loads
   * or after it failed: the slot then draws nothing.
   */
  readonly children: ReactNode;
}

/** One placement of a loaded model: its entity tree and its levels of detail. */
interface Placement {
  readonly root: Entity;
  readonly levels: LevelSwitch;
  readonly radius: number;
  /** The clips of a skinned model, undefined when the file has none. */
  readonly clips: SlotClips | undefined;
  /** The coarser shadow of the model, when it has one. */
  readonly shadow: ShadowProxy | undefined;
}

// Scratch vectors of the level choice: frame callbacks run one at a time.
const MODEL = new Vec3();
const CAMERA = new Vec3();

function LoadedModel({
  id,
  castShadows = false,
  receiveShadows = false,
  coarseShadows = false,
  levelScale = 1,
  onClips,
  onPlace,
}: Omit<ModelSlotProps, 'children'>) {
  const model = useSlotModel(id);
  const parent = useParent();
  const { app } = useEngine();
  const reducedMotion = useReducedMotion();
  const [placement, setPlacement] = useState<Placement | undefined>(undefined);
  // The latest callback, so a new function each render never places the model again.
  const onClipsRef = useRef(onClips);
  useLayoutEffect(() => {
    onClipsRef.current = onClips;
  });
  const onPlaceRef = useRef(onPlace);
  useLayoutEffect(() => {
    onPlaceRef.current = onPlace;
  });

  // Each mount gets its own entity tree: one entity can only hang in one place of the scene. It
  // is made in an effect, not during render, so StrictMode's second mount builds a fresh one.
  useLayoutEffect(() => {
    if (model === undefined) {
      // The file failed to load: nothing is drawn, and the stand-in check lists the slot.
      noteStandIn(id, 'failed');
      return undefined;
    }
    const root = model.instantiateRenderEntity({ castShadows, receiveShadows });
    // Blended two sided parts (vehicle glass) draw back faces, then front faces, as in three.
    splitBlendPasses(root);
    parent.addChild(root);
    // Each placement idles from its own point of the loop, so copies never move as one.
    const tracks = modelTracks(model);
    const clips =
      tracks.length > 0 ? new SlotClips(root, tracks, { phase: Math.random() }) : undefined;
    const levels = new LevelSwitch(root);
    let shadow: ShadowProxy | undefined;
    if (castShadows && coarseShadows && clips === undefined && levels.count > 1) {
      // A second instance on the shadow only layer casts the coarser level's shadow.
      const proxy = model.instantiateRenderEntity({ castShadows: true, receiveShadows: false });
      const layer = shadowOnlyLayer(app).id;
      for (const render of proxy.findComponents('render')) {
        render.layers = [layer];
      }
      parent.addChild(proxy);
      shadow = new ShadowProxy(root, proxy);
    }
    setPlacement({ root, levels, radius: finestBounds(root).radius, clips, shadow });
    onClipsRef.current?.(clips);
    const unplace = onPlaceRef.current?.(root);
    return () => {
      unplace?.();
      onClipsRef.current?.(undefined);
      setPlacement(undefined);
      clips?.destroy();
      shadow?.destroy();
      root.destroy();
    };
  }, [id, model, parent, app, castShadows, receiveShadows, coarseShadows]);

  // One level of detail at a time, by the distance from the camera (ADR 0008).
  // The clips run while the model is near enough to be seen moving; with less motion asked
  // for, the figure holds still.
  useFrame(({ camera }, delta) => {
    if (placement === undefined) return;
    if (placement.levels.count === 0 && placement.clips === undefined) return;
    MODEL.copy(placement.root.getPosition());
    CAMERA.copy(camera.getPosition());
    const distance = CAMERA.distance(MODEL);
    if (placement.levels.count > 0) {
      const { lodDistances } = QUALITY_PRESETS[useWorldStore.getState().quality];
      placement.levels.update(distance / levelScale, levelSwitches(placement.radius, lodDistances));
      placement.shadow?.update(placement.levels.current, placement.levels.count, distance);
    }
    if (placement.clips !== undefined && distance < CLIP_METERS) {
      placement.clips.paused = reducedMotion;
      placement.clips.update(delta);
    }
  });

  return null;
}

/** The placeholder of a slot without a shipped file, noted for the stand-in check. */
function Unshipped({ id, children }: { readonly id: ModelSlotId; readonly children: ReactNode }) {
  useEffect(() => {
    noteStandIn(id, 'unshipped');
  }, [id]);
  return children;
}

/**
 * A model of the manifest under the parent entity (open world plan ruling 6). Use it for single
 * models; repeated props take the meshes of `modelLevels` into instancing. While its file loads
 * the slot draws nothing, never a primitive stand-in: the loading screen covers the start
 * (`systems/world-readiness.ts`), and a model streamed in later simply appears. Only a slot whose
 * file is not shipped draws its placeholder (`children`). A model with levels of detail shows
 * one level, chosen by its distance from the camera. A skinned model with clips plays them
 * (`SlotClips`): its `idle` from the moment it is placed, other clips as the caller asks through
 * `onClips`.
 */
export function ModelSlot({ id, children, ...shadows }: ModelSlotProps) {
  if (!modelSlotOf(id).available) return <Unshipped id={id}>{children}</Unshipped>;
  return (
    <Suspense fallback={null}>
      <LoadedModel id={id} {...shadows} />
    </Suspense>
  );
}
