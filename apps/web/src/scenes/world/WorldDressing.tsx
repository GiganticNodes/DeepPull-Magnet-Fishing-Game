import { LAKE_IDS } from '@deeppull/game-data';
import { useParent } from '@playcanvas/react/hooks';
import type { GraphicsDevice, Material, Mesh } from 'playcanvas';
import {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { useSlotModel } from '../../assets/loaders.ts';
import { lakeLocation, modelSlotOf } from '../../assets/manifest.ts';
import { useEngine, useFrame } from '../../engine/host/engine-context.ts';
import { liveColliders } from '../../engine/physics/live-collider.ts';
import { usePhysics } from '../../engine/physics/physics-context.ts';
import { InstanceBatch } from '../../engine/scene/instance-batch.ts';
import { useLocationStore, type MountedLocation } from '../../state/location-store.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { foliageField, plantsOf } from '../../systems/foliage/foliage-field.ts';
import { SLOT_FOLIAGE, type FoliageKind } from '../../systems/foliage/foliage-kinds.ts';
import {
  DRESSING_BOXES,
  DRESSING_MODELS,
  dressingLevelBounds,
  dressingLevelCasts,
  type DressingModelId,
} from '../../systems/placement/dressing-models.ts';
import { worldDressing } from '../../systems/placement/dressing.ts';
import {
  lakeDressingPoses,
  standOnGround,
  type LakeDressingPiece,
} from '../../systems/placement/lake-dressing.ts';
import {
  LOT_REFRESH_METERS,
  LOT_REFRESH_RADIANS,
  lotInView,
  lotLevelAt,
  lotViewOf,
  lotViewTurn,
  type LotView,
} from '../../systems/placement/lot-levels.ts';
import { groundUnder } from '../../systems/player/walk-ground.ts';
import { QUALITY_PRESETS, type QualityPreset } from '../../systems/quality.ts';
import { dressingSolids, type DressingCopy } from './dressing-solids.ts';
import { useDressingToggle } from './dressing-toggle.ts';
import { FarFade, reportFarCopies } from './impostor/building-far.ts';
import { SignpostLabels } from './SignpostLabels.tsx';
import { foliageMaterial, plantShapeOf } from './foliage-bend.ts';
import { useSlotMesh, type SlotMesh } from './slot-mesh.ts';
import { modelGeometry } from './solid-colliders.ts';
import { StaticSolids, type PlacedSolid } from './static-solids.ts';

/** The batches of one model: one per level of detail, refilled as the camera moves. */
interface ModelBatches {
  readonly batches: readonly InstanceBatch[];
  /** A landmark's coarsest level fading out into its impostor (`BuildingImpostors`). */
  readonly far: FarFade | undefined;
  preset: QualityPreset | undefined;
  view: LotView | undefined;
}

/** How far a model reaches from its origin, for the view test: its footprint or half its height. */
function reachOf(model: DressingModelId): number {
  const box = DRESSING_BOXES[model];
  const across = Math.max(-box.minX, box.maxX, -box.minZ, box.maxZ) * Math.SQRT2;
  return Math.max(across, box.height / 2);
}

/** Sorts every copy of a model in view into the batch of its level by its camera distance. */
function fill(
  state: ModelBatches,
  model: DressingModelId,
  copies: readonly DressingCopy[],
  preset: QualityPreset,
  view: LotView,
): void {
  const levelBounds = dressingLevelBounds(DRESSING_BOXES[model].kind, preset, state.batches.length);
  const bounds = state.far?.bounds(levelBounds, preset) ?? levelBounds;
  const reach = reachOf(model);
  for (const batch of state.batches) batch.begin();
  for (const copy of copies) {
    if (!lotInView(view, copy.x, copy.z, reach * copy.scale)) continue;
    const level = lotLevelAt(Math.hypot(copy.x - view.x, copy.z - view.z), bounds);
    const batch = level < 0 ? undefined : state.batches[level];
    batch?.push(copy.x, copy.y, copy.z, copy.heading, copy.scale, copy.scale, copy.scale);
  }
  for (const batch of state.batches) batch.end();
  state.preset = preset;
  state.view = view;
}

/** The kind of soft plant a dressing model is, or undefined for anything solid. */
function foliageKindOf(model: DressingModelId): FoliageKind | undefined {
  return model in SLOT_FOLIAGE ? SLOT_FOLIAGE[model as keyof typeof SLOT_FOLIAGE] : undefined;
}

/** The material a level draws with: a bending copy for a soft plant. */
function levelMaterial(
  device: GraphicsDevice,
  material: Material,
  plant: FoliageKind | undefined,
  mesh: Mesh,
): Material {
  return plant === undefined
    ? material
    : foliageMaterial(device, material, plant, plantShapeOf(mesh.aabb));
}

type Report = (model: DressingModelId, items: readonly PlacedSolid[]) => void;

/**
 * The copies of one dressing model, drawn once its file has loaded: one instanced batch per
 * level, holding the copies in view near enough for that level. Reports their colliders.
 */
function ModelCopies({
  model,
  copies,
  onSolids,
}: {
  readonly model: DressingModelId;
  readonly copies: readonly DressingCopy[];
  readonly onSolids: Report;
}) {
  const slot: SlotMesh | undefined = useSlotMesh(model);
  const loaded = useSlotModel(model);
  const { app } = useEngine();
  const parent = useParent();
  const state = useRef<ModelBatches | undefined>(undefined);

  // Built in an effect, so StrictMode's second mount builds fresh batches.
  useLayoutEffect(() => {
    if (slot === undefined) return undefined;
    const kind = DRESSING_BOXES[model].kind;
    // Bushes bend away from what pushes through them (`foliage-bend.ts`).
    const plant = foliageKindOf(model);
    const materials = slot.levels.map((mesh) =>
      levelMaterial(app.graphicsDevice, slot.material, plant, mesh),
    );
    // A landmark with an impostor fades its coarsest level out into it far away, where the far
    // batches draw its reported copies.
    const preset = QUALITY_PRESETS[useWorldStore.getState().quality];
    const far =
      kind === 'landmark' ? FarFade.of(app.graphicsDevice, model, materials, preset) : undefined;
    const withdraw = far === undefined ? undefined : reportFarCopies('dressing', model, copies);
    const batches = slot.levels.map((mesh, level) =>
      InstanceBatch.of(app, mesh, far?.materials[level] ?? materials[level] ?? slot.material, {
        name: `dressing:${model}:${level}`,
        cast: dressingLevelCasts(kind, level),
        receive: true,
        cull: true,
      }),
    );
    for (const batch of batches) parent.addChild(batch.entity);
    state.current = { batches, far, preset: undefined, view: undefined };
    // The walk, the vehicle, and the leaf bursts find the bushes in the foliage field.
    let releasePlants: (() => void) | undefined;
    if (plant !== undefined) {
      const box = DRESSING_BOXES[model];
      const radius = Math.max(-box.minX, box.maxX, -box.minZ, box.maxZ);
      releasePlants = foliageField.set(
        `dressing:${model}`,
        plantsOf(
          copies.map((copy) => ({
            x: copy.x,
            y: copy.y,
            z: copy.z,
            radius: radius * copy.scale,
            height: box.height * copy.scale,
            kind: plant,
          })),
        ),
      );
    }
    return () => {
      state.current = undefined;
      releasePlants?.();
      for (const batch of batches) batch.dispose();
      withdraw?.();
      far?.dispose();
    };
  }, [app, parent, slot, model, copies]);

  const solids = useMemo(
    () =>
      loaded === undefined
        ? []
        : dressingSolids('dressing', model, copies, loaded, () => modelGeometry(loaded)),
    [loaded, model, copies],
  );
  useEffect(() => {
    onSolids(model, solids);
    return () => {
      onSolids(model, []);
    };
  }, [solids, model, onSolids]);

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
    fill(current, model, copies, preset, view);
  });

  return null;
}

/** How many frames a mounted location's ground is asked for before its dressing settles. */
const GROUND_TRIES = 30;
/** The rays onto a location's ground start this high and reach this far down, in meters. */
const RAY_TOP = 60;
const RAY_REACH = 120;

interface PendingLake {
  readonly location: MountedLocation;
  tries: number;
}

/**
 * The dressing of the lakes whose locations are mounted, each piece standing on the location's
 * ground (rays onto its colliders): a few frames after the location's colliders join the world,
 * once every piece found its ground or the tries ran out.
 */
function useLakePieces(): readonly LakeDressingPiece[] {
  const physics = usePhysics();
  const loaded = useLocationStore((store) => store.loaded);
  const [resolved, setResolved] = useState<
    ReadonlyMap<MountedLocation, readonly LakeDressingPiece[]>
  >(() => new Map());
  const pending = useRef(new Map<MountedLocation, PendingLake>());

  // The mounted lakes: new ones wait for their ground, gone ones leave.
  useEffect(() => {
    const mounted = new Set<MountedLocation>();
    for (const lakeId of LAKE_IDS) {
      const location = loaded[lakeLocation(lakeId)];
      if (location === undefined) continue;
      mounted.add(location);
      if (!pending.current.has(location)) pending.current.set(location, { location, tries: 0 });
    }
    for (const location of pending.current.keys()) {
      if (!mounted.has(location)) pending.current.delete(location);
    }
    setResolved((previous) => {
      if ([...previous.keys()].every((location) => mounted.has(location))) return previous;
      return new Map([...previous].filter(([location]) => mounted.has(location)));
    });
  }, [loaded]);

  useFrame(() => {
    if (pending.current.size === 0 || !physics.alive()) return;
    for (const entry of pending.current.values()) {
      const lakeId = entry.location.data.lakeId;
      if (lakeId === null) {
        pending.current.delete(entry.location);
        continue;
      }
      // The colliders join the scene queries at the next step: never ask in the mount's frame.
      entry.tries += 1;
      if (entry.tries < 2) continue;
      const poses = lakeDressingPoses(lakeId);
      const colliders = entry.location.colliders;
      // Rapier's queries still hit disabled bodies: only this location's live colliders count.
      const live = liveColliders(physics.world);
      const pieces = standOnGround(poses, (x, z) =>
        groundUnder(
          physics.rapier,
          physics.world,
          x,
          z,
          RAY_TOP,
          RAY_REACH,
          (collider) => colliders.has(collider.handle) && live(collider),
        ),
      );
      if (pieces.length < poses.length && entry.tries < GROUND_TRIES) continue;
      pending.current.delete(entry.location);
      setResolved((previous) => new Map([...previous, [entry.location, pieces]]));
    }
  });

  return useMemo(() => [...resolved.values()].flat(), [resolved]);
}

/**
 * The dressing of the world (`systems/placement/dressing.ts`, `lake-dressing.ts`): the junctions'
 * signposts with the names on their arms (`SignpostLabels`); Town's market row, planters,
 * benches, and car park; the clutter of the lots' yards; the picnic
 * spots, viewpoints, campsites, outcrops, rubble, paddocks, and farm stands of the roadsides; and
 * the lake shores' canoes, campsites, benches, the Forest Lake waterfall, the City River
 * lighthouse, and the quarry's rock crusher and rail siding, which stand on a lake's ground once
 * its location is mounted. Each model is one instanced batch per level of detail, culled to the
 * view and by distance (clutter at about 45 m on medium); the colliders of the copies near the
 * player and the vehicle exist (`StaticSolids`). Mounted in the region, inside the physics world.
 */
export function WorldDressing() {
  const shown = useDressingToggle((toggle) => toggle.shown);
  const physics = usePhysics();
  const solids = useMemo(() => new StaticSolids(physics), [physics]);
  useEffect(
    () => () => {
      solids.dispose();
    },
    [solids],
  );
  const lakePieces = useLakePieces();
  const byModel = useMemo(() => {
    const groups = new Map<DressingModelId, DressingCopy[]>();
    for (const piece of [...worldDressing(), ...lakePieces]) {
      const list = groups.get(piece.model);
      if (list === undefined) groups.set(piece.model, [piece]);
      else list.push(piece);
    }
    return groups;
  }, [lakePieces]);
  const [reported, setReported] = useState<ReadonlyMap<DressingModelId, readonly PlacedSolid[]>>(
    () => new Map(),
  );
  const report = useCallback<Report>((model, items) => {
    setReported((previous) => {
      if (items.length === 0 && !previous.has(model)) return previous;
      const next = new Map(previous);
      if (items.length === 0) next.delete(model);
      else next.set(model, items);
      return next;
    });
  }, []);
  useEffect(() => {
    solids.setItems([...reported.values()].flat());
  }, [solids, reported]);
  useFrame(({ elapsed }) => {
    solids.update(elapsed);
  });

  if (!shown) return null;
  return (
    <>
      {DRESSING_MODELS.map((model) => {
        const copies = byModel.get(model);
        if (copies === undefined || !modelSlotOf(model).available) return null;
        return (
          <Suspense key={model} fallback={null}>
            <ModelCopies model={model} copies={copies} onSolids={report} />
          </Suspense>
        );
      })}
      {modelSlotOf('sign-direction').available ? <SignpostLabels /> : null}
    </>
  );
}
