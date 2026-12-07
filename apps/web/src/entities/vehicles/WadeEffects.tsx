import { useParent } from '@playcanvas/react/hooks';
import {
  BLEND_NORMAL,
  Curve,
  CurveSet,
  EMITTERSHAPE_BOX,
  Entity,
  PARTICLEORIENTATION_SCREEN,
  PARTICLEORIENTATION_WORLD,
  Vec3,
  type AppBase,
  type ParticleSystemComponent,
} from 'playcanvas';
import { useLayoutEffect, useRef } from 'react';

import { useEngine, useFrame } from '../../engine/host/engine-context.ts';
import { glowDotTexture, rippleRingTexture } from '../../scenes/sky/particle-textures.ts';
import { vehicleTelemetry } from '../../systems/driving/telemetry.ts';
import type { VehicleSpec } from '../../systems/driving/vehicle-specs.ts';
import { vehicleWater } from '../../systems/driving/wading.ts';
import {
  bowSprayRate,
  entrySplashSize,
  wakeRingInterval,
} from '../../systems/driving/wade-effects.ts';

/**
 * What the water does around the player's vehicle (bug 151, presentation only): spray thrown up
 * and out from the bow while it pushes through the water, rings spreading from the body on the
 * surface, and a splash where it drives in, bigger the faster it went in. Three particle
 * systems, built once; they read `vehicleWater` and `vehicleTelemetry`, which the physics step
 * writes every step. The rates are pure in `systems/driving/wade-effects.ts`.
 */

/** How long one ring spreads, in seconds, and how many can be alive at once. */
const WAKE_SECONDS = 2;
const WAKE_RINGS = 10;
/** The rings and the spray sit this far over the surface, so the water never hides them. */
const SURFACE_LIFT = 0.03;
/** Drops of the bow spray alive at once, and how long one flies. */
const SPRAY_DROPS = 160;
const SPRAY_SECONDS = 0.7;
/** Drops of one splash, and how long they fly. */
const SPLASH_DROPS = 70;
const SPLASH_SECONDS = 0.9;
/** The interval of a system that should emit nothing more. */
const NEVER = 1e6;

interface Parts {
  readonly wake: Entity;
  readonly spray: Entity;
  readonly splash: Entity;
}

function dropColors(): CurveSet {
  return new CurveSet([
    [0, 0.86],
    [0, 0.9],
    [0, 0.94],
  ]);
}

function build(app: AppBase, spec: VehicleSpec): Parts {
  const device = app.graphicsDevice;
  const wake = new Entity('vehicle-wake', app);
  wake.addComponent('particlesystem', {
    numParticles: WAKE_RINGS,
    lifetime: WAKE_SECONDS,
    rate: NEVER,
    rate2: NEVER,
    // Rings as wide as the vehicle, spreading to twice its length.
    scaleGraph: new Curve([0, spec.width * 0.9, 1, spec.length * 1.6]),
    alphaGraph: new Curve([0, 0.55, 0.25, 0.4, 1, 0]),
    colorGraph: dropColors(),
    colorMap: rippleRingTexture(device),
    blendType: BLEND_NORMAL,
    depthWrite: false,
    lighting: false,
    orientation: PARTICLEORIENTATION_WORLD,
    particleNormal: new Vec3(0, 1, 0),
    // The rings stay where they were left on the water while the vehicle moves on.
    localSpace: false,
    loop: true,
    autoPlay: true,
  });

  const spray = new Entity('vehicle-bow-spray', app);
  spray.addComponent('particlesystem', {
    numParticles: SPRAY_DROPS,
    lifetime: SPRAY_SECONDS,
    rate: NEVER,
    rate2: NEVER,
    // Along the bow, the width of the vehicle.
    emitterShape: EMITTERSHAPE_BOX,
    emitterExtents: new Vec3(spec.width, 0.05, 0.25),
    // Out to both sides and up, ahead a little, then falling back (in the bow's own frame: +Z
    // forward, X across).
    localVelocityGraph: new CurveSet([
      [0, -2.2, 1, -2.2],
      [0, 1.6, 1, -3.6],
      [0, 0.4, 1, 0.4],
    ]),
    localVelocityGraph2: new CurveSet([
      [0, 2.2, 1, 2.2],
      [0, 3.0, 1, -2.4],
      [0, 1.4, 1, 1.4],
    ]),
    scaleGraph: new Curve([0, 0.06, 1, 0.13]),
    alphaGraph: new Curve([0, 0.75, 0.6, 0.5, 1, 0]),
    colorGraph: dropColors(),
    colorMap: glowDotTexture(device),
    blendType: BLEND_NORMAL,
    depthWrite: false,
    lighting: false,
    orientation: PARTICLEORIENTATION_SCREEN,
    localSpace: false,
    loop: true,
    autoPlay: true,
  });

  const splash = new Entity('vehicle-splash', app);
  splash.addComponent('particlesystem', {
    numParticles: SPLASH_DROPS,
    lifetime: SPLASH_SECONDS,
    // All drops at once, one burst per splash.
    rate: 0,
    rate2: 0,
    emitterShape: EMITTERSHAPE_BOX,
    emitterExtents: new Vec3(spec.width, 0.1, spec.length * 0.6),
    velocityGraph: new CurveSet([
      [0, -2.4, 1, -2.4],
      [0, 3.6, 1, -4.2],
      [0, -2.4, 1, -2.4],
    ]),
    velocityGraph2: new CurveSet([
      [0, 2.4, 1, 2.4],
      [0, 5.2, 1, -3.4],
      [0, 2.4, 1, 2.4],
    ]),
    scaleGraph: new Curve([0, 0.09, 1, 0.16]),
    alphaGraph: new Curve([0, 0.8, 0.7, 0.55, 1, 0]),
    colorGraph: dropColors(),
    colorMap: glowDotTexture(device),
    blendType: BLEND_NORMAL,
    depthWrite: false,
    lighting: false,
    orientation: PARTICLEORIENTATION_SCREEN,
    // Scaled with its entity: a slow roll in throws less water than a plunge.
    localSpace: true,
    loop: false,
    autoPlay: false,
  });
  return { wake, spray, splash };
}

function system(entity: Entity): ParticleSystemComponent | undefined {
  return entity.particlesystem ?? undefined;
}

/** Sets the emission interval of a looping system when it changed. */
function setEmission(entity: Entity, interval: number, last: { value: number }): void {
  const particles = system(entity);
  if (particles === undefined || interval === last.value) return;
  particles.rate = interval;
  particles.rate2 = interval;
  last.value = interval;
}

/** The spray, rings, and splash of the player's vehicle in the water. Mount it in the world. */
export function WadeEffects({ spec }: { readonly spec: VehicleSpec }) {
  const { app } = useEngine();
  const parent = useParent();
  const parts = useRef<Parts | undefined>(undefined);
  const seen = useRef({ wet: false, wake: { value: NEVER }, spray: { value: NEVER } });

  useLayoutEffect(() => {
    const built = build(app, spec);
    parent.addChild(built.wake);
    parent.addChild(built.spray);
    parent.addChild(built.splash);
    parts.current = built;
    return () => {
      parts.current = undefined;
      built.wake.destroy();
      built.spray.destroy();
      built.splash.destroy();
    };
  }, [app, parent, spec]);

  useFrame(() => {
    const built = parts.current;
    if (built === undefined) return;
    const last = seen.current;
    const level = vehicleWater.level;
    const wet = vehicleTelemetry.present && Number.isFinite(level) && vehicleWater.depth > 0;
    const speed = vehicleTelemetry.speed;
    const { x, z, heading } = vehicleTelemetry;
    const forwardX = Math.sin(heading);
    const forwardZ = Math.cos(heading);

    // Rings at the body on the surface, as often as it stirs the water.
    if (wet) built.wake.setPosition(x, level + SURFACE_LIFT, z);
    setEmission(built.wake, wet ? wakeRingInterval(speed) : NEVER, last.wake);

    // Spray from the bow, which leads the way the vehicle goes (the tail when reversing).
    const bow = (speed >= 0 ? 1 : -1) * spec.length * 0.5;
    if (wet) {
      built.spray.setPosition(x + forwardX * bow, level + SURFACE_LIFT, z + forwardZ * bow);
      built.spray.setEulerAngles(0, ((heading + (speed >= 0 ? 0 : Math.PI)) * 180) / Math.PI, 0);
    }
    const rate = wet ? bowSprayRate(spec, vehicleWater.depth, speed) : 0;
    setEmission(built.spray, rate > 0 ? 1 / rate : NEVER, last.spray);

    // A splash where it drives in.
    if (wet && !last.wet) {
      const size = entrySplashSize(spec, vehicleWater.depth, speed);
      const splash = system(built.splash);
      if (splash !== undefined && size > 0) {
        built.splash.setPosition(x, level, z);
        built.splash.setEulerAngles(0, (heading * 180) / Math.PI, 0);
        built.splash.setLocalScale(size, size, size);
        splash.reset();
        splash.play();
      }
    }
    last.wet = wet;
  });

  return null;
}
