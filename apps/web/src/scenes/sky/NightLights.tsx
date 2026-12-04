import { useParent } from '@playcanvas/react/hooks';
import {
  BLEND_ADDITIVE,
  CULLFACE_BACK,
  Color,
  Entity,
  StandardMaterial,
  type LightComponent,
} from 'playcanvas';
import { useLayoutEffect, useRef } from 'react';

import { useEngine, useFrame } from '../../engine/host/engine-context.ts';
import { InstanceBatch } from '../../engine/scene/instance-batch.ts';
import { meshFromArrays } from '../../engine/scene/mesh-data.ts';
import { SharedMaterial } from '../../engine/scene/shared-material.ts';
import { useWorldStore } from '../../state/world-store.ts';
import type { Quality } from '../../systems/quality.ts';
import { LAMP_GLASS_MATERIAL } from '../world/RoadFurniture.tsx';
import { lanternShell, ornateLamps } from './lantern-glow.ts';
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

/** The lanterns of the ornate lamps glow this much of the road lamps' glass. */
const LANTERN_GLOW_SHARE = 0.6;

/**
 * The glow over the panes of the ornate lamps' lanterns (`lantern-glow.ts`): additive and unlit,
 * so it adds nothing by day and the model shows as baked. Its opacity stays under
 * `SOLID_ALPHA` and it culls back faces, so `blendPasses` draws it as it is.
 */
const LANTERN_GLOW = new SharedMaterial('lantern-glow', () => {
  const material = new StandardMaterial();
  material.name = 'lantern-glow';
  material.diffuse = new Color(0, 0, 0);
  material.emissive = new Color().fromString('#ffc46b');
  material.emissiveIntensity = 0;
  material.useLighting = false;
  material.useSkybox = false;
  material.useFog = false;
  material.blendType = BLEND_ADDITIVE;
  material.opacity = 0.9;
  material.depthWrite = false;
  material.cull = CULLFACE_BACK;
  material.update();
  return material;
});

/** The glow shells of every ornate lamp's lantern, one instanced batch. */
function LanternGlow() {
  const { app } = useEngine();
  const parent = useParent();
  useLayoutEffect(() => {
    const lamps = ornateLamps();
    // The instance holds the only reference: disposing the batch destroys the mesh.
    const mesh = meshFromArrays(app.graphicsDevice, lanternShell());
    const batch = InstanceBatch.of(app, mesh, LANTERN_GLOW.get(app.graphicsDevice), {
      name: 'lantern-glow',
      cast: false,
      receive: false,
      cull: true,
      capacity: lamps.length,
    });
    batch.begin();
    for (const lamp of lamps) {
      batch.push(lamp.x, lamp.y, lamp.z, lamp.heading, lamp.scale, lamp.scale, lamp.scale);
    }
    batch.end();
    parent.addChild(batch.entity);
    return () => {
      batch.dispose();
    };
  }, [app, parent]);
  return null;
}

/**
 * The street lamps at night (PRD 5.3): the emissive glass of every road lamp and the lanterns
 * of Town's ornate lamps glow from dusk to dawn, and a few real point lights (none on low) sit in the lamps nearest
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
      setGlow(LAMP_GLASS_MATERIAL.get(device), glow * LAMP_GLOW_INTENSITY);
      setGlow(LANTERN_GLOW.get(device), glow * LAMP_GLOW_INTENSITY * LANTERN_GLOW_SHARE);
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
      for (const material of [LAMP_GLASS_MATERIAL.peek(device), LANTERN_GLOW.peek(device)]) {
        if (material !== undefined) setGlow(material, 0);
      }
    },
    [app],
  );

  return <LanternGlow />;
}

function setGlow(material: StandardMaterial, intensity: number): void {
  if (material.emissiveIntensity === intensity) return;
  material.emissiveIntensity = intensity;
  material.update();
}
