import { useParent } from '@playcanvas/react/hooks';
import { Color, Entity, type LightComponent, type StandardMaterial } from 'playcanvas';
import { useLayoutEffect, useRef } from 'react';

import { useEngine, useFrame } from '../../engine/host/engine-context.ts';
import { useWorldStore } from '../../state/world-store.ts';
import type { Quality } from '../../systems/quality.ts';
import { TOWN_LAMP_GLASS } from '../town/TownArea.tsx';
import { LAMP_GLASS_MATERIAL } from '../world/RoadFurniture.tsx';
import { lampHeads, nearestLamps, steppedGlow } from './night-lights.ts';
import { SKY } from './sky-state.ts';

/** How bright the glass of a lamp glows at full night. */
const LAMP_GLOW_INTENSITY = 2.4;
/** Real lights at the lamps nearest the camera, per quality preset (ADR 0003: at most a few). */
const LAMP_LIGHTS: Readonly<Record<Quality, number>> = { low: 0, medium: 2, high: 4 };
/** The warm light of a lamp. */
const LAMP_LIGHT_COLOR = '#ffc27a';
const LAMP_LIGHT_INTENSITY = 2.2;
/** How far a lamp's light reaches, in meters. */
const LAMP_LIGHT_RANGE = 15;
/** Lamps farther than this from the camera get no real light. */
const LAMP_LIGHT_REACH = 70;
/** How often the lights move to the nearest lamps, in seconds. */
const PICK_EVERY_SECONDS = 0.3;

const MAX_LIGHTS = 4;

/**
 * The street lamps at night (PRD 5.3): the emissive glass of every lamp of Town and the roads
 * glows from dusk to dawn, and a few real point lights (none on low) sit in the lamps nearest
 * the camera so the street under them is lit. With clustered lighting, lights coming and going
 * change no shader.
 */
export function NightLights() {
  const { app } = useEngine();
  const parent = useParent();
  const lights = useRef<LightComponent[]>([]);
  const picked = useRef({ at: -Infinity, glow: -1 });
  const scratch = useRef({
    indices: new Int32Array(MAX_LIGHTS),
    distances: new Float32Array(MAX_LIGHTS),
  });

  useLayoutEffect(() => {
    const color = new Color().fromString(LAMP_LIGHT_COLOR);
    const made: Entity[] = [];
    const components: LightComponent[] = [];
    for (let index = 0; index < MAX_LIGHTS; index += 1) {
      const entity = new Entity(`lamp-light-${index}`, app);
      const light = entity.addComponent('light', {
        type: 'omni',
        color,
        intensity: 0,
        range: LAMP_LIGHT_RANGE,
        castShadows: false,
      });
      entity.enabled = false;
      parent.addChild(entity);
      made.push(entity);
      if (light !== null) components.push(light);
    }
    lights.current = components;
    return () => {
      lights.current = [];
      for (const entity of made) entity.destroy();
    };
  }, [app, parent]);

  useFrame(({ camera, elapsed }) => {
    const glow = steppedGlow(SKY.lampGlow);

    // The glass: only touched when its step of glow changes.
    if (glow !== picked.current.glow) {
      picked.current.glow = glow;
      const device = app.graphicsDevice;
      for (const glass of [LAMP_GLASS_MATERIAL.get(device), TOWN_LAMP_GLASS.get(device)]) {
        setGlow(glass, glow * LAMP_GLOW_INTENSITY);
      }
    }

    // The real lights, at the lamps nearest the camera, a few times a second.
    if (elapsed - picked.current.at < PICK_EVERY_SECONDS) return;
    picked.current.at = elapsed;
    const wanted = glow > 0 ? LAMP_LIGHTS[useWorldStore.getState().quality] : 0;
    const at = camera.getPosition();
    const heads = lampHeads();
    const { indices, distances } = scratch.current;
    const found =
      wanted > 0
        ? nearestLamps(heads, at.x, at.z, LAMP_LIGHT_REACH, indices, distances, wanted)
        : 0;
    for (const [index, light] of lights.current.entries()) {
      const lamp = index < found ? (indices[index] ?? -1) : -1;
      if (lamp < 0) {
        light.entity.enabled = false;
        continue;
      }
      light.entity.setPosition(
        heads[lamp * 3] ?? 0,
        (heads[lamp * 3 + 1] ?? 0) - 0.3,
        heads[lamp * 3 + 2] ?? 0,
      );
      light.intensity = LAMP_LIGHT_INTENSITY * glow;
      light.entity.enabled = true;
    }
  });

  // The glass goes dark when the sky goes.
  useLayoutEffect(
    () => () => {
      const device = app.graphicsDevice as typeof app.graphicsDevice | null;
      if (device === null) return;
      for (const material of [LAMP_GLASS_MATERIAL.peek(device), TOWN_LAMP_GLASS.peek(device)]) {
        if (material !== undefined) setGlow(material, 0);
      }
    },
    [app],
  );

  return null;
}

function setGlow(material: StandardMaterial, intensity: number): void {
  if (material.emissiveIntensity === intensity) return;
  material.emissiveIntensity = intensity;
  material.update();
}
