import { useParent } from '@playcanvas/react/hooks';
import { Color, Entity, StandardMaterial, type AppBase } from 'playcanvas';
import { useLayoutEffect, useRef } from 'react';

import { useEngine, useFrame } from '../../engine/host/engine-context.ts';
import { InstanceBatch } from '../../engine/scene/instance-batch.ts';
import { SharedMaterial } from '../../engine/scene/shared-material.ts';
import { shadowOnlyLayer } from '../../engine/scene/shadow-layer.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { QUALITY_PRESETS } from '../../systems/quality.ts';
import { roadFencePanels } from '../../systems/placement/road-fences.ts';
import { FENCE_PANEL_METERS, lampPosts } from '../../systems/terrain/furniture.ts';
import {
  FurnitureRefill,
  furnitureReach,
  withinReach,
  type FurnitureReach,
} from '../../systems/terrain/furniture-reach.ts';
import { VERTEX_COLOR_MATERIAL } from '../shared/materials.ts';
import { createLodMaterial, type LodMaterial } from './instancing.ts';
import { FENCE_MESH, LAMP_GLASS_MESH, LAMP_POST_MESH } from './prop-geometries.ts';

/**
 * The glass of every street lamp, made per graphics device (`SharedMaterial`). It is emissive
 * (ADR 0003: emissive lamps, few real lights) with an intensity of 0, as before the engine moved:
 * to light it, raise `emissiveIntensity` on the device's material and call `update()`.
 */
export const LAMP_GLASS_MATERIAL = new SharedMaterial('lamp-glass', () => {
  const material = new StandardMaterial();
  material.name = 'lamp-glass';
  material.diffuse = new Color().fromString('#f4ead0');
  material.emissive = new Color().fromString('#ffc46b');
  material.emissiveIntensity = 0;
  material.useMetalness = true;
  material.metalness = 0;
  // three's roughness 0.4.
  material.gloss = 0.6;
  material.update();
  return material;
});

/** The batches of the road furniture under one entity, filled around the camera. */
interface Furniture {
  readonly root: Entity;
  readonly fenceMaterial: LodMaterial;
  /** Fills the batches with the copies within `reach` of a camera at `x`, `z`. */
  readonly fill: (x: number, z: number, reach: FurnitureReach) => void;
  readonly dispose: () => void;
}

function buildFurniture(app: AppBase): Furniture {
  const device = app.graphicsDevice;
  const root = new Entity('road-furniture', app);
  const fenceMaterial = createLodMaterial(device, VERTEX_COLOR_MATERIAL.get(device), 'near', 1);
  const postMaterial = VERTEX_COLOR_MATERIAL.get(device);
  const seen = { cast: false, receive: true } as const;
  const fences = InstanceBatch.of(app, FENCE_MESH.get(device), fenceMaterial.material, seen);
  const posts = InstanceBatch.of(app, LAMP_POST_MESH.get(device), postMaterial, {
    cast: false,
    receive: false,
  });
  const glass = InstanceBatch.of(
    app,
    LAMP_GLASS_MESH.get(device),
    LAMP_GLASS_MATERIAL.get(device),
    {
      cast: false,
      receive: false,
    },
  );
  // The shadows, on the shadow only layer that no camera draws: only the copies the shadow
  // map reaches cost the shadow pass.
  const fenceShadows = InstanceBatch.of(app, FENCE_MESH.get(device), fenceMaterial.material, {
    cast: true,
    receive: false,
  });
  const postShadows = InstanceBatch.of(app, LAMP_POST_MESH.get(device), postMaterial, {
    cast: true,
    receive: false,
  });
  const shadowLayer = shadowOnlyLayer(app).id;
  for (const batch of [fenceShadows, postShadows]) {
    if (batch.entity.render) batch.entity.render.layers = [shadowLayer];
  }
  const batches = [fences, posts, glass, fenceShadows, postShadows];
  const panels = roadFencePanels();
  const lamps = lampPosts();
  for (const batch of batches) root.addChild(batch.entity);
  return {
    root,
    fenceMaterial,
    fill: (x, z, reach) => {
      for (const batch of batches) batch.begin();
      for (const panel of panels) {
        const stretch = panel.length / FENCE_PANEL_METERS;
        if (withinReach(panel.x, panel.z, x, z, reach.fences)) {
          fences.push(panel.x, panel.y, panel.z, panel.heading, 1, 1, stretch);
        }
        if (withinReach(panel.x, panel.z, x, z, reach.cast)) {
          fenceShadows.push(panel.x, panel.y, panel.z, panel.heading, 1, 1, stretch);
        }
      }
      for (const lamp of lamps) {
        if (withinReach(lamp.x, lamp.z, x, z, reach.lamps)) {
          posts.push(lamp.x, lamp.y, lamp.z, lamp.heading, 1, 1, 1);
          glass.push(lamp.x, lamp.y, lamp.z, lamp.heading, 1, 1, 1);
        }
        if (withinReach(lamp.x, lamp.z, x, z, reach.cast)) {
          postShadows.push(lamp.x, lamp.y, lamp.z, lamp.heading, 1, 1, 1);
        }
      }
      for (const batch of batches) batch.end();
    },
    dispose: () => {
      for (const batch of batches) batch.dispose();
      root.destroy();
      fenceMaterial.material.destroy();
    },
  };
}

/**
 * The lamp posts and fences along the roads, each kind one instanced batch filled with the
 * copies around the camera (`furniture-reach.ts`): fences up to the second level of detail
 * distance of the preset, where their material hides them, lamp posts up to the fog. Their
 * shadows come from a second pair of batches that holds only the copies the shadow map reaches.
 */
export function RoadFurniture() {
  const { app } = useEngine();
  const parent = useParent();
  const furniture = useRef<Furniture | undefined>(undefined);
  const refill = useRef<FurnitureRefill | undefined>(undefined);
  // Built in an effect, so StrictMode's second mount builds fresh batches.
  useLayoutEffect(() => {
    const built = buildFurniture(app);
    parent.addChild(built.root);
    furniture.current = built;
    refill.current = new FurnitureRefill();
    return () => {
      furniture.current = undefined;
      parent.removeChild(built.root);
      built.dispose();
    };
  }, [app, parent]);

  useFrame(({ camera }) => {
    const built = furniture.current;
    if (built === undefined) return;
    const quality = useWorldStore.getState().quality;
    const preset = QUALITY_PRESETS[quality];
    built.fenceMaterial.setSplit(preset.lodDistances[1]);
    const { x, z } = camera.getPosition();
    if (refill.current?.due(x, z, quality) === true) built.fill(x, z, furnitureReach(preset));
  });

  return null;
}
