import { useParent } from '@playcanvas/react/hooks';
import type { Material, StandardMaterial } from 'playcanvas';
import { Suspense, useLayoutEffect, useMemo, useRef } from 'react';

import { impostorSlotOf, modelSlotOf, type ModelSlotId } from '../../assets/manifest.ts';
import { setNightGlow } from '../../assets/night-glow.ts';
import { useImpostor, type LoadedImpostor } from '../../assets/impostors.ts';
import { useEngine, useFrame } from '../../engine/host/engine-context.ts';
import { InstanceBatch } from '../../engine/scene/instance-batch.ts';
import { useWorldStore } from '../../state/world-store.ts';
import {
  buildingCrossfade,
  holdsFar,
  holdsNear,
  buildingFarFrom,
  placedLevelAt,
} from '../../systems/placement/building-far.ts';
import {
  LOT_REFRESH_METERS,
  LOT_REFRESH_RADIANS,
  lotInView,
  lotViewOf,
  lotViewTurn,
  type LotView,
} from '../../systems/placement/lot-levels.ts';
import { QUALITY_PRESETS, type QualityPreset } from '../../systems/quality.ts';
import { SKY } from '../sky/sky-state.ts';
import {
  createFadeOutMaterial,
  reportedFarCopies,
  reportedFarVersion,
  setFadeOut,
  setFarReady,
  setVec2,
  type FarCopy,
} from './impostor/building-far.ts';
import {
  BUILDING_IMPOSTOR_MODELS,
  BUILDING_VIEW_EDGE,
  fixedBuildingCopies,
} from './impostor/building-copies.ts';
import { ImpostorBatch } from './impostor/impostor-batch.ts';
import { createImpostorMaterial, setImpostorGlow } from './impostor/impostor-material.ts';
import { useSlotMesh, type SlotMesh } from './slot-mesh.ts';

/**
 * The buildings far away (`systems/placement/building-far.ts`): every copy of a building model
 * with an impostor (Town's buildings, the lots' houses, garages, and fuel stop, and the lake
 * landmarks `WorldDressing` reports) is drawn beyond the crossfade as the picture baked from its
 * model, one instanced draw per model, the copies sorted on the processor whenever the camera
 * has moved or turned a little and kept to those in view. Over the crossfade the pictures fade in
 * through the screen door while the near levels fade out through the complementary one: the
 * lots' and the dressing's coarsest levels do that in their own batches (`FarFade`), and Town's
 * placed models hand over to batches here that draw the same level through the door
 * (`placedModelHidden` in `TownArea`). The pictures cast no shadow: they stand far beyond the
 * reach of the sun's shadow map (`shadowCastDistance`), where audit A's rule draws no casters.
 * Their baked window light, when a model has one, follows the street lamps' glow at night.
 */

/** How bright the baked windows of a lit building glow at full night. */
const WINDOW_GLOW_INTENSITY = 1.6;

/** The batches of one model's far drawing. */
interface FarState {
  readonly impostor: ImpostorBatch;
  readonly material: StandardMaterial;
  /** Town's copies in the crossfade, one batch per level of the model (none outside Town). */
  readonly fades: readonly InstanceBatch[];
  readonly fadeMaterials: readonly Material[];
  /** The finest level's radius, which sets the placed model's level switches. */
  readonly radius: number;
  preset: QualityPreset | undefined;
  view: LotView | undefined;
  version: number;
  /** Whether the far drawing was on at the last refill (`showFarBuildings`). */
  on: boolean;
}

/** How far a copy of an impostor's model reaches from its origin on the ground. */
function reachOf(impostor: LoadedImpostor): number {
  const { center, radius } = impostor.data;
  return radius + Math.hypot(center[0], center[2]);
}

function fill(
  state: FarState,
  impostor: LoadedImpostor,
  lots: readonly FarCopy[],
  town: readonly FarCopy[],
  reported: readonly FarCopy[],
  preset: QualityPreset,
  view: LotView,
  cameraY: number,
): void {
  const fade = buildingCrossfade(preset);
  const reach = reachOf(impostor);
  state.impostor.begin();
  for (const batch of state.fades) batch.begin();
  const far = (copy: FarCopy, distance: number) => {
    if (!holdsFar(preset, distance, reach * copy.scale)) return;
    state.impostor.push(copy.x, copy.y, copy.z, copy.heading, copy.scale, fade.from, fade.width, 0);
  };
  for (const list of [lots, reported]) {
    for (const copy of list) {
      if (!lotInView(view, copy.x, copy.z, reach * copy.scale)) continue;
      far(copy, Math.hypot(copy.x - view.x, copy.z - view.z));
    }
  }
  for (const copy of town) {
    if (!lotInView(view, copy.x, copy.z, reach * copy.scale)) continue;
    const distance = Math.hypot(copy.x - view.x, copy.z - view.z);
    far(copy, distance);
    // Town's placed model hands over to the same level here, from the crossfade's start on.
    if (distance < buildingFarFrom(preset) || !holdsNear(preset, distance)) continue;
    const spatial = Math.hypot(distance, cameraY - copy.y);
    const level = placedLevelAt(preset, state.radius, state.fades.length, spatial);
    state.fades[level]?.push(
      copy.x,
      copy.y,
      copy.z,
      copy.heading,
      copy.scale,
      copy.scale,
      copy.scale,
    );
  }
  state.impostor.end();
  for (const batch of state.fades) batch.end();
  if (state.preset !== preset) {
    for (const material of state.fadeMaterials) {
      setFadeOut(material, preset);
      setVec2(material, 'uBand', fade.from, 1e9);
    }
  }
  state.preset = preset;
  state.view = view;
}

interface ModelFarProps {
  readonly model: ModelSlotId;
  readonly lots: readonly FarCopy[];
  readonly town: readonly FarCopy[];
}

/** A model with copies in Town: its levels are needed for the hand over of its placed models. */
function TownModelFar(props: ModelFarProps) {
  const slot = useSlotMesh(props.model);
  return slot === undefined ? null : <ModelFar {...props} slot={slot} />;
}

function ModelFar({
  model,
  lots,
  town,
  slot,
}: ModelFarProps & {
  /** The model's levels, for Town's copies; undefined for a model only the lots or lakes hold. */
  readonly slot: SlotMesh | undefined;
}) {
  const impostor = useImpostor(model);
  const { app } = useEngine();
  const parent = useParent();
  const state = useRef<FarState | undefined>(undefined);

  // Built in an effect, so StrictMode's second mount builds fresh batches.
  useLayoutEffect(() => {
    if (impostor === undefined) return undefined;
    const device = app.graphicsDevice;
    const preset = QUALITY_PRESETS[useWorldStore.getState().quality];
    // Buildings stand still (no breeze) and blend their views only near the middle of a step.
    const material = createImpostorMaterial(device, impostor, {
      sway: 0,
      viewEdge: BUILDING_VIEW_EDGE,
    });
    const batch = new ImpostorBatch(app, material, `impostors:${model}`, 64);
    parent.addChild(batch.entity);
    const fadeMaterials =
      town.length === 0 || slot === undefined
        ? []
        : slot.levels.map(() =>
            createFadeOutMaterial(device, slot.material, preset, buildingCrossfade(preset).from),
          );
    const fades = (slot?.levels ?? []).flatMap((mesh, level) => {
      const fadeMaterial = fadeMaterials[level];
      if (fadeMaterial === undefined) return [];
      const fadeBatch = InstanceBatch.of(app, mesh, fadeMaterial, {
        name: `${model}:far:${level}`,
        cast: false,
        receive: true,
        cull: true,
        capacity: town.length,
      });
      parent.addChild(fadeBatch.entity);
      return [fadeBatch];
    });
    const radius = slot?.levels[0]?.aabb.halfExtents.length() ?? impostor.data.radius;
    state.current = {
      impostor: batch,
      material,
      fades,
      fadeMaterials,
      radius,
      preset: undefined,
      view: undefined,
      version: -1,
      on: true,
    };
    setFarReady(model, true);
    return () => {
      setFarReady(model, false);
      state.current = undefined;
      batch.dispose();
      material.destroy();
      for (const fadeBatch of fades) fadeBatch.dispose();
      for (const fadeMaterial of fadeMaterials) fadeMaterial.destroy();
    };
  }, [app, parent, impostor, slot, model, town]);

  useFrame(({ app: frameApp, camera }) => {
    const current = state.current;
    const lens = camera.camera;
    if (current === undefined || lens === undefined || impostor === undefined) return;
    if (!farShown) {
      // Switched off in development: the near models draw as they did before the impostors.
      if (current.on) {
        current.on = false;
        current.view = undefined;
        setFarReady(model, false);
        current.impostor.begin();
        current.impostor.end();
        for (const batch of current.fades) {
          batch.begin();
          batch.end();
        }
      }
      return;
    }
    if (!current.on) {
      current.on = true;
      setFarReady(model, true);
    }
    const preset = QUALITY_PRESETS[useWorldStore.getState().quality];
    const at = camera.getPosition();
    const forward = camera.forward;
    const device = frameApp.graphicsDevice;
    const aspect = device.height > 0 ? device.width / device.height : 1;
    // A horizontal field of view is already the angle across the screen.
    const view = lotViewOf(
      at.x,
      at.z,
      forward.x,
      forward.z,
      lens.fov,
      lens.horizontalFov ? 1 : aspect,
    );
    const version = reportedFarVersion();
    const last = current.view;
    if (
      preset === current.preset &&
      version === current.version &&
      last !== undefined &&
      Math.hypot(view.x - last.x, view.z - last.z) < LOT_REFRESH_METERS &&
      lotViewTurn(view, last) < LOT_REFRESH_RADIANS &&
      Math.abs(view.halfAngle - last.halfAngle) < LOT_REFRESH_RADIANS
    ) {
      return;
    }
    current.version = version;
    fill(current, impostor, lots, town, reportedFarCopies(model), preset, view, at.y);
  });

  return null;
}

/**
 * The night glow of the windows, once per frame: the impostors' baked windows and the models'
 * own night lights (`assets/night-glow.ts`) by the same number, so near and far match.
 */
function WindowGlow() {
  const { app } = useEngine();
  useFrame(() => {
    const glow = SKY.lampGlow * WINDOW_GLOW_INTENSITY;
    setImpostorGlow(glow);
    setNightGlow(app.graphicsDevice, glow);
  });
  useLayoutEffect(
    () => () => {
      setNightGlow(app.graphicsDevice, 0);
    },
    [app],
  );
  return null;
}

/** False while the far drawing is switched off in development (`deepPullFar.show(false)`). */
let farShown = true;

if (import.meta.env.DEV) {
  (window as unknown as { deepPullFar?: unknown }).deepPullFar = {
    /** Before and after checks: off draws every building as its model at every distance. */
    show(on: boolean) {
      farShown = on;
      return on;
    },
  };
}

/** Every building model with a baked impostor, drawn far away. Mounted in the region. */
export function BuildingImpostors() {
  const copies = useMemo(fixedBuildingCopies, []);
  return (
    <>
      <WindowGlow />
      {BUILDING_IMPOSTOR_MODELS.map((model) => {
        if (impostorSlotOf(model)?.available !== true || !modelSlotOf(model).available) {
          return null;
        }
        const lots = copies.get(model)?.lots ?? NONE;
        const town = copies.get(model)?.town ?? NONE;
        return (
          <Suspense key={model} fallback={null}>
            {town.length > 0 ? (
              <TownModelFar model={model} lots={lots} town={town} />
            ) : (
              <ModelFar model={model} lots={lots} town={town} slot={undefined} />
            )}
          </Suspense>
        );
      })}
    </>
  );
}

const NONE: readonly FarCopy[] = [];
