import { CREEK_TOWARD_METERS } from '@deeppull/game-data';
import { BLEND_NORMAL, Color, StandardMaterial } from 'playcanvas';
import { useEffect, useMemo } from 'react';

import { BRIDGE_CREEK, lakeLocation } from '../../assets/manifest.ts';
import { linearColor } from '../../engine/math/color.ts';
import { MeshEntity } from '../../engine/scene/Group.tsx';
import type { MeshArrays } from '../../engine/scene/mesh-data.ts';
import { SharedMaterial } from '../../engine/scene/shared-material.ts';
import { useLocationStore } from '../../state/location-store.ts';
import {
  buildChannelGround,
  buildChannelWater,
  type ChannelStrip,
  type StripMesh,
} from '../../systems/locations/channel-mesh.ts';
import type { LocationFrame, SectionPoint } from '../../systems/locations/location-data.ts';
import {
  LAKE_AREA_RADIUS_METERS,
  WATER_LEVEL,
  channelCorridors,
  type ChannelCorridor,
} from '../../systems/world-layout.ts';
import { createChannelMaterial } from '../lake/location-build.ts';
import { openGroundHole } from './ground-holes.ts';

/**
 * The channels of the region (ADR 0008 seams): the creek under the weight limited bridge and
 * the City River beyond its lake area. Each is a strip with the cross section of its location,
 * running from the location's disc out along the corridor of `world-layout.ts`, with its water;
 * the region terrain leaves a hole for it. The cross sections come from the locations' layouts:
 * the creek ends the asset pipeline measured on the Bridge Creek ground, and the City River's
 * own `river.crossSection`. Without the Bridge Creek location the creek runs straight under the
 * placeholder bridge with a placeholder bed; the City River continues only once its location is
 * in the scene.
 */

/** The placeholder creek under the placeholder bridge: a plain bed in the creek's corridor. */
const PLACEHOLDER_CREEK: readonly SectionPoint[] = [
  [CREEK_TOWARD_METERS[0], 0],
  [-3, -0.15],
  [-1.8, -0.9],
  [1.8, -0.9],
  [3, -0.15],
  [CREEK_TOWARD_METERS[1], 0],
];
const PLACEHOLDER_CREEK_WATER_LEVEL = -0.6;
const RIVER_WATER_LEVEL = WATER_LEVEL;

const STRIP_STEP_METERS = 6;
const TAPER_METERS = 40;

type Linear = readonly [number, number, number];

/** The vertex colors of the channels, linear as vertex colors are. */
const BANK = linearColor('#6f7a4a');
const MUD = linearColor('#6a5a42');
const BED = linearColor('#4f4636');
const STONE = linearColor('#8d8b84');
const PAVING = linearColor('#9a958c');
const BRICK = linearColor('#8a5a46');

/** The color of a segment of a cross section: grass banks, mud, bed, stone walls, paving. */
function segmentColor(
  a: SectionPoint,
  b: SectionPoint,
  waterLevel: number,
  urban: boolean,
): Linear {
  const low = Math.min(a[1], b[1]);
  const vertical = Math.abs(b[0] - a[0]) < 0.05;
  if (urban) {
    if (vertical) return STONE;
    if (low < waterLevel - 0.6) return BED;
    if (low < waterLevel + 0.3) return MUD;
    const flat = Math.abs(b[1] - a[1]) < 0.12;
    if (flat && low > 1) return BRICK;
    if (flat && Math.abs(low) < 0.05 && b[0] <= 0) return PAVING;
    return flat || low < 0.2 ? BANK : STONE;
  }
  if (low < waterLevel) return BED;
  return low < -0.3 ? MUD : BANK;
}

function geometryOf(mesh: StripMesh, color?: (segment: number) => Linear): MeshArrays {
  if (color === undefined) return { positions: mesh.positions, normals: mesh.normals };
  const colors = new Float32Array(mesh.segments.length * 3);
  for (const [index, segment] of mesh.segments.entries()) {
    const [r, g, b] = color(segment);
    colors[index * 3] = r;
    colors[index * 3 + 1] = g;
    colors[index * 3 + 2] = b;
  }
  return { positions: mesh.positions, normals: mesh.normals, colors };
}

const WATER_MATERIAL = new SharedMaterial('channel-water', () => {
  const material = new StandardMaterial();
  material.name = 'channel-water';
  material.diffuse = new Color().fromString('#466f6c');
  material.useMetalness = true;
  material.metalness = 0;
  // three's roughness 0.12.
  material.gloss = 0.88;
  material.blendType = BLEND_NORMAL;
  material.opacity = 0.86;
  material.update();
  return material;
});

/** The ground of every channel: vertex colors, both faces drawn (`location-build.ts`). */
const CHANNEL_MATERIAL = new SharedMaterial('channel-ground', createChannelMaterial);

/** A mesh of a channel: its ground, with vertex colors, or its water. */
interface ChannelMesh {
  readonly key: string;
  readonly data: MeshArrays;
  readonly water: boolean;
}

interface ChannelPart {
  readonly section: readonly SectionPoint[];
  readonly side: 1 | -1;
}

/** The ground and water meshes of a channel, from its parts (one per side). */
function buildMeshes(
  frame: LocationFrame,
  corridor: ChannelCorridor,
  parts: readonly ChannelPart[],
  innerRadius: number,
  waterLevel: number,
  urban: boolean,
): ChannelMesh[] {
  return parts.flatMap(({ section, side }, index) => {
    const strip: ChannelStrip = {
      frame,
      section,
      side,
      innerRadius,
      length: corridor.halfLength,
      step: STRIP_STEP_METERS,
      taper: TAPER_METERS,
    };
    const ground = geometryOf(buildChannelGround(strip), (segment) =>
      segmentColor(section[segment] ?? [0, 0], section[segment + 1] ?? [0, 0], waterLevel, urban),
    );
    const water = geometryOf(buildChannelWater(strip, waterLevel));
    return [
      { key: `${corridor.id}:${index}:ground`, data: ground, water: false },
      { key: `${corridor.id}:${index}:water`, data: water, water: true },
    ];
  });
}

function useChannel(
  corridor: ChannelCorridor | undefined,
  parts: readonly ChannelPart[] | undefined,
  innerRadius: number,
  waterLevel: number,
  urban: boolean,
): readonly ChannelMesh[] {
  const meshes = useMemo(() => {
    if (corridor === undefined || parts === undefined) return [];
    const frame = { origin: corridor.origin, heading: corridor.heading };
    return buildMeshes(frame, corridor, parts, innerRadius, waterLevel, urban);
  }, [corridor, parts, innerRadius, waterLevel, urban]);
  useEffect(() => {
    if (corridor === undefined || parts === undefined) return undefined;
    const toward = parts.flatMap(({ section }) => section.map(([value]) => value));
    return openGroundHole(`channel:${corridor.id}`, {
      kind: 'strip',
      x: corridor.origin.x,
      z: corridor.origin.z,
      heading: corridor.heading,
      across: [-corridor.halfLength, corridor.halfLength],
      toward: [Math.min(...toward), Math.max(...toward)],
    });
  }, [corridor, parts]);
  return meshes;
}

const PLACEHOLDER_CREEK_PARTS: readonly ChannelPart[] = [
  { section: PLACEHOLDER_CREEK, side: -1 },
  { section: PLACEHOLDER_CREEK, side: 1 },
];

export function Channels() {
  const corridors = channelCorridors();
  const creek = corridors.find((corridor) => corridor.id === 'creek');
  const river = corridors.find((corridor) => corridor.id === 'river');
  const creekLocation = useLocationStore((state) => state.loaded[BRIDGE_CREEK]);
  const creekEnds = creekLocation?.data.creek ?? undefined;
  const creekParts = useMemo(
    () =>
      creekEnds === undefined
        ? PLACEHOLDER_CREEK_PARTS
        : ([
            { section: creekEnds.left, side: -1 },
            { section: creekEnds.right, side: 1 },
          ] satisfies readonly ChannelPart[]),
    [creekEnds],
  );
  const cityRiver = useLocationStore((state) => state.loaded[lakeLocation(3)]);
  const riverSection = cityRiver?.data.river?.crossSection;
  const riverParts = useMemo(
    () =>
      riverSection === undefined
        ? undefined
        : ([
            { section: riverSection, side: -1 },
            { section: riverSection, side: 1 },
          ] satisfies readonly ChannelPart[]),
    [riverSection],
  );
  const creekMeshes = useChannel(
    creek,
    creekParts,
    creekLocation === undefined ? 0 : LAKE_AREA_RADIUS_METERS,
    creekLocation?.data.water.level ?? PLACEHOLDER_CREEK_WATER_LEVEL,
    false,
  );
  const riverMeshes = useChannel(
    river,
    riverParts,
    LAKE_AREA_RADIUS_METERS,
    cityRiver?.data.water.level ?? RIVER_WATER_LEVEL,
    true,
  );
  return (
    <>
      {[...creekMeshes, ...riverMeshes].map((mesh) => (
        <MeshEntity
          key={mesh.key}
          name={`channel-${mesh.key}`}
          mesh={mesh.data}
          material={mesh.water ? WATER_MATERIAL : CHANNEL_MATERIAL}
          receiveShadows={!mesh.water}
        />
      ))}
    </>
  );
}
