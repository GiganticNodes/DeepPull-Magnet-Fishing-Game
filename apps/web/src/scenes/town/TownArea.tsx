import { placeOf, TOWN_RADIUS_METERS } from '../../systems/world-layout.ts';
import { UNIT_CYLINDER, UNIT_DISC, WORLD_COLORS, flatMaterial } from '../shared/materials.ts';

const TOWN = placeOf(0);

/**
 * Slot of Task 3 (Town on foot and its characters). This placeholder marks Town: the square
 * around the junction and a post at the junction itself. Task 3 replaces it with the
 * buildings of the counters (PRD 5.4) and the characters, inside `TOWN_RADIUS_METERS` and off
 * the roads (`roadEdgeDistance`).
 */
export function TownArea() {
  return (
    <group position={[TOWN.x, 0, TOWN.z]}>
      <mesh
        geometry={UNIT_DISC}
        material={flatMaterial(WORLD_COLORS.townSquare)}
        position={[0, 0.01, 0]}
        scale={[TOWN_RADIUS_METERS, 1, TOWN_RADIUS_METERS]}
        receiveShadow
      />
      <mesh
        geometry={UNIT_CYLINDER}
        material={flatMaterial(WORLD_COLORS.marker)}
        scale={[0.6, 6, 0.6]}
        castShadow
      />
    </group>
  );
}
