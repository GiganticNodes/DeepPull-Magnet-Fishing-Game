import { useParent } from '@playcanvas/react/hooks';
import type { GraphicsDevice, Material, Mesh } from 'playcanvas';
import { Suspense, useLayoutEffect, useMemo, useRef } from 'react';

import { modelSlotOf } from '../../assets/manifest.ts';
import { useEngine, useFrame } from '../../engine/host/engine-context.ts';
import { MeshEntity } from '../../engine/scene/Group.tsx';
import { InstanceBatch } from '../../engine/scene/instance-batch.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { foliageField, plantsOf } from '../../systems/foliage/foliage-field.ts';
import { SLOT_FOLIAGE, type FoliageKind } from '../../systems/foliage/foliage-kinds.ts';
import {
  LOT_REFRESH_METERS,
  LOT_REFRESH_RADIANS,
  lotInView,
  lotLevelAt,
  lotLevelBounds,
  lotLevelCasts,
  lotViewOf,
  lotViewTurn,
  type LotView,
} from '../../systems/placement/lot-levels.ts';
import {
  LOT_MODELS,
  LOT_MODEL_BOXES,
  roadsideLots,
  roadsidePieces,
  type LotModelId,
  type LotPiece,
} from '../../systems/placement/roadside-lots.ts';
import { QUALITY_PRESETS, type QualityPreset } from '../../systems/quality.ts';
import { WET_PAVING_MATERIAL } from '../sky/wet-surfaces.ts';
import { mergeParts } from '../town/kit.ts';
import { foliageMaterial, plantShapeOf } from './foliage-bend.ts';
import { lotPavingParts } from './roadside-paving.ts';
import { useSlotMesh, type SlotMesh } from './slot-mesh.ts';

/** The batches of one model: one per level of detail, refilled as the camera moves. */
interface ModelBatches {
  readonly batches: readonly InstanceBatch[];
  preset: QualityPreset | undefined;
  view: LotView | undefined;
}

/** How far a model reaches from its origin, for the view test: its footprint or half its height. */
function reachOf(model: LotModelId): number {
  const box = LOT_MODEL_BOXES[model];
  const across = Math.max(-box.minX, box.maxX, -box.minZ, box.maxZ) * Math.SQRT2;
  return Math.max(across, box.height / 2);
}

/**
 * Sorts every copy of a model in view into the batch of its level by its distance from the
 * camera.
 */
function fill(
  state: ModelBatches,
  model: LotModelId,
  pieces: readonly LotPiece[],
  preset: QualityPreset,
  view: LotView,
): void {
  const bounds = lotLevelBounds(LOT_MODEL_BOXES[model].kind, preset, state.batches.length);
  const reach = reachOf(model);
  for (const batch of state.batches) batch.begin();
  for (const piece of pieces) {
    if (!lotInView(view, piece.x, piece.z, reach * piece.scale)) continue;
    const level = lotLevelAt(Math.hypot(piece.x - view.x, piece.z - view.z), bounds);
    const batch = level < 0 ? undefined : state.batches[level];
    batch?.push(piece.x, piece.y, piece.z, piece.heading, piece.scale, piece.scale, piece.scale);
  }
  for (const batch of state.batches) batch.end();
  state.preset = preset;
  state.view = view;
}

/** The kind of soft plant a model of the lots is, or undefined for anything solid. */
function foliageKindOf(model: LotModelId): FoliageKind | undefined {
  return model in SLOT_FOLIAGE ? SLOT_FOLIAGE[model as keyof typeof SLOT_FOLIAGE] : undefined;
}

/** The material a level draws with: a bending copy for a soft plant. */
function lotMaterial(
  device: GraphicsDevice,
  material: Material,
  plant: FoliageKind | undefined,
  mesh: Mesh,
): Material {
  return plant === undefined
    ? material
    : foliageMaterial(device, material, plant, plantShapeOf(mesh.aabb));
}

/** The copies of a soft plant of the lots, for the foliage field. */
function lotPlants(model: LotModelId, pieces: readonly LotPiece[], kind: FoliageKind) {
  const box = LOT_MODEL_BOXES[model];
  const radius = Math.max(-box.minX, box.maxX, -box.minZ, box.maxZ);
  return plantsOf(
    pieces.map((piece) => ({
      x: piece.x,
      y: piece.y,
      z: piece.z,
      radius: radius * piece.scale,
      height: box.height * piece.scale,
      kind,
    })),
  );
}

/** The copies of one model of the lots, drawn once its file has loaded. */
function ModelCopies({
  model,
  pieces,
}: {
  readonly model: LotModelId;
  readonly pieces: readonly LotPiece[];
}) {
  const slot: SlotMesh | undefined = useSlotMesh(model);
  const { app } = useEngine();
  const parent = useParent();
  const state = useRef<ModelBatches | undefined>(undefined);

  // Built in an effect, so StrictMode's second mount builds fresh batches.
  useLayoutEffect(() => {
    if (slot === undefined) return undefined;
    const kind = LOT_MODEL_BOXES[model].kind;
    // Bushes and hedges bend away from what pushes through them (`foliage-bend.ts`).
    const plant = foliageKindOf(model);
    const batches = slot.levels.map((mesh, level) =>
      InstanceBatch.of(app, mesh, lotMaterial(app.graphicsDevice, slot.material, plant, mesh), {
        name: `${model}:${level}`,
        cast: lotLevelCasts(kind, level),
        // Trees receive no shadows: their foliage would shade itself in stripes.
        receive: kind !== 'tree',
        cull: true,
      }),
    );
    for (const batch of batches) parent.addChild(batch.entity);
    state.current = { batches, preset: undefined, view: undefined };
    // The walk, the vehicle, and the leaf bursts find the bushes in the foliage field.
    const releasePlants =
      plant === undefined
        ? undefined
        : foliageField.set(`lots:${model}`, lotPlants(model, pieces, plant));
    return () => {
      state.current = undefined;
      releasePlants?.();
      for (const batch of batches) batch.dispose();
    };
  }, [app, parent, slot, model, pieces]);

  useFrame(({ app: frameApp, camera }) => {
    const current = state.current;
    const lens = camera.camera;
    if (current === undefined || lens === undefined) return;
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
    const last = current.view;
    if (
      preset === current.preset &&
      last !== undefined &&
      Math.hypot(view.x - last.x, view.z - last.z) < LOT_REFRESH_METERS &&
      lotViewTurn(view, last) < LOT_REFRESH_RADIANS &&
      Math.abs(view.halfAngle - last.halfAngle) < LOT_REFRESH_RADIANS
    ) {
      return;
    }
    fill(current, model, pieces, preset, view);
  });

  return null;
}

/**
 * The settlements along the roads (`systems/placement/roadside-lots.ts`): the houses, the fuel
 * stop, the parked cars, fences, hedges, garden trees, street lamps, stalls, and signs of every
 * lot, each model one instanced batch per level of detail, filled with the copies near enough to
 * be drawn at that level; and the driveways, footpaths, forecourts, and farmyards as one static
 * mesh. A model whose file is not shipped is left out, never faked: the lot generator only uses
 * shipped models. The colliders come from `RoadsideSolids`.
 */
export function RoadsideLots() {
  const byModel = useMemo(() => {
    const groups = new Map<LotModelId, LotPiece[]>();
    for (const piece of roadsidePieces()) {
      const list = groups.get(piece.model);
      if (list === undefined) groups.set(piece.model, [piece]);
      else list.push(piece);
    }
    return groups;
  }, []);
  const paving = useMemo(() => mergeParts(lotPavingParts(roadsideLots())), []);

  return (
    <>
      <MeshEntity name="lot-paving" mesh={paving} material={WET_PAVING_MATERIAL} receiveShadows />
      {LOT_MODELS.map((model) => {
        const pieces = byModel.get(model);
        if (pieces === undefined || !modelSlotOf(model).available) return null;
        return (
          <Suspense key={model} fallback={null}>
            <ModelCopies model={model} pieces={pieces} />
          </Suspense>
        );
      })}
    </>
  );
}
