import type { ToolClass } from '@deeppull/game-data';
import type { Entity } from 'playcanvas';
import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';

import { useEngine } from '../../engine/host/engine-context.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { magnetLook, vehicleLook } from '../../systems/cosmetics/cosmetic-looks.ts';
import { stickerSpotOf } from '../../systems/cosmetics/sticker-spots.ts';
import { ModelSkin } from './model-skin.ts';
import { VehicleDressing } from './vehicle-dressing.ts';

/**
 * The player's equipped cosmetics on the models the world draws of them (PRD 8.18), from the
 * public equipped word in the world store. Each hook returns a placement callback for
 * `ModelSlot`'s `onPlace`: it dresses the placed model and keeps it dressed as the word changes.
 * Other players' vehicles are never drawn (presence is audio only), so only the player's own
 * models wear anything.
 */

/** Dresses a placed vehicle model of `vehicleClass` in its paint and sticker. */
export function useVehicleDressing(
  vehicleClass: ToolClass | undefined,
): (root: Entity) => () => void {
  const { app } = useEngine();
  const word = useWorldStore((state) => state.cosmeticsEquipped);
  const look = useMemo(
    () => (vehicleClass === undefined ? undefined : vehicleLook(word, vehicleClass)),
    [word, vehicleClass],
  );
  const dressingRef = useRef<VehicleDressing | undefined>(undefined);
  useLayoutEffect(() => {
    if (look !== undefined) dressingRef.current?.wear(look);
  }, [look]);
  return useCallback(
    (root: Entity) => {
      const spot = vehicleClass === undefined ? undefined : stickerSpotOf(vehicleClass);
      const dressing = new VehicleDressing(app, root, spot);
      dressingRef.current = dressing;
      // Read at placement: the word of this very moment, for this vehicle's own class.
      if (vehicleClass !== undefined) {
        dressing.wear(vehicleLook(useWorldStore.getState().cosmeticsEquipped, vehicleClass));
      }
      return () => {
        if (dressingRef.current === dressing) dressingRef.current = undefined;
        dressing.dispose();
      };
    },
    [app, vehicleClass],
  );
}

/** Puts the equipped magnet skin on a placed magnet model of `magnetSlot`. */
export function useMagnetSkin(magnetSlot: string | undefined): (root: Entity) => () => void {
  const { app } = useEngine();
  const word = useWorldStore((state) => state.cosmeticsEquipped);
  const set = magnetSlot === undefined ? undefined : magnetLook(word, magnetSlot);
  const skinRef = useRef<ModelSkin | undefined>(undefined);
  useLayoutEffect(() => {
    skinRef.current?.wear(set);
  }, [set]);
  return useCallback(
    (root: Entity) => {
      const skin = new ModelSkin(app, root);
      skinRef.current = skin;
      // Read at placement: the word of this very moment, for this very magnet.
      if (magnetSlot !== undefined) {
        skin.wear(magnetLook(useWorldStore.getState().cosmeticsEquipped, magnetSlot));
      }
      return () => {
        if (skinRef.current === skin) skinRef.current = undefined;
        skin.dispose();
      };
    },
    [app, magnetSlot],
  );
}
