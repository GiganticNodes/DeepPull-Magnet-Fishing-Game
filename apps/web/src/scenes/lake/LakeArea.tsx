import type { LakeId } from '@deeppull/game-data';
import { useParent } from '@playcanvas/react/hooks';
import { Quat } from 'playcanvas';
import { useLayoutEffect } from 'react';

import { lakeLocation } from '../../assets/manifest.ts';
import { useEngine } from '../../engine/host/engine-context.ts';
import { quatFromEuler } from '../../engine/math/euler.ts';
import { MeshEntity } from '../../engine/scene/Group.tsx';
import type { MeshArrays } from '../../engine/scene/mesh-data.ts';
import { placeholderWaterLevel } from '../../systems/locations/water-surface.ts';
import { lakeSite } from '../../systems/world-layout.ts';
import { UNIT_CYLINDER, WORLD_COLORS, flatMaterial } from '../shared/materials.ts';
import { styleOfLake } from '../water/water-look.ts';
import { createWaterSurface } from '../water/water-surfaces.ts';
import { LocationScene } from './LocationScene.tsx';

export interface LakeAreaProps {
  readonly lakeId: LakeId;
}

/** A flat square of water `size` meters wide around its center, facing up. */
export function placeholderWaterArrays(size: number): MeshArrays {
  const h = size / 2;
  return {
    positions: new Float32Array([-h, 0, -h, -h, 0, h, h, 0, h, h, 0, -h]),
    normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
  };
}

/** The placeholder's square of water, with the shared water of `scenes/water`. */
function PlaceholderWater({ lakeId }: LakeAreaProps) {
  const { app } = useEngine();
  const parent = useParent();
  useLayoutEffect(() => {
    const site = lakeSite(lakeId);
    const level = placeholderWaterLevel(lakeId);
    const water = createWaterSurface(app, placeholderWaterArrays(site.size), {
      name: `lake-${lakeId}-water`,
      style: styleOfLake(lakeId),
      level,
      basin: { kind: 'round', x: site.center.x, z: site.center.z, radius: site.size / 2 },
      // A square in the open: no shore of its own to wet.
      band: false,
    });
    water.entity.setLocalPosition(site.center.x, level, site.center.z);
    water.entity.setLocalRotation(quatFromEuler(new Quat(), 0, site.heading, 0));
    parent.addChild(water.entity);
    return water.dispose;
  }, [app, parent, lakeId]);
  return null;
}

/** The placeholder of a lake: its water square where `lakeSite` puts it and the angler's post. */
function PlaceholderLake({ lakeId }: LakeAreaProps) {
  const site = lakeSite(lakeId);
  return (
    <>
      <PlaceholderWater lakeId={lakeId} />
      <MeshEntity
        name={`lake-${lakeId}-post`}
        mesh={UNIT_CYLINDER}
        material={flatMaterial(WORLD_COLORS.marker)}
        position={[site.fishingSpot.x, 0, site.fishingSpot.z]}
        scale={[0.4, 3, 0.4]}
        castShadows
      />
    </>
  );
}

/**
 * Slot of Task 4 (lake scenes and fishing on the water), mounted once per lake: the lake's
 * location built in Blender (`LocationScene`: ground, placements, water, colliders), which
 * streams in once the camera comes near or a trip heads there, or the placeholder square of
 * water and the angler's post while the location is missing, not yet asked for (beyond the
 * fog), or failed. While the location loads nothing stands in. The fishing interactions
 * on the water (grid overlay, fishing camera, cast and result animations) come with the rest
 * of Task 4.
 */
export function LakeArea({ lakeId }: LakeAreaProps) {
  return (
    <LocationScene slug={lakeLocation(lakeId)}>
      <PlaceholderLake lakeId={lakeId} />
    </LocationScene>
  );
}
