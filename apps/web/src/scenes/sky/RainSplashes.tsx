import { useParent } from '@playcanvas/react/hooks';
import { useLayoutEffect, useMemo, useRef } from 'react';

import { useEngine, useFrame } from '../../engine/host/engine-context.ts';
import { usePhysics } from '../../engine/physics/physics-context.ts';
import type { RapierCollider } from '../../engine/physics/rapier.ts';
import { playerState } from '../../entities/player/player-state.ts';
import { useSettingsStore } from '../../state/settings-store.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { vehicleTelemetry } from '../../systems/driving/telemetry.ts';
import { regionGroundWet } from '../../systems/locations/region-water.ts';
import { GROUND_RAY_GROUPS } from '../../systems/player/walk-ground.ts';
import { createRainParams, rainParams, splashSpot, streakColor } from './rain-look.ts';
import { RainSplashPool } from './rain-splashes.ts';
import { SKY } from './sky-state.ts';

/** A splash's ray starts this far above the focus and reaches this far down, in meters. */
const RAY_RISE_METERS = 4;
const RAY_REACH_METERS = 10;
/** Ground found farther than this above or below the focus is not near it: no splash. */
const SPLASH_HEIGHT_RANGE = 3;
/** New splashes per frame at most, so a long frame never casts a burst of rays. */
const MAX_SPAWNS_PER_FRAME = 4;
/** Opacity of a fresh splash at full rain. */
const SPLASH_ALPHA = 0.32;

// Scratch values of the frame loop: one rain exists, and nothing here allocates per frame.
const PARAMS = createRainParams();
const SPOT = { x: 0, y: 0, z: 0 };
const COLOR: [number, number, number] = [0, 0, 0];

/** Only colliders that stand still are ground: not the vehicle, not the player. */
function standsStill(collider: RapierCollider): boolean {
  const body = collider.parent();
  return body === null || body.isFixed();
}

/**
 * Small splashes where the rain hits the ground near the player or the vehicle (PRD 5.3): a few
 * dozen a second in a heavy rain, a handful in a drizzle, fewer with the "Reduced" rain detail.
 * Each lands where a ray from above meets the fixed ground (never on water, the vehicle, or the
 * player) in front of the camera. Inside the physics world for the rays; purely visual.
 */
export function RainSplashes() {
  const { app } = useEngine();
  const parent = useParent();
  const physics = usePhysics();
  const ray = useMemo(
    () => new physics.rapier.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 }),
    [physics],
  );
  const pool = useRef<RainSplashPool | undefined>(undefined);
  const due = useRef(0);

  useLayoutEffect(() => {
    const made = new RainSplashPool(app);
    parent.addChild(made.entity);
    pool.current = made;
    return () => {
      pool.current = undefined;
      made.destroy();
    };
  }, [app, parent]);

  useFrame(({ camera }, delta) => {
    const splashes = pool.current;
    if (splashes === undefined) return;
    const strength = SKY.rainStrength;
    rainParams(
      strength,
      useWorldStore.getState().quality,
      useSettingsStore.getState().rainDetail,
      PARAMS,
    );

    // Where the player is: walking, or in the vehicle.
    const driving = !playerState.onFoot && vehicleTelemetry.present;
    const focus = playerState.onFoot ? playerState : driving ? vehicleTelemetry : undefined;
    due.current =
      focus === undefined || PARAMS.splashRate <= 0
        ? 0
        : Math.min(MAX_SPAWNS_PER_FRAME, due.current + PARAMS.splashRate * delta);

    if (focus !== undefined && physics.alive()) {
      const forward = camera.forward;
      while (due.current >= 1) {
        due.current -= 1;
        splashSpot(Math.random(), Math.random(), focus.x, focus.z, forward.x, forward.z, SPOT);
        ray.origin.x = SPOT.x;
        ray.origin.y = focus.y + RAY_RISE_METERS;
        ray.origin.z = SPOT.z;
        const hit = physics.world.castRay(
          ray,
          RAY_REACH_METERS,
          true,
          undefined,
          GROUND_RAY_GROUPS,
          undefined,
          undefined,
          standsStill,
        );
        if (hit === null) continue;
        const y = ray.origin.y - hit.timeOfImpact;
        if (Math.abs(y - focus.y) > SPLASH_HEIGHT_RANGE) continue;
        if (regionGroundWet(SPOT.x, SPOT.z, y, undefined)) continue;
        splashes.add(SPOT.x, y, SPOT.z);
      }
    }

    streakColor(SKY.fogColor, COLOR);
    splashes.update(
      delta,
      focus ?? camera.getPosition(),
      camera.right,
      COLOR,
      SPLASH_ALPHA * (0.6 + 0.4 * strength),
    );
  });

  return null;
}
