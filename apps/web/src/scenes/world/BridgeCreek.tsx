import { BRIDGE_CREEK } from '../../assets/manifest.ts';
import { LocationScene } from '../lake/LocationScene.tsx';

/**
 * The creek under the weight limited bridge of the Village Pond road, built in Blender as the
 * Bridge Creek location (ADR 0008): its ground with the approaches up to the deck, the old
 * bridge, its weight limit sign, and the willows and stones along the water, in the frame of
 * the middle of the bridge span. It streams in like the lakes, once the camera comes near
 * (`LocationScene`). While it is mounted the road ribbon leaves the span to it, the vehicles
 * follow its measured road profile, and the placeholder bridge and signs of `Landmarks` give
 * way; without it they stay.
 */
export function BridgeCreek() {
  return <LocationScene slug={BRIDGE_CREEK}>{null}</LocationScene>;
}
