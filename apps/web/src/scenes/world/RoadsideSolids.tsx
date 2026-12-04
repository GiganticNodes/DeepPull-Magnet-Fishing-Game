import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';

import { useSlotModel } from '../../assets/loaders.ts';
import { modelSlotOf } from '../../assets/manifest.ts';
import { useFrame } from '../../engine/host/engine-context.ts';
import { usePhysics } from '../../engine/physics/physics-context.ts';
import {
  LOT_MODELS,
  roadsidePieces,
  type LotModelId,
  type LotPiece,
} from '../../systems/placement/roadside-lots.ts';
import { lotPieceSolids } from './roadside-solids.ts';
import { modelGeometry } from './solid-colliders.ts';
import { StaticSolids, type PlacedSolid } from './static-solids.ts';

type Report = (model: LotModelId, items: readonly PlacedSolid[]) => void;

/** Measures one model of the lots once it has loaded and reports the colliders of its copies. */
function ModelSolids({
  model,
  pieces,
  onChange,
}: {
  readonly model: LotModelId;
  readonly pieces: readonly LotPiece[];
  readonly onChange: Report;
}) {
  const loaded = useSlotModel(model);
  const items = useMemo(
    () =>
      loaded === undefined
        ? []
        : lotPieceSolids(model, pieces, loaded, () => modelGeometry(loaded)),
    [loaded, model, pieces],
  );
  useEffect(() => {
    onChange(model, items);
    return () => {
      onChange(model, []);
    };
  }, [items, model, onChange]);
  return null;
}

/**
 * The colliders of the roadside lots (`RoadsideLots`): the buildings, parked cars, fences,
 * lamps, trees, benches, stalls, tents, and signs, made from their loaded models and kept only
 * around the player and the vehicle, as the road furniture's are (`StaticSolids`). Mounted in
 * the region, inside the physics world.
 */
export function RoadsideSolids() {
  const physics = usePhysics();
  const solids = useMemo(() => new StaticSolids(physics), [physics]);
  useEffect(
    () => () => {
      solids.dispose();
    },
    [solids],
  );
  const byModel = useMemo(() => {
    const groups = new Map<LotModelId, LotPiece[]>();
    for (const piece of roadsidePieces()) {
      const list = groups.get(piece.model);
      if (list === undefined) groups.set(piece.model, [piece]);
      else list.push(piece);
    }
    return groups;
  }, []);
  const [reported, setReported] = useState<ReadonlyMap<LotModelId, readonly PlacedSolid[]>>(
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

  return (
    <>
      {LOT_MODELS.map((model) => {
        const pieces = byModel.get(model);
        if (pieces === undefined || !modelSlotOf(model).available) return null;
        return (
          <Suspense key={model} fallback={null}>
            <ModelSolids model={model} pieces={pieces} onChange={report} />
          </Suspense>
        );
      })}
    </>
  );
}
