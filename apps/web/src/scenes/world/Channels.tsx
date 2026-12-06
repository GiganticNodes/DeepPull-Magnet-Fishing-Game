import { useParent } from '@playcanvas/react/hooks';
import { useEffect, useLayoutEffect, useMemo } from 'react';

import { BRIDGE_CREEK, lakeLocation } from '../../assets/manifest.ts';
import { useEngine } from '../../engine/host/engine-context.ts';
import { linearColor } from '../../engine/math/color.ts';
import { MeshEntity } from '../../engine/scene/Group.tsx';
import type { MeshArrays } from '../../engine/scene/mesh-data.ts';
import { SharedMaterial } from '../../engine/scene/shared-material.ts';
import { useLocationStore } from '../../state/location-store.ts';
import { CHANNEL_STRIP_STEP_METERS } from '../../systems/locations/channel-collider.ts';
import {
  buildChannelGround,
  buildChannelWater,
  type ChannelStrip,
  type StripMesh,
} from '../../systems/locations/channel-mesh.ts';
import {
  CHANNEL_TAPER_METERS,
  PLACEHOLDER_CREEK,
  channelWaterLevel,
} from '../../systems/locations/channel-water.ts';
import {
  frameToWorld,
  type LocationFrame,
  type SectionPoint,
} from '../../systems/locations/location-data.ts';
import {
  LAKE_AREA_RADIUS_METERS,
  channelCorridors,
  type ChannelCorridor,
} from '../../systems/world-layout.ts';
import { createChannelMaterial } from '../lake/location-build.ts';
import type { WaterStyleId } from '../water/water-look.ts';
import { createWaterSurface, type WaterBasin } from '../water/water-surfaces.ts';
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

/** The rows of the drawn strip are the rows of its collider (`channel-collider.ts`). */
const STRIP_STEP_METERS = CHANNEL_STRIP_STEP_METERS;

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

/** One mesh of the triangles of several (unindexed, as the strips are). */
function mergeArrays(list: readonly MeshArrays[]): MeshArrays {
  const positions = new Float32Array(list.reduce((sum, item) => sum + item.positions.length, 0));
  const normals = new Float32Array(positions.length);
  let at = 0;
  for (const item of list) {
    positions.set(item.positions, at);
    if (item.normals instanceof Float32Array) normals.set(item.normals, at);
    at += item.positions.length;
  }
  return { positions, normals };
}

/** The water of a channel: both sides in one surface, and the shore its reflections see. */
interface ChannelWaterMesh {
  readonly key: string;
  readonly data: MeshArrays;
  readonly basin: WaterBasin;
}

/** The shore of a channel's water: along the corridor, as wide as its water reaches. */
function channelBasin(frame: LocationFrame, positions: Float32Array): WaterBasin {
  const center = frameToWorld(frame, 0, 0);
  const along = frameToWorld(frame, 1, 0);
  const ax = along.x - center.x;
  const az = along.z - center.z;
  let halfWidth = 0;
  for (let index = 0; index + 2 < positions.length; index += 3) {
    const dx = (positions[index] ?? 0) - center.x;
    const dz = (positions[index + 2] ?? 0) - center.z;
    // Distance from the middle line of the channel.
    halfWidth = Math.max(halfWidth, Math.abs(dx * -az + dz * ax));
  }
  return { kind: 'channel', x: center.x, z: center.z, ax, az, halfWidth };
}

/** Draws a channel's water with the shared water of `scenes/water`. */
function ChannelWater({
  water,
  level,
  style,
}: {
  readonly water: ChannelWaterMesh;
  readonly level: number;
  readonly style: WaterStyleId;
}) {
  const { app } = useEngine();
  const parent = useParent();
  useLayoutEffect(() => {
    const surface = createWaterSurface(app, water.data, {
      name: `channel-${water.key}`,
      style,
      level,
      basin: water.basin,
      band: true,
    });
    parent.addChild(surface.entity);
    return surface.dispose;
  }, [app, parent, water, level, style]);
  return null;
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
      taper: CHANNEL_TAPER_METERS,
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
): { readonly ground: readonly ChannelMesh[]; readonly water: ChannelWaterMesh | undefined } {
  const meshes = useMemo(() => {
    if (corridor === undefined || parts === undefined) return { ground: [], water: undefined };
    const frame = { origin: corridor.origin, heading: corridor.heading };
    const built = buildMeshes(frame, corridor, parts, innerRadius, waterLevel, urban);
    const data = mergeArrays(built.filter((mesh) => mesh.water).map((mesh) => mesh.data));
    return {
      ground: built.filter((mesh) => !mesh.water),
      water: { key: `${corridor.id}:water`, data, basin: channelBasin(frame, data.positions) },
    };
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
  const creekLevel = channelWaterLevel('creek', creekLocation);
  const riverLevel = channelWaterLevel('river', cityRiver);
  const creekMeshes = useChannel(
    creek,
    creekParts,
    creekLocation === undefined ? 0 : LAKE_AREA_RADIUS_METERS,
    creekLevel,
    false,
  );
  const riverMeshes = useChannel(river, riverParts, LAKE_AREA_RADIUS_METERS, riverLevel, true);
  return (
    <>
      {[...creekMeshes.ground, ...riverMeshes.ground].map((mesh) => (
        <MeshEntity
          key={mesh.key}
          name={`channel-${mesh.key}`}
          mesh={mesh.data}
          material={CHANNEL_MATERIAL}
          receiveShadows
        />
      ))}
      {creekMeshes.water === undefined ? null : (
        <ChannelWater water={creekMeshes.water} level={creekLevel} style="creek" />
      )}
      {riverMeshes.water === undefined ? null : (
        <ChannelWater water={riverMeshes.water} level={riverLevel} style="river" />
      )}
    </>
  );
}
