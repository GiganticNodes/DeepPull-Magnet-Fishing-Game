import { useMemo } from 'react';

import { BRIDGE_CREEK, lakeLocation, type LocationSlug } from '../../assets/manifest.ts';
import { TrimeshCollider } from '../../engine/physics/colliders.tsx';
import { useLocationStore, type MountedLocation } from '../../state/location-store.ts';
import { buildChannelCollider } from '../../systems/locations/channel-collider.ts';
import { channelWaters, type ChannelWater } from '../../systems/locations/channel-water.ts';

/**
 * The solid ground of the channels (bug 109): the creek always, the City River beyond its
 * location while that location is in the scene, exactly as `Channels.tsx` draws them, with an
 * apron on the terrain around each (`channel-collider.ts`). Without it a vehicle on the City
 * River's banks or in the creek fell through the world, because over a channel the walk and
 * the vehicles leave the region's heightfield out.
 */
export function ChannelColliders() {
  const creek = useLocationStore((state) => state.loaded[BRIDGE_CREEK]);
  const river = useLocationStore((state) => state.loaded[lakeLocation(3)]);
  const waters = useMemo(() => {
    const loaded: Partial<Record<LocationSlug, MountedLocation>> = {};
    if (creek !== undefined) loaded[BRIDGE_CREEK] = creek;
    if (river !== undefined) loaded[lakeLocation(3)] = river;
    return channelWaters(loaded);
  }, [creek, river]);
  return (
    <>
      {waters.map((water) => (
        <ChannelCollider key={water.corridor.id} water={water} />
      ))}
    </>
  );
}

/** One channel's fixed collider, rebuilt only when its cross sections or its start change. */
function ChannelCollider({ water }: { readonly water: ChannelWater }) {
  const { corridor, left, right, innerRadius } = water;
  const args = useMemo(() => {
    const mesh = buildChannelCollider({ corridor, left, right, innerRadius });
    return [mesh.vertices, mesh.indices] as const;
  }, [corridor, left, right, innerRadius]);
  return <TrimeshCollider args={args} />;
}
