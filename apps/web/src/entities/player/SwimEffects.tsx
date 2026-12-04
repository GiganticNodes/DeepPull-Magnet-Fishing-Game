import { useParent } from '@playcanvas/react/hooks';
import {
  BLEND_NORMAL,
  Curve,
  CurveSet,
  EMITTERSHAPE_SPHERE,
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
import { playerWater, wakeInterval } from '../../systems/player/water-state.ts';
import { playerState } from './player-state.ts';

/**
 * What the water does around the player (presentation only): rings spread from the body on the
 * surface while it wades and swims, the rain's ripple in a slower, wider form, and a splash of
 * drops goes up where it goes in, bigger the faster it went in (`splashStrength`). Two particle
 * systems, built once; they read `playerWater`, which the on foot rig writes every step.
 */

/** How long one ring spreads, in seconds, and how many can be alive at once. */
const WAKE_SECONDS = 1.6;
const WAKE_RINGS = 12;
/** The rings sit this far over the surface, so the water never hides them. */
const WAKE_LIFT = 0.025;
/** Drops of one splash, and how long they fly. */
const SPLASH_DROPS = 36;
const SPLASH_SECONDS = 0.75;
/** The interval of a system that should emit nothing more. */
const NEVER = 1e6;

interface Parts {
  readonly wake: Entity;
  readonly splash: Entity;
}

function build(app: AppBase): Parts {
  const device = app.graphicsDevice;
  const wake = new Entity('player-wake', app);
  wake.addComponent('particlesystem', {
    numParticles: WAKE_RINGS,
    lifetime: WAKE_SECONDS,
    rate: NEVER,
    rate2: NEVER,
    scaleGraph: new Curve([0, 0.5, 1, 2.4]),
    alphaGraph: new Curve([0, 0.5, 0.25, 0.4, 1, 0]),
    colorGraph: new CurveSet([
      [0, 0.86],
      [0, 0.9],
      [0, 0.94],
    ]),
    colorMap: rippleRingTexture(device),
    blendType: BLEND_NORMAL,
    depthWrite: false,
    lighting: false,
    orientation: PARTICLEORIENTATION_WORLD,
    particleNormal: new Vec3(0, 1, 0),
    // The rings stay where they were left on the water while the player moves on.
    localSpace: false,
    loop: true,
    autoPlay: true,
  });

  const splash = new Entity('player-splash', app);
  splash.addComponent('particlesystem', {
    numParticles: SPLASH_DROPS,
    lifetime: SPLASH_SECONDS,
    // All drops at once, one burst per splash.
    rate: 0,
    rate2: 0,
    emitterShape: EMITTERSHAPE_SPHERE,
    emitterRadius: 0.35,
    // Up and out, then falling back (the vertical speed drops by gravity over the lifetime).
    velocityGraph: new CurveSet([
      [0, -1.4, 1, -1.4],
      [0, 3.4, 1, -3.9],
      [0, -1.4, 1, -1.4],
    ]),
    velocityGraph2: new CurveSet([
      [0, 1.4, 1, 1.4],
      [0, 1.6, 1, -5.7],
      [0, 1.4, 1, 1.4],
    ]),
    scaleGraph: new Curve([0, 0.07, 1, 0.12]),
    alphaGraph: new Curve([0, 0.8, 0.7, 0.55, 1, 0]),
    colorGraph: new CurveSet([
      [0, 0.88],
      [0, 0.92],
      [0, 0.96],
    ]),
    colorMap: glowDotTexture(device),
    blendType: BLEND_NORMAL,
    depthWrite: false,
    lighting: false,
    orientation: PARTICLEORIENTATION_SCREEN,
    // Scaled with its entity: a small step in throws less water than a jump from a dock.
    localSpace: true,
    loop: false,
    autoPlay: false,
  });
  return { wake, splash };
}

function system(entity: Entity): ParticleSystemComponent | undefined {
  return entity.particlesystem ?? undefined;
}

/** The rings and the splashes of the player in the water. Mount it under the scene's root. */
export function SwimEffects() {
  const { app } = useEngine();
  const parent = useParent();
  const parts = useRef<Parts | undefined>(undefined);
  const seen = useRef({ splashes: playerWater.splashes, interval: NEVER });

  useLayoutEffect(() => {
    const built = build(app);
    parent.addChild(built.wake);
    parent.addChild(built.splash);
    parts.current = built;
    return () => {
      parts.current = undefined;
      built.wake.destroy();
      built.splash.destroy();
    };
  }, [app, parent]);

  useFrame(() => {
    const built = parts.current;
    if (built === undefined) return;
    const last = seen.current;
    const level = playerWater.level;
    const inWater = playerState.onFoot && Number.isFinite(level);

    // The rings: at the player on the surface, as often as the body stirs the water.
    const wake = system(built.wake);
    const interval = inWater ? (wakeInterval(playerWater.mode, playerState.speed) ?? NEVER) : NEVER;
    if (inWater) built.wake.setPosition(playerState.x, level + WAKE_LIFT, playerState.z);
    if (wake !== undefined && interval !== last.interval) {
      wake.rate = interval;
      wake.rate2 = interval;
      last.interval = interval;
    }

    // A splash for every time the player went in.
    if (playerWater.splashes !== last.splashes) {
      last.splashes = playerWater.splashes;
      const splash = system(built.splash);
      if (splash !== undefined && Number.isFinite(level)) {
        const size = 0.45 + playerWater.splash;
        built.splash.setPosition(playerWater.splashX, level, playerWater.splashZ);
        built.splash.setLocalScale(size, size, size);
        splash.reset();
        splash.play();
      }
    }
  });

  return null;
}
