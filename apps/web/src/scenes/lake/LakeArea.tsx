import type { LakeId } from '@deeppull/game-data';

import { lakeLocation } from '../../assets/manifest.ts';
import { MeshEntity } from '../../engine/scene/Group.tsx';
import { lakeSite } from '../../systems/world-layout.ts';
import { UNIT_CYLINDER, UNIT_PLANE, WORLD_COLORS, flatMaterial } from '../shared/materials.ts';
import { LocationScene } from './LocationScene.tsx';

export interface LakeAreaProps {
  readonly lakeId: LakeId;
}

/** The placeholder of a lake: its water square where `lakeSite` puts it and the angler's post. */
function PlaceholderLake({ lakeId }: LakeAreaProps) {
  const site = lakeSite(lakeId);
  return (
    <>
      <MeshEntity
        name={`lake-${lakeId}-water`}
        mesh={UNIT_PLANE}
        material={flatMaterial(WORLD_COLORS.water)}
        position={[site.center.x, site.waterLevel + 0.02, site.center.z]}
        rotation={[0, site.heading, 0]}
        scale={[site.size, 1, site.size]}
        receiveShadows
      />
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
 * on the water (grid overlay, fishing camera, cast and result animations, the water shader) come
 * with the rest of Task 4.
 */
export function LakeArea({ lakeId }: LakeAreaProps) {
  return (
    <LocationScene slug={lakeLocation(lakeId)}>
      <PlaceholderLake lakeId={lakeId} />
    </LocationScene>
  );
}
