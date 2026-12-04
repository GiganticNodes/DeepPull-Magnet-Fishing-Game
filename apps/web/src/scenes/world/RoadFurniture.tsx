import { useParent } from '@playcanvas/react/hooks';
import { Color, Entity, StandardMaterial, type AppBase } from 'playcanvas';
import { useLayoutEffect, useRef } from 'react';

import { useEngine, useFrame } from '../../engine/host/engine-context.ts';
import { InstanceBatch } from '../../engine/scene/instance-batch.ts';
import { SharedMaterial } from '../../engine/scene/shared-material.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { QUALITY_PRESETS } from '../../systems/quality.ts';
import { FENCE_PANEL_METERS, fencePanels, lampPosts } from '../../systems/terrain/furniture.ts';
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

/** The batches of the road furniture, filled once, under one entity. */
interface Furniture {
  readonly root: Entity;
  readonly fenceMaterial: LodMaterial;
  readonly dispose: () => void;
}

function buildFurniture(app: AppBase): Furniture {
  const device = app.graphicsDevice;
  const root = new Entity('road-furniture', app);
  const fenceMaterial = createLodMaterial(device, VERTEX_COLOR_MATERIAL.get(device), 'near', 1);
  const fences = InstanceBatch.of(app, FENCE_MESH.get(device), fenceMaterial.material, {
    cast: true,
    receive: true,
  });
  const posts = InstanceBatch.of(
    app,
    LAMP_POST_MESH.get(device),
    VERTEX_COLOR_MATERIAL.get(device),
    { cast: true, receive: false },
  );
  const glass = InstanceBatch.of(
    app,
    LAMP_GLASS_MESH.get(device),
    LAMP_GLASS_MATERIAL.get(device),
    { cast: false, receive: false },
  );
  fences.begin();
  for (const panel of fencePanels()) {
    fences.push(panel.x, panel.y, panel.z, panel.heading, 1, 1, panel.length / FENCE_PANEL_METERS);
  }
  fences.end();
  posts.begin();
  glass.begin();
  for (const lamp of lampPosts()) {
    posts.push(lamp.x, lamp.y, lamp.z, lamp.heading, 1, 1, 1);
    glass.push(lamp.x, lamp.y, lamp.z, lamp.heading, 1, 1, 1);
  }
  posts.end();
  glass.end();
  for (const batch of [fences, posts, glass]) root.addChild(batch.entity);
  return {
    root,
    fenceMaterial,
    dispose: () => {
      for (const batch of [fences, posts, glass]) batch.dispose();
      root.destroy();
      fenceMaterial.material.destroy();
    },
  };
}

/**
 * The lamp posts and fences along the roads, each kind one instanced batch. They never move,
 * so the batches fill once; fences are drawn only up to the second level of detail distance
 * of the preset, like other small props.
 */
export function RoadFurniture() {
  const { app } = useEngine();
  const parent = useParent();
  const furniture = useRef<Furniture | undefined>(undefined);
  // Built in an effect, so StrictMode's second mount builds fresh batches.
  useLayoutEffect(() => {
    const built = buildFurniture(app);
    parent.addChild(built.root);
    furniture.current = built;
    return () => {
      furniture.current = undefined;
      parent.removeChild(built.root);
      built.dispose();
    };
  }, [app, parent]);

  useFrame(() => {
    furniture.current?.fenceMaterial.setSplit(
      QUALITY_PRESETS[useWorldStore.getState().quality].lodDistances[1],
    );
  });

  return null;
}
