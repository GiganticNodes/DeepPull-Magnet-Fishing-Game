import { Color, FOG_LINEAR, FOG_NONE, type AppBase } from 'playcanvas';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';

import { useEngine, useFrame } from '../../engine/host/engine-context.ts';
import { EnvironmentBaker } from '../../engine/scene/environment-baker.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { setOutdoorConditions } from '../../systems/audio/sound-bus.ts';
import { QUALITY_PRESETS } from '../../systems/quality.ts';
import {
  BakeThrottle,
  environmentKey,
  hexOf,
  skyLookAt,
} from '../../systems/time-of-day/sky-look.ts';
import {
  installSkyDevTools,
  shownHour,
  shownRainStrength,
  shownWeather,
} from '../../systems/time-of-day/world-time.ts';
import { RAINING_THRESHOLD, type WeatherMix } from '../../systems/weather/weather.ts';
import { Fireflies } from './Fireflies.tsx';
import { NightLights } from './NightLights.tsx';
import { WorldWater } from '../water/WorldWater.tsx';
import { Rain } from './Rain.tsx';
import { SKY, SKY_PRIORITY, environmentSpecOf } from './sky-state.ts';
import { Sun } from './Sun.tsx';

/** Texels of the environment's cube map filled per frame while a bake is under way. */
const BAKE_TEXELS_PER_FRAME = 6_144;
/** Fog never starts closer than this, in meters, so the player's own surroundings stay clear. */
const FOG_NEAR_MIN = 8;
/** Rain at least this strong is heavy rain for the sound: thunder now and then. */
const HEAVY_RAIN_SOUND = 0.85;

// Scratch values of the frame loop: one sky exists, and nothing here allocates per frame.
const MIX: WeatherMix = { overcast: 0, rain: 0 };
const CLEAR = new Color();

/** Writes the look of the sky now into `SKY`: the chain clock, or the pin of a dev build. */
function updateSky(): void {
  skyLookAt(shownHour(), shownWeather(MIX), SKY, shownRainStrength());
}

/** Takes the atlas off the scene and destroys the baker. Safe after the application is gone. */
function releaseBaker(app: AppBase, baker: EnvironmentBaker): void {
  // `AppBase.destroy` sets the scene to null, whatever the type says.
  const scene = app.scene as AppBase['scene'] | null;
  if (scene === null) return;
  if (scene.envAtlas === baker.atlas) scene.envAtlas = null;
  baker.destroy();
}

/**
 * The living sky (PRD 5.3, ADR 0003): one in game day in 24 real minutes, from the morning fog
 * through the day and the golden hour to a moonlit night with glowing street lamps and
 * fireflies, and a weather of clear, overcast, or rain. The time and the weather follow the
 * chain clock (`systems/time-of-day`, `systems/weather`), the same for every player and never
 * from game state. Every frame it moves the one directional light (the sun, the moon at night),
 * the sky color behind everything, and the fog, which always hides the streaming edge of the
 * quality preset. The environment that lights every material is baked again only when the look
 * changed visibly, at most every few seconds, in place and spread over frames
 * (`EnvironmentBaker`). It tells the audio when it is night and when it rains.
 */
export function SkyRig() {
  const engine = useEngine();
  const { app } = engine;
  const quality = useWorldStore((state) => state.quality);
  const resolution = QUALITY_PRESETS[quality].environmentResolution;
  const baker = useRef<EnvironmentBaker | undefined>(undefined);
  const throttle = useMemo(() => new BakeThrottle(), []);
  const heard = useRef({ night: false, rain: false, heavy: false });
  const clearCode = useRef(-1);

  useEffect(() => installSkyDevTools(), []);

  // One baker per environment resolution; it bakes the look of now at once.
  useLayoutEffect(() => {
    updateSky();
    const made = new EnvironmentBaker(
      app.graphicsDevice,
      resolution,
      environmentSpecOf(SKY, resolution),
    );
    app.scene.envAtlas = made.atlas;
    throttle.reset();
    throttle.want(environmentKey(SKY), performance.now() / 1_000);
    baker.current = made;
    return () => {
      baker.current = undefined;
      releaseBaker(app, made);
    };
  }, [app, resolution, throttle]);

  // Linear fog while the sky is up; the frame loop moves it.
  useLayoutEffect(() => {
    const fog = app.scene.fog;
    fog.type = FOG_LINEAR;
    return () => {
      fog.type = FOG_NONE;
    };
  }, [app]);

  // The sound of the night and the rain stops with the sky.
  useEffect(
    () => () => {
      setOutdoorConditions({ night: false, rain: false });
    },
    [],
  );

  useFrame(({ camera }) => {
    updateSky();
    const preset = QUALITY_PRESETS[useWorldStore.getState().quality];

    // The color behind everything, on the camera that renders; new cameras take the host's,
    // which follows in coarse steps (setting it walks every camera of the scene).
    const [r, g, b] = SKY.skyColor;
    CLEAR.set(r, g, b, 1);
    if (camera.camera !== undefined) camera.camera.clearColor = CLEAR;
    const code = (Math.round(r * 31) << 10) | (Math.round(g * 31) << 5) | Math.round(b * 31);
    if (code !== clearCode.current) {
      clearCode.current = code;
      engine.setClearColor(hexOf(SKY.skyColor));
    }

    // The fog: the sky's color, closing in with the morning fog, the clouds, and the rain.
    const fog = app.scene.fog;
    fog.color.set(SKY.fogColor[0], SKY.fogColor[1], SKY.fogColor[2], 1);
    const far = preset.loadRadius * SKY.fogFarScale;
    fog.end = far;
    fog.start = Math.min(far * 0.8, Math.max(FOG_NEAR_MIN, preset.fogNear * SKY.fogNearScale));

    // The environment: a new bake once the look changed enough, spread over the frames after.
    const current = baker.current;
    if (current !== undefined) {
      if (throttle.want(environmentKey(SKY), performance.now() / 1_000)) {
        current.start(environmentSpecOf(SKY, current.size));
      }
      if (current.busy) current.step(BAKE_TEXELS_PER_FRAME);
    }

    // Crickets at night and rain on the ambience (PRD 16.3).
    const raining = SKY.rain >= RAINING_THRESHOLD;
    const heavy = SKY.rain >= HEAVY_RAIN_SOUND;
    if (
      SKY.night !== heard.current.night ||
      raining !== heard.current.rain ||
      heavy !== heard.current.heavy
    ) {
      heard.current = { night: SKY.night, rain: raining, heavy };
      setOutdoorConditions(heard.current);
    }
  }, SKY_PRIORITY);

  return (
    <>
      <Sun />
      <NightLights />
      <Rain />
      <WorldWater />
      <Fireflies />
    </>
  );
}
