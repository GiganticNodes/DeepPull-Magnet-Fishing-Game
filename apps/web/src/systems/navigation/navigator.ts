import { playerState } from '../../entities/player/player-state.ts';
import { useWorldStore, worldChainTime } from '../../state/world-store.ts';
import { vehicleTelemetry } from '../driving/telemetry.ts';
import { lakeSite, placeOf } from '../world-layout.ts';
import { tripPose } from '../world-sync.ts';

/**
 * Where the maps put the player: the vehicle at the wheel, the figure on foot, and without a
 * world (no WebGL, still loading) where the chain says the player is. Read a few times per
 * second by the minimap and the guide. Presentation only: it never reaches the chain.
 */

/** The player as the maps see it. Mutable: readers keep one and fill it. */
export interface NavigatorFix {
  x: number;
  z: number;
  /** The way the player or the vehicle faces (`world-layout.ts` headings). */
  heading: number;
  /** Speed in m/s, forward positive. */
  speed: number;
  /** True at the wheel: the map shows the vehicle's arrow and zooms with the speed. */
  driving: boolean;
  /** False when no rig placed the player: the place the chain names stands in. */
  live: boolean;
}

export function createFix(): NavigatorFix {
  return { x: 0, z: 0, heading: Math.PI, speed: 0, driving: false, live: false };
}

/** Fills `out` with where the player is now and returns it. */
export function readFix(out: NavigatorFix): NavigatorFix {
  const world = useWorldStore.getState();
  if (world.mode === 'driving' && vehicleTelemetry.present) {
    out.x = vehicleTelemetry.x;
    out.z = vehicleTelemetry.z;
    out.heading = vehicleTelemetry.heading;
    out.speed = vehicleTelemetry.speed;
    out.driving = true;
    out.live = true;
    return out;
  }
  if (world.mode === 'onFoot' && playerState.onFoot) {
    out.x = playerState.x;
    out.z = playerState.z;
    out.heading = playerState.heading;
    out.speed = playerState.speed;
    out.driving = false;
    out.live = true;
    return out;
  }
  out.speed = 0;
  out.live = false;
  out.driving = world.mode === 'driving';
  if (world.trip !== undefined) {
    const pose = tripPose(world.trip, worldChainTime());
    out.x = pose.x;
    out.z = pose.z;
    out.heading = pose.heading;
    return out;
  }
  const area = world.area === 'road' ? 0 : world.area;
  if (area === 0) {
    const town = placeOf(0);
    out.x = town.x;
    out.z = town.z;
    out.heading = Math.PI;
    return out;
  }
  const site = lakeSite(area);
  out.x = site.landing.x;
  out.z = site.landing.z;
  out.heading = site.heading;
  return out;
}

/** Where the parked vehicle stands while the player is on foot, if a vehicle is in the world. */
export function parkedVehicle():
  { readonly x: number; readonly z: number; readonly heading: number } | undefined {
  const world = useWorldStore.getState();
  if (world.mode !== 'onFoot' || !vehicleTelemetry.present) return undefined;
  return vehicleTelemetry;
}

/**
 * The camera's heading, written by the world's probe each frame (`screens/map/MapProbe.tsx`):
 * the minimap turns with it. NaN while no world camera runs; the minimap then keeps north up.
 */
export const cameraHeading = { value: Number.NaN };
