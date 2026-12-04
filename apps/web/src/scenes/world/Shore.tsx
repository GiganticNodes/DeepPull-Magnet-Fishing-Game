import type { LakeId } from '@deeppull/game-data';
import { Mat4, Quat, Vec3, type Entity } from 'playcanvas';
import { useMemo, useRef } from 'react';

import { useFrame } from '../../engine/host/engine-context.ts';
import { quatFromEuler } from '../../engine/math/euler.ts';
import { MeshEntity } from '../../engine/scene/Group.tsx';
import { lakeLocation } from '../../assets/manifest.ts';
import { useLocationStore } from '../../state/location-store.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { QUALITY_PRESETS } from '../../systems/quality.ts';
import { quayBlocks, shoreProps } from '../../systems/terrain/shores.ts';
import { lakeSite } from '../../systems/world-layout.ts';
import { VERTEX_COLOR_MATERIAL } from '../shared/materials.ts';
import { mergeParts, transformParts, type PartsGeometry } from './low-poly.ts';
import { buildQuayGeometry, buildShoreGeometries } from './prop-geometries.ts';

/** A shore stays drawn this far past the load radius, so it never pops in at the fog's edge. */
const SHORE_MARGIN_METERS = 80;

const MATRIX = new Mat4();
const POSITION = new Vec3();
const ROTATION = new Quat();
const SCALE = new Vec3();
const CAMERA = new Vec3();

function placed(
  source: PartsGeometry,
  x: number,
  y: number,
  z: number,
  heading: number,
  scale: readonly [number, number, number],
): PartsGeometry {
  MATRIX.setTRS(
    POSITION.set(x, y, z),
    quatFromEuler(ROTATION, 0, heading, 0, 'XYZ'),
    SCALE.set(scale[0], scale[1], scale[2]),
  );
  return transformParts(source, MATRIX);
}

/** Every shore prop and quay block of a lake merged into one geometry. */
export function buildShore(lakeId: LakeId): PartsGeometry | undefined {
  const shapes = buildShoreGeometries();
  const quay = buildQuayGeometry();
  const parts: PartsGeometry[] = [];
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
  return parts.length === 0 ? undefined : mergeParts(parts);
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
  const mesh = useRef<Entity | null>(null);
  const center = lakeSite(lakeId).center;

  useFrame(({ camera }) => {
    const current = mesh.current;
    if (current === null) return;
    const reach =
      QUALITY_PRESETS[useWorldStore.getState().quality].loadRadius + SHORE_MARGIN_METERS;
    CAMERA.copy(camera.getPosition());
    const dx = CAMERA.x - center.x;
    const dz = CAMERA.z - center.z;
    current.enabled = dx * dx + dz * dz < reach * reach;
  });

  if (geometry === undefined || replaced) return null;
  return (
    <MeshEntity
      ref={mesh}
      name={`shore-${lakeId}`}
      mesh={geometry}
      material={VERTEX_COLOR_MATERIAL}
      castShadows
      receiveShadows
    />
  );
}
