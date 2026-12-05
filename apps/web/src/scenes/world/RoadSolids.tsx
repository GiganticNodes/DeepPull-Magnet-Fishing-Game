import { BRIDGE_CREEK } from '../../assets/manifest.ts';
import { Suspense, useEffect, useMemo, useState } from 'react';

import { useSlotModel, type LoadedModel } from '../../assets/loaders.ts';
import { useFrame } from '../../engine/host/engine-context.ts';
import { usePhysics } from '../../engine/physics/physics-context.ts';
import { useLocationStore } from '../../state/location-store.ts';
import { solidGroups } from '../../systems/collision/collision-groups.ts';
import { placeSolid } from '../../systems/collision/solid-placement.ts';
import {
  ROAD_FURNITURE_SOLIDS,
  SLOT_SOLIDS,
  type SolidRule,
} from '../../systems/collision/solid-rules.ts';
import type { SolidGeometry } from '../../systems/collision/solid-shapes.ts';
import { roadFencePanels } from '../../systems/placement/road-fences.ts';
import {
  FENCE_PANEL_METERS,
  lampPosts,
  roadSigns,
  type RoadSign,
} from '../../systems/terrain/furniture.ts';
import {
  buildFenceGeometry,
  buildLampPostGeometry,
  buildNarrowSignGeometry,
  buildWeightSignGeometry,
} from './prop-geometries.ts';
import { measuredShape, modelGeometry } from './solid-colliders.ts';
import { StaticSolids, type PlacedSolid } from './static-solids.ts';

/** The triangles of a placeholder built from arrays (a triangle list without indices). */
function arraysGeometry(build: () => { readonly positions: Float32Array }) {
  let built: SolidGeometry | undefined;
  return (): SolidGeometry => {
    built ??= { positions: build().positions };
    return built;
  };
}

const LAMP_POST = arraysGeometry(buildLampPostGeometry);
const FENCE = arraysGeometry(buildFenceGeometry);
const WEIGHT_SIGN = arraysGeometry(buildWeightSignGeometry);
const NARROW_SIGN = arraysGeometry(buildNarrowSignGeometry);

/** The street lamps and fence panels along the roads, drawn by `RoadFurniture`. */
function furnitureSolids(): PlacedSolid[] {
  const placed: PlacedSolid[] = [];
  const lampRule = ROAD_FURNITURE_SOLIDS.lampPost;
  const lamp = measuredShape(LAMP_POST, lampRule, LAMP_POST);
  if (lamp !== undefined) {
    for (const [index, pose] of lampPosts().entries()) {
      const solid = placeSolid(lamp, { ...pose, yaw: pose.heading, scale: 1 });
      if (solid !== undefined) {
        placed.push({ key: `lamp:${index}`, solid, groups: solidGroups(lampRule.size) });
      }
    }
  }
  const fenceRule = ROAD_FURNITURE_SOLIDS.fence;
  const fence = measuredShape(FENCE, fenceRule, FENCE);
  if (fence !== undefined) {
    for (const [index, panel] of roadFencePanels().entries()) {
      const solid = placeSolid(fence, {
        ...panel,
        yaw: panel.heading,
        scale: 1,
        stretch: panel.length / FENCE_PANEL_METERS,
      });
      if (solid !== undefined) {
        placed.push({ key: `fence:${index}`, solid, groups: solidGroups(fenceRule.size) });
      }
    }
  }
  return placed;
}

/** The road signs of `Landmarks`, measured from their models when loaded, else placeholders. */
function signSolids(
  signs: readonly RoadSign[],
  models: { readonly weight: LoadedModel | undefined; readonly narrow: LoadedModel | undefined },
): PlacedSolid[] {
  const placed: PlacedSolid[] = [];
  for (const sign of signs) {
    const weight = sign.kind === 'weightLimit';
    const rule: SolidRule | undefined =
      SLOT_SOLIDS[weight ? 'sign-weight-limit' : 'sign-narrow-road'];
    if (rule === undefined) continue;
    const model = weight ? models.weight : models.narrow;
    const placeholder = weight ? WEIGHT_SIGN : NARROW_SIGN;
    const shape =
      model === undefined
        ? measuredShape(placeholder, rule, placeholder)
        : measuredShape(model, rule, () => modelGeometry(model));
    if (shape === undefined) continue;
    const solid = placeSolid(shape, { ...sign.pose, yaw: sign.pose.heading, scale: 1 });
    if (solid === undefined) continue;
    placed.push({
      key: `sign:${sign.kind}:${sign.pose.x.toFixed(1)}:${sign.pose.z.toFixed(1)}`,
      solid,
      groups: solidGroups(rule.size),
    });
  }
  return placed;
}

/**
 * The signs of the roads, once their models have loaded. While the Bridge Creek location is in
 * the scene it brings the weight limit signs itself (`Landmarks` hides its own), and its
 * colliders come with it.
 */
function SignSolids({ onChange }: { readonly onChange: (items: readonly PlacedSolid[]) => void }) {
  const creekMounted = useLocationStore((state) => state.loaded[BRIDGE_CREEK] !== undefined);
  const weight = useSlotModel('sign-weight-limit');
  const narrow = useSlotModel('sign-narrow-road');
  const items = useMemo(
    () =>
      signSolids(
        roadSigns().filter((sign) => !creekMounted || sign.kind !== 'weightLimit'),
        { weight, narrow },
      ),
    [creekMounted, weight, narrow],
  );
  useEffect(() => {
    onChange(items);
    return () => {
      onChange([]);
    };
  }, [items, onChange]);
  return null;
}

/**
 * The colliders of the road furniture (street lamps, fences, road signs), around the player and
 * the vehicle only. Mounted in the region, inside the physics world.
 */
export function RoadSolids() {
  const physics = usePhysics();
  const solids = useMemo(() => new StaticSolids(physics), [physics]);
  useEffect(
    () => () => {
      solids.dispose();
    },
    [solids],
  );
  const furniture = useMemo(furnitureSolids, []);
  const [signs, setSigns] = useState<readonly PlacedSolid[]>([]);
  useEffect(() => {
    solids.setItems([...furniture, ...signs]);
  }, [solids, furniture, signs]);
  useFrame(({ elapsed }) => {
    solids.update(elapsed);
  });
  return (
    <Suspense fallback={null}>
      <SignSolids onChange={setSigns} />
    </Suspense>
  );
}
