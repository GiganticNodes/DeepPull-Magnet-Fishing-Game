import { useRef } from 'react';

import { animalBodies } from '../../entities/animals/animal-bodies.ts';
import { playerState } from '../../entities/player/player-state.ts';
import { useLocationStore } from '../../state/location-store.ts';
import { useWorldStore } from '../../state/world-store.ts';
import {
  MAGNET_RING_STRENGTH,
  MAGNET_SPLASH_STRENGTH,
  magnetWater,
} from '../../systems/fishing/magnet-water.ts';
import { waterSurfaceAt } from '../../systems/locations/water-surface.ts';
import { waterfallPlace } from '../../systems/placement/lake-dressing.ts';
import { playerWater, wakeInterval } from '../../systems/player/water-state.ts';
import { vehicleTelemetry } from '../../systems/driving/telemetry.ts';
import { vehicleWater } from '../../systems/driving/wading.ts';
import { wakeRingInterval } from '../../systems/driving/wade-effects.ts';
import { SKY } from '../sky/sky-state.ts';
import {
  ANIMAL_STILL_STRENGTH,
  ANIMAL_WAKE_SECONDS,
  ANIMAL_WAKE_SPEED,
  ANIMAL_WAKE_STRENGTH,
  RIPPLE_REACH,
  RipplePool,
  SWIMMER_STILL_STRENGTH,
  SWIMMER_STROKE_STRENGTH,
  WATERFALL_STRENGTH,
  entryStrength,
  holdEmitters,
} from './water-ripples.ts';
import { useWaterRig, type WaterSky } from './WaterRig.tsx';

/**
 * The water of the open world: the rig of `WaterRig.tsx` with the world's sky (`SKY`, which
 * `SkyRig` writes first every frame) and the world's rings: the posts and reeds the locations
 * register (`setRippleEmitters`), the animals on the water (a duck at rest rings softly, one
 * swimming leaves a wake), the player wading and swimming (a ring per stroke or step, a ring
 * that stays while treading, a big one going in), and the churn under the Forest Lake
 * waterfall. Mount it inside the world's canvas.
 */

const POOL = new RipplePool();
/** A swimmer slower than this treads water, in meters per second. */
const SWIMMER_MOVING = 0.35;
/** The standing ring where another angler cast at the shared lake. */
const OTHER_CAST_STRENGTH = 0.6;
/** The rings of the player's vehicle wading: moving, and standing with the engine idling. */
const VEHICLE_WAKE_STRENGTH = 1.1;
const VEHICLE_STILL_STRENGTH = 0.6;
/** Seconds between the rings of the waterfall's churn. */
const WATERFALL_BEAT = 0.45;

/** What the rig remembers between frames about the things that stir the water. */
interface Stirs {
  splashes: number;
  /** The counters of the cast magnet's stirs last seen (`magnetWater`). */
  magnet: { splashes: number; rings: number; beats: number };
  stroke: number;
  /** When the wading vehicle last threw a ring. */
  vehicle: number;
  waterfall: number;
  readonly animals: Map<number, { x: number; z: number; ring: number }>;
}

const WORLD_SKY: { -readonly [K in keyof WaterSky]: WaterSky[K] } = {
  skyColor: SKY.skyColor,
  fogColor: SKY.fogColor,
  light: SKY,
  rain: 0,
};

function worldSky(): WaterSky {
  WORLD_SKY.rain = SKY.rainStrength;
  return WORLD_SKY;
}

export function WorldWater() {
  const stirs = useRef<Stirs>({
    splashes: playerWater.splashes,
    magnet: { splashes: magnetWater.splashes, rings: magnetWater.rings, beats: magnetWater.beats },
    stroke: 0,
    vehicle: 0,
    waterfall: 0,
    animals: new Map(),
  });

  useWaterRig({
    pool: POOL,
    quality: () => useWorldStore.getState().quality,
    sky: worldSky,
    ripples(pool, time, delta) {
      const state = stirs.current;
      const cx = playerState.x;
      const cz = playerState.z;
      holdEmitters(pool, cx, cz, RIPPLE_REACH);

      // The player in the water.
      const level = playerWater.level;
      const inWater = playerState.onFoot && Number.isFinite(level) && playerWater.mode !== 'dry';
      if (playerWater.splashes !== state.splashes) {
        state.splashes = playerWater.splashes;
        pool.spawn(
          playerWater.splashX,
          playerWater.splashZ,
          time,
          entryStrength(playerWater.splash),
        );
      }
      if (inWater) {
        const moving = playerState.speed > SWIMMER_MOVING;
        const interval = wakeInterval(playerWater.mode, playerState.speed);
        if (moving && interval !== undefined && time - state.stroke >= interval) {
          state.stroke = time;
          pool.spawn(cx, cz, time, SWIMMER_STROKE_STRENGTH);
        }
        if (!moving) pool.hold(cx, cz, SWIMMER_STILL_STRENGTH, 0.7);
      }

      // The cast magnet: its splash, its ring coming out, its bubbles and the dragged rope,
      // and the soft rings where other anglers cast at the shared lake.
      const magnet = state.magnet;
      if (magnetWater.splashes !== magnet.splashes) {
        magnet.splashes = magnetWater.splashes;
        pool.spawn(magnetWater.x, magnetWater.z, time, MAGNET_SPLASH_STRENGTH);
      }
      if (magnetWater.rings !== magnet.rings) {
        magnet.rings = magnetWater.rings;
        pool.spawn(magnetWater.x, magnetWater.z, time, MAGNET_RING_STRENGTH);
      }
      if (magnetWater.beats !== magnet.beats) {
        magnet.beats = magnetWater.beats;
        pool.spawn(magnetWater.x, magnetWater.z, time, magnetWater.beatStrength);
      }
      const others = magnetWater.others;
      for (let at = 0; at + 1 < others.length; at += 2) {
        pool.hold(others[at] ?? 0, others[at + 1] ?? 0, OTHER_CAST_STRENGTH, at * 0.9);
      }

      // Animals on the water.
      const loaded = useLocationStore.getState().loaded;
      const bodies = animalBodies();
      for (let index = 0; index < bodies.length; index += 1) {
        const body = bodies[index];
        if (body?.active !== true) continue;
        if (Math.abs(body.x - cx) > RIPPLE_REACH || Math.abs(body.z - cz) > RIPPLE_REACH) continue;
        if (waterSurfaceAt(loaded, body.x, body.z) === undefined) continue;
        const last = state.animals.get(index) ?? { x: body.x, z: body.z, ring: time };
        const speed = delta > 0 ? Math.hypot(body.x - last.x, body.z - last.z) / delta : 0;
        if (speed > ANIMAL_WAKE_SPEED && time - last.ring >= ANIMAL_WAKE_SECONDS) {
          pool.spawn(body.x, body.z, time, ANIMAL_WAKE_STRENGTH);
          last.ring = time;
        }
        pool.hold(body.x, body.z, ANIMAL_STILL_STRENGTH, index * 1.7);
        last.x = body.x;
        last.z = body.z;
        state.animals.set(index, last);
      }

      // The player's vehicle wading (bug 151): rings from the body while it pushes through, a
      // ring that stays while it stands in the water.
      if (
        vehicleTelemetry.present &&
        Number.isFinite(vehicleWater.level) &&
        vehicleWater.depth > 0
      ) {
        const { x, z, speed } = vehicleTelemetry;
        if (Math.abs(speed) > SWIMMER_MOVING) {
          if (time - state.vehicle >= wakeRingInterval(speed)) {
            state.vehicle = time;
            pool.spawn(x, z, time, VEHICLE_WAKE_STRENGTH);
          }
        } else {
          pool.hold(x, z, VEHICLE_STILL_STRENGTH, 0.4);
        }
      }

      // The waterfall's churn.
      const fall = waterfallPlace();
      if (fall !== undefined && Math.hypot(fall.x - cx, fall.z - cz) < RIPPLE_REACH) {
        pool.hold(fall.x, fall.z, WATERFALL_STRENGTH, 2.1);
        if (time - state.waterfall >= WATERFALL_BEAT) {
          state.waterfall = time;
          const angle = time * 2.3;
          pool.spawn(fall.x + Math.cos(angle) * 0.8, fall.z + Math.sin(angle) * 0.8, time, 1.1);
        }
      }
    },
  });
  return null;
}
