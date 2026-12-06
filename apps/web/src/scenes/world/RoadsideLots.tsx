import { useParent } from '@playcanvas/react/hooks';
import type { GraphicsDevice, Material, Mesh } from 'playcanvas';
import { Suspense, useLayoutEffect, useMemo, useRef } from 'react';

import { modelSlotOf } from '../../assets/manifest.ts';
import { useEngine, useFrame } from '../../engine/host/engine-context.ts';
import { MeshEntity } from '../../engine/scene/Group.tsx';
import { InstanceBatch } from '../../engine/scene/instance-batch.ts';
import { shadowOnlyLayer } from '../../engine/scene/shadow-layer.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { foliageField, plantsOf } from '../../systems/foliage/foliage-field.ts';
import { SLOT_FOLIAGE, type FoliageKind } from '../../systems/foliage/foliage-kinds.ts';
import {
  LOT_REFRESH_METERS,
  LOT_REFRESH_RADIANS,
  lotInView,
  lotLevelAt,
  lotLevelBounds,
  lotShadowLevel,
  lotViewOf,
  lotViewTurn,
  type LotView,
} from '../../systems/placement/lot-levels.ts';
import {
  LOT_MODELS,
  LOT_MODEL_BOXES,
  roadsideLots,
  roadsidePieces,
  townLampPieces,
  type LotModelId,
  type LotPiece,
} from '../../systems/placement/roadside-lots.ts';
import { QUALITY_PRESETS, shadowCastDistance, type QualityPreset } from '../../systems/quality.ts';
import {
  TREE_KINDS,
  registerTrees,
  treeKindOfSlot,
  treePlacements,
} from '../../systems/terrain/tree-sources.ts';
import { foliageMaterial, plantShapeOf } from './foliage-bend.ts';
import { FarFade } from './impostor/building-far.ts';
import { openGround } from './paving-exposure.ts';
import { attachPavingTextures, PAVING_MATERIALS } from './paving-material.ts';
import { buildPavingMeshes } from './paving-mesh.ts';
import { lotPaving } from './roadside-paving.ts';
import { useSlotMesh, type SlotMesh } from './slot-mesh.ts';

/** The batches of one model: one per level of detail, refilled as the camera moves. */
interface ModelBatches {
  readonly batches: readonly InstanceBatch[];
  /** The shadows, one batch per level on the shadow only layer (`lotShadowLevel`). */
  readonly shadows: readonly InstanceBatch[];
  /** A building's coarsest level fading out into its impostor (`BuildingImpostors`). */
  readonly far: FarFade | undefined;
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
  const kind = LOT_MODEL_BOXES[model].kind;
  const levels = state.batches.length;
  const levelBounds = lotLevelBounds(kind, preset, levels);
  const bounds = state.far?.bounds(levelBounds, preset) ?? levelBounds;
  const reach = reachOf(model);
  // A refill every few meters: the copies the shadow map reaches from wherever the camera moved.
  const cast = shadowCastDistance(preset) + LOT_REFRESH_METERS;
  for (const batch of state.batches) batch.begin();
  for (const batch of state.shadows) batch.begin();
  for (const piece of pieces) {
    if (!lotInView(view, piece.x, piece.z, reach * piece.scale)) continue;
    const distance = Math.hypot(piece.x - view.x, piece.z - view.z);
    const level = lotLevelAt(distance, bounds);
    const batch = level < 0 ? undefined : state.batches[level];
    const { x, y, z, heading, scale } = piece;
    batch?.push(x, y, z, heading, scale, scale, scale);
    const shadow = state.shadows[lotShadowLevel(kind, level, levels, distance, cast)];
    shadow?.push(x, y, z, heading, scale, scale, scale);
  }
  for (const batch of state.batches) batch.end();
  for (const batch of state.shadows) batch.end();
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
    const materials = slot.levels.map((mesh) =>
      lotMaterial(app.graphicsDevice, slot.material, plant, mesh),
    );
    // A building with an impostor fades its coarsest level out into it far away.
    const far =
      kind === 'building'
        ? FarFade.of(
            app.graphicsDevice,
            model,
            materials,
            QUALITY_PRESETS[useWorldStore.getState().quality],
          )
        : undefined;
    const batches = slot.levels.map((mesh, level) =>
      InstanceBatch.of(app, mesh, far?.materials[level] ?? materials[level] ?? slot.material, {
        name: `${model}:${level}`,
        cast: false,
        // Trees receive no shadows: their foliage would shade itself in stripes.
        receive: kind !== 'tree',
        cull: true,
      }),
    );
    // The shadows come from their own batches on the shadow only layer, filled with the copies
    // the shadow map reaches, a farther copy from a coarser level (`lotShadowLevel`).
    const shadowLayer = shadowOnlyLayer(app).id;
    const shadows = slot.levels.map((mesh, level) => {
      const batch = InstanceBatch.of(app, mesh, materials[level] ?? slot.material, {
        name: `${model}:shadow:${level}`,
        cast: true,
        receive: false,
        cull: true,
      });
      if (batch.entity.render) batch.entity.render.layers = [shadowLayer];
      return batch;
    });
    for (const batch of [...batches, ...shadows]) parent.addChild(batch.entity);
    state.current = { batches, shadows, far, preset: undefined, view: undefined };
    // The walk, the vehicle, and the leaf bursts find the bushes in the foliage field.
    const releasePlants =
      plant === undefined
        ? undefined
        : foliageField.set(`lots:${model}`, lotPlants(model, pieces, plant));
    return () => {
      state.current = undefined;
      releasePlants?.();
      for (const batch of [...batches, ...shadows]) batch.dispose();
      far?.dispose();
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
      current.far?.stale !== true &&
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
 * lot, and Town's own street lamps (the same ornate lamp), each model one instanced batch per level of detail, filled with the copies near enough to
 * be drawn at that level; and the driveways, footpaths, forecourts, and farmyards as one static
 * mesh. A model whose file is not shipped is left out, never faked: the lot generator only uses
 * shipped models. The colliders come from `RoadsideSolids`.
 */
export function RoadsideLots() {
  const byModel = useMemo(() => {
    const groups = new Map<LotModelId, LotPiece[]>();
    // Town's own street lamps are the lots' ornate lamp, drawn in the same batches.
    for (const piece of [...roadsidePieces(), ...townLampPieces()]) {
      const list = groups.get(piece.model);
      if (list === undefined) groups.set(piece.model, [piece]);
      else list.push(piece);
    }
    return groups;
  }, []);
  // The driveways, footpaths, forecourts, and farmyards, one draw per kind (`paving-mesh.ts`).
  const paving = useMemo(() => [...buildPavingMeshes(lotPaving(roadsideLots()), openGround)], []);
  const { app } = useEngine();
  useLayoutEffect(() => {
    attachPavingTextures(app);
  }, [app]);
  // The garden trees join the region's trees, which draw them with the same tiers, pictures,
  // and dissolves as the scattered ones (`scenes/world/tree-layer.ts`).
  useLayoutEffect(() => {
    const releases = TREE_KINDS.map((kind) => {
      const trees = [...byModel].flatMap(([model, pieces]) =>
        treeKindOfSlot(model) === kind ? pieces : [],
      );
      return registerTrees(`lots:${kind}`, kind, treePlacements(trees));
    });
    return () => {
      for (const release of releases) release();
    };
  }, [byModel]);

  return (
    <>
      {paving.map(([kind, mesh]) => (
        <MeshEntity
          key={kind}
          name={`lot-paving-${kind}`}
          mesh={mesh}
          material={PAVING_MATERIALS[kind]}
          receiveShadows
        />
      ))}
      {LOT_MODELS.map((model) => {
        const pieces = byModel.get(model);
        if (pieces === undefined || !modelSlotOf(model).available) return null;
        // Trees are drawn by the region's trees (above).
        if (treeKindOfSlot(model) !== undefined) return null;
        return (
          <Suspense key={model} fallback={null}>
            <ModelCopies model={model} pieces={pieces} />
          </Suspense>
        );
      })}
    </>
  );
}
