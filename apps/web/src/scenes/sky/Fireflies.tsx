import { useParent } from '@playcanvas/react/hooks';
import {
  BLEND_ADDITIVE,
  Curve,
  CurveSet,
  EMITTERSHAPE_BOX,
  Entity,
  PARTICLEORIENTATION_SCREEN,
  Vec3,
} from 'playcanvas';
import { useLayoutEffect, useRef } from 'react';

import { useEngine, useFrame } from '../../engine/host/engine-context.ts';
import { RAD_TO_DEG } from '../../engine/math/scalar.ts';
import { useWorldStore } from '../../state/world-store.ts';
import type { Quality } from '../../systems/quality.ts';
import { lakeSite } from '../../systems/world-layout.ts';
import { glowDotTexture } from './particle-textures.ts';
import { SKY } from './sky-state.ts';
import { FIREFLY_LAKES, FIREFLY_REACH_METERS, spawnInterval } from './weather-effects.ts';

/** Fireflies alive over each lake on a full summer night, per quality preset. */
const FIREFLIES: Readonly<Record<Quality, number>> = { low: 40, medium: 80, high: 120 };
/** Seconds a firefly drifts before it goes dark. */
const FIREFLY_SECONDS = 5;
/** How far past the water's square the fireflies roam over the shore, in meters. */
const SHORE_MARGIN_METERS = 18;
/** The fireflies are out from this share of night on. */
const OUT_FROM = 0.3;

/**
 * Fireflies over the reeds of Village Pond and the woods of Forest Lake on summer nights (PRD
 * 5.3), one additive GPU particle system per lake, out only at night, without rain, and while the
 * camera is near enough to see them. Each blinks along its own curve as it drifts. Purely visual.
 */
export function Fireflies() {
  const { app } = useEngine();
  const parent = useParent();
  const quality = useWorldStore((state) => state.quality);
  const swarms = useRef<Entity[]>([]);

  useLayoutEffect(() => {
    const count = FIREFLIES[quality];
    const made = FIREFLY_LAKES.map((lakeId) => {
      const site = lakeSite(lakeId);
      const entity = new Entity(`fireflies-${lakeId}`, app);
      const reach = site.size + SHORE_MARGIN_METERS * 2;
      entity.addComponent('particlesystem', {
        numParticles: count,
        lifetime: FIREFLY_SECONDS,
        rate: spawnInterval(count, FIREFLY_SECONDS, 1) * 0.6,
        rate2: spawnInterval(count, FIREFLY_SECONDS, 1) * 1.4,
        emitterShape: EMITTERSHAPE_BOX,
        emitterExtents: new Vec3(reach, 2.4, reach),
        // A slow, wandering drift.
        velocityGraph: new CurveSet([
          [0, -0.35, 0.5, 0.3, 1, -0.2],
          [0, -0.1, 0.5, 0.2, 1, -0.05],
          [0, 0.3, 0.5, -0.35, 1, 0.25],
        ]),
        velocityGraph2: new CurveSet([
          [0, 0.35, 0.5, -0.3, 1, 0.2],
          [0, 0.15, 0.5, -0.15, 1, 0.1],
          [0, -0.3, 0.5, 0.35, 1, -0.25],
        ]),
        scaleGraph: new Curve([0, 0.09]),
        // Blinks: on and off a few times over its life.
        alphaGraph: new Curve([
          0, 0, 0.08, 1, 0.18, 0.15, 0.32, 0.95, 0.45, 0.05, 0.6, 1, 0.72, 0.2, 0.86, 0.9, 1, 0,
        ]),
        colorGraph: new CurveSet([
          [0, 0.85],
          [0, 1],
          [0, 0.45],
        ]),
        intensity: 2.5,
        colorMap: glowDotTexture(app.graphicsDevice),
        blendType: BLEND_ADDITIVE,
        depthWrite: false,
        lighting: false,
        orientation: PARTICLEORIENTATION_SCREEN,
        localSpace: false,
        loop: true,
        preWarm: true,
        autoPlay: true,
      });
      entity.setPosition(site.center.x, site.waterLevel + 1.4, site.center.z);
      entity.setEulerAngles(0, site.heading * RAD_TO_DEG, 0);
      entity.enabled = false;
      parent.addChild(entity);
      return entity;
    });
    swarms.current = made;
    return () => {
      swarms.current = [];
      for (const entity of made) entity.destroy();
    };
  }, [app, parent, quality]);

  useFrame(({ camera }) => {
    const out = SKY.fireflies >= OUT_FROM;
    const at = camera.getPosition();
    for (const [index, swarm] of swarms.current.entries()) {
      const lakeId = FIREFLY_LAKES[index];
      if (lakeId === undefined) continue;
      const { center } = lakeSite(lakeId);
      swarm.enabled = out && Math.hypot(at.x - center.x, at.z - center.z) < FIREFLY_REACH_METERS;
    }
  });

  return null;
}
