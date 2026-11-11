import { UNIT_CAPSULE, WORLD_COLORS, flatMaterial } from '../../scenes/shared/materials.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { lakeSite, type Place } from '../../systems/world-layout.ts';

/** Where the placeholder angler stands in Town: on the square, beside the junction. */
const TOWN_SPOT: Place = { x: 4, z: 6 };

/**
 * Slot of Task 3 (the player on foot). This placeholder is a capsule of a person's height at
 * the angler's spot of the lake or on the town square, shown while the player is on foot.
 * Task 3 replaces it with the player model on Rapier's kinematic character controller, the
 * third person camera, and the interaction prompt (ruling 4).
 */
export function PlayerRig() {
  const mode = useWorldStore((state) => state.mode);
  const area = useWorldStore((state) => state.area);
  const spot = area === 'road' || area === 0 ? TOWN_SPOT : lakeSite(area).fishingSpot;
  return (
    <mesh
      geometry={UNIT_CAPSULE}
      material={flatMaterial(WORLD_COLORS.player)}
      position={[spot.x, 0, spot.z]}
      scale={1.8}
      visible={mode === 'onFoot' && area !== 'road'}
      castShadow
    />
  );
}
