import { LAKE_IDS } from '@deeppull/game-data';
import { useEffect, useMemo } from 'react';

import { BRIDGE_CREEK, lakeLocation } from '../../assets/manifest.ts';
import { useFrame } from '../../engine/host/engine-context.ts';
import { usePhysics } from '../../engine/physics/physics-context.ts';
import { useLocationStore } from '../../state/location-store.ts';
import { bridgeSolids, shoreSolids } from './placeholder-solids.ts';
import { StaticSolids } from './static-solids.ts';

/**
 * The colliders of the placeholder bridge and the placeholder shores (`placeholder-solids.ts`),
 * around the player and the vehicle only, as the road furniture's. Each set gives way with its
 * drawing: the bridge once the Bridge Creek location is in the scene, a lake's shore once the
 * lake's own location is, which bring colliders of their own. Mounted in the region, inside
 * the physics world.
 */
export function PlaceholderSolids() {
  const physics = usePhysics();
  const solids = useMemo(() => new StaticSolids(physics), [physics]);
  useEffect(
    () => () => {
      solids.dispose();
    },
    [solids],
  );
  const loaded = useLocationStore((state) => state.loaded);
  const creekMounted = loaded[BRIDGE_CREEK] !== undefined;
  // The lakes whose own location is away, as a key that changes only when one comes or goes.
  const awayKey = LAKE_IDS.filter((lakeId) => loaded[lakeLocation(lakeId)] === undefined).join(',');
  const bridge = useMemo(() => (creekMounted ? [] : bridgeSolids()), [creekMounted]);
  const shores = useMemo(() => {
    const away = new Set(awayKey.split(','));
    return LAKE_IDS.filter((lakeId) => away.has(String(lakeId))).flatMap(shoreSolids);
  }, [awayKey]);
  useEffect(() => {
    solids.setItems([...bridge, ...shores]);
  }, [solids, bridge, shores]);
  useFrame(({ elapsed }) => {
    solids.update(elapsed);
  });
  return null;
}
