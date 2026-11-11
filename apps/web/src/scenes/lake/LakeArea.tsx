import type { LakeId } from '@deeppull/game-data';

import { lakeSite } from '../../systems/world-layout.ts';
import { UNIT_CYLINDER, UNIT_PLANE, WORLD_COLORS, flatMaterial } from '../shared/materials.ts';

export interface LakeAreaProps {
  readonly lakeId: LakeId;
}

/**
 * Slot of Task 4 (lake scenes and fishing on the water), mounted once per lake. This
 * placeholder marks the lake: its water square where `lakeSite` puts it, and a post where the
 * angler stands. It sits on the flat placeholder ground, so the water is drawn just above
 * height 0; with the terrain of Task 1 the surface is at `site.waterLevel` over the lakebed.
 * Task 4 replaces it with the water shader, the shore, the jetty or crane pad, the grid
 * overlay (`lakeCellCenter`), and the fishing camera.
 */
export function LakeArea({ lakeId }: LakeAreaProps) {
  const site = lakeSite(lakeId);
  return (
    <>
      <mesh
        geometry={UNIT_PLANE}
        material={flatMaterial(WORLD_COLORS.water)}
        position={[site.center.x, 0.04, site.center.z]}
        rotation-y={site.heading}
        scale={[site.size, 1, site.size]}
        receiveShadow
      />
      <mesh
        geometry={UNIT_CYLINDER}
        material={flatMaterial(WORLD_COLORS.marker)}
        position={[site.fishingSpot.x, 0, site.fishingSpot.z]}
        scale={[0.4, 3, 0.4]}
        castShadow
      />
    </>
  );
}
