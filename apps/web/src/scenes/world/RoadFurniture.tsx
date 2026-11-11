import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import { Group, MeshStandardMaterial } from 'three';

import { useWorldStore } from '../../state/world-store.ts';
import { QUALITY_PRESETS } from '../../systems/quality.ts';
import { FENCE_PANEL_METERS, fencePanels, lampPosts } from '../../systems/terrain/furniture.ts';
import { VERTEX_COLOR_MATERIAL } from '../shared/materials.ts';
import { InstanceBatch, createLodMaterial } from './instancing.ts';
import {
  buildFenceGeometry,
  buildLampGlassGeometry,
  buildLampPostGeometry,
} from './prop-geometries.ts';

/**
 * The glass of every street lamp. Its glow follows the time of day: the sky rig raises
 * `emissiveIntensity` at night (ADR 0003: emissive lamps, few real lights).
 */
export const LAMP_GLASS_MATERIAL = new MeshStandardMaterial({
  color: 0xf4ead0,
  emissive: 0xffc46b,
  emissiveIntensity: 0,
  roughness: 0.4,
  metalness: 0,
});

/**
 * The lamp posts and fences along the roads, each kind one instanced batch. They never move,
 * so the batches fill once; fences are drawn only up to the second level of detail distance
 * of the preset, like other small props.
 */
export function RoadFurniture() {
  const built = useMemo(() => {
    const group = new Group();
    group.name = 'road-furniture';
    const fenceGeometry = buildFenceGeometry();
    const postGeometry = buildLampPostGeometry();
    const glassGeometry = buildLampGlassGeometry();
    const fenceMaterial = createLodMaterial(VERTEX_COLOR_MATERIAL, 'near', 1);
    const fences = new InstanceBatch(fenceGeometry, fenceMaterial.material, {
      cast: true,
      receive: true,
    });
    const posts = new InstanceBatch(postGeometry, VERTEX_COLOR_MATERIAL, {
      cast: true,
      receive: false,
    });
    const glass = new InstanceBatch(glassGeometry, LAMP_GLASS_MATERIAL, {
      cast: false,
      receive: false,
    });
    fences.begin();
    for (const panel of fencePanels()) {
      fences.push(
        panel.x,
        panel.y,
        panel.z,
        panel.heading,
        1,
        1,
        panel.length / FENCE_PANEL_METERS,
      );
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
    group.add(fences.group, posts.group, glass.group);
    const dispose = () => {
      for (const batch of [fences, posts, glass]) batch.dispose();
      fenceMaterial.material.dispose();
      fenceGeometry.dispose();
      postGeometry.dispose();
      glassGeometry.dispose();
    };
    return { group, fenceSplit: fenceMaterial.split, dispose };
  }, []);
  useEffect(
    () => () => {
      built.dispose();
    },
    [built],
  );

  useFrame(() => {
    built.fenceSplit.value = QUALITY_PRESETS[useWorldStore.getState().quality].lodDistances[1];
  });

  return <primitive object={built.group} />;
}
