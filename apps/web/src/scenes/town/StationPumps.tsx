import { ModelSlot } from '../../assets/ModelSlot.tsx';
import { Group, MeshEntity } from '../../engine/scene/Group.tsx';
import { VERTEX_COLOR_MATERIAL } from '../shared/materials.ts';
import type { MergedParts } from './kit.ts';
import { FUEL_PUMP_POSES, stationModelHasPumps } from './town-layout.ts';

/**
 * The fuel pumps beside the placeholder fuel station. The station's model brings its own pumps
 * on its raised islands (`stationModelHasPumps`), so with the model shipped the separate pumps
 * are never drawn, not even while the station loads: drawn as well, they doubled the model's
 * pumps and sank half a meter into the islands.
 */
export function StationPumps({ pump }: { readonly pump: MergedParts }) {
  if (stationModelHasPumps()) return null;
  return (
    <>
      {FUEL_PUMP_POSES.map((pose, index) => (
        <Group
          key={index}
          name="fuel-pump"
          position={[pose.x, 0, pose.z]}
          rotation={[0, pose.heading, 0]}
        >
          <ModelSlot id="fuel-pump">
            <MeshEntity mesh={pump} material={VERTEX_COLOR_MATERIAL} castShadows />
          </ModelSlot>
        </Group>
      ))}
    </>
  );
}
