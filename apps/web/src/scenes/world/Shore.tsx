import type { LakeId } from '@deeppull/game-data';
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import { Euler, Matrix4, Quaternion, Vector3, type BufferGeometry, type Mesh } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

import { lakeLocation } from '../../assets/manifest.ts';
import { useLocationStore } from '../../state/location-store.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { QUALITY_PRESETS } from '../../systems/quality.ts';
import { quayBlocks, shoreProps } from '../../systems/terrain/shores.ts';
import { lakeSite } from '../../systems/world-layout.ts';
import { VERTEX_COLOR_MATERIAL } from '../shared/materials.ts';
import { buildQuayGeometry, buildShoreGeometries } from './prop-geometries.ts';

/** A shore stays drawn this far past the load radius, so it never pops in at the fog's edge. */
const SHORE_MARGIN_METERS = 80;

const MATRIX = new Matrix4();
const POSITION = new Vector3();
const ROTATION = new Quaternion();
const EULER = new Euler();
const SCALE = new Vector3();

function placed(
  source: BufferGeometry,
  x: number,
  y: number,
  z: number,
  heading: number,
  scale: readonly [number, number, number],
): BufferGeometry {
  MATRIX.compose(
    POSITION.set(x, y, z),
    ROTATION.setFromEuler(EULER.set(0, heading, 0)),
    SCALE.set(scale[0], scale[1], scale[2]),
  );
  return source.clone().applyMatrix4(MATRIX);
}

/** Every shore prop and quay block of a lake merged into one geometry. */
function buildShore(lakeId: LakeId): BufferGeometry | undefined {
  const shapes = buildShoreGeometries();
  const quay = buildQuayGeometry();
  const parts: BufferGeometry[] = [];
  for (const prop of shoreProps(lakeId)) {
    parts.push(
      placed(shapes[prop.kind], prop.x, prop.y, prop.z, prop.heading, [
        prop.scale,
        prop.scale,
        prop.scale,
      ]),
    );
  }
  for (const block of quayBlocks(lakeId)) {
    parts.push(
      placed(quay, block.x, block.y + block.bottom, block.z, block.heading, [
        block.depth,
        block.top - block.bottom,
        block.length,
      ]),
    );
  }
  const merged = parts.length === 0 ? undefined : mergeGeometries(parts, false);
  for (const part of parts) part.dispose();
  for (const shape of Object.values(shapes)) shape.dispose();
  quay.dispose();
  merged?.computeBoundingSphere();
  return merged;
}

export interface ShoreProps {
  readonly lakeId: LakeId;
}

/**
 * The shore of one lake in its biome, as one mesh: reeds, stones, logs, boulders, or the
 * concrete quay of City River. Hidden while the lake lies beyond the loaded land, and gone
 * while the lake's own location is in the scene, which brings its shore itself.
 */
export function Shore({ lakeId }: ShoreProps) {
  const replaced = useLocationStore((state) => state.loaded[lakeLocation(lakeId)] !== undefined);
  const geometry = useMemo(() => buildShore(lakeId), [lakeId]);
  useEffect(
    () => () => {
      geometry?.dispose();
    },
    [geometry],
  );
  const mesh = useRef<Mesh>(null);
  const center = lakeSite(lakeId).center;

  useFrame(({ camera }) => {
    const current = mesh.current;
    if (current === null) return;
    const reach =
      QUALITY_PRESETS[useWorldStore.getState().quality].loadRadius + SHORE_MARGIN_METERS;
    const dx = camera.position.x - center.x;
    const dz = camera.position.z - center.z;
    current.visible = dx * dx + dz * dz < reach * reach;
  });

  if (geometry === undefined || replaced) return null;
  return (
    <mesh
      ref={mesh}
      geometry={geometry}
      material={VERTEX_COLOR_MATERIAL}
      castShadow
      receiveShadow
    />
  );
}
