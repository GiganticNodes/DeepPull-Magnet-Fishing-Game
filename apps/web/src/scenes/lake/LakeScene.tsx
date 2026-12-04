import {
  GRID_SIZE,
  ZONES,
  forLake,
  lakeById,
  type LakeId,
  type PerZone,
} from '@deeppull/game-data';
import { useParent } from '@playcanvas/react/hooks';
import { Color, Entity, Quat, Vec3, type Material } from 'playcanvas';
import { useLayoutEffect, useMemo, useRef } from 'react';

import { loadImpostor } from '../../assets/impostors.ts';
import type { ImpostorModelId } from '../../assets/manifest.ts';
import { EngineCanvas } from '../../engine/host/EngineCanvas.tsx';
import { PerspectiveCamera } from '../../engine/host/PerspectiveCamera.tsx';
import { useEngine, useFrame } from '../../engine/host/engine-context.ts';
import { linearToSrgb } from '../../engine/math/color.ts';
import { quatFromEuler } from '../../engine/math/euler.ts';
import { aimLight, lightIntensity } from '../../engine/scene/scene-look.ts';
import type { LineStage } from '../../systems/fishing-flow.ts';
import { createSkyLook, skyLookAt } from '../../systems/time-of-day/sky-look.ts';
import {
  shownHour,
  shownRainStrength,
  shownWeather,
} from '../../systems/time-of-day/world-time.ts';
import type { WeatherMix } from '../../systems/weather/weather.ts';
import { useReducedMotion } from '../../systems/use-reduced-motion.ts';
import { ImpostorBatch } from '../world/impostor/impostor-batch.ts';
import { createImpostorMaterial } from '../world/impostor/impostor-material.ts';
import { LAKE_SUN_INTENSITY, createLakeLight, lakeLightInto, rgbOfHex } from './lake-light.ts';
import { MagnetLine, ROD_TIP } from './MagnetLine.tsx';
import {
  boxMesh,
  coneMesh,
  cylinderMesh,
  flatPlaneMesh,
  flatRingMesh,
  gridMesh,
  litMaterial,
  meshEntity,
  unlitMaterial,
} from './lake-meshes.ts';
import { GEAR_COLORS, LAKE_PALETTES, type LakePalette } from './palette.ts';

export interface LakeSceneProps {
  readonly lakeId: LakeId;
  /** The stage of the cast. The fishing flow derives it from the transaction state. */
  readonly stage: LineStage;
  /** How hard a stuck object strains the line: 0 to 3. */
  readonly strain: 0 | 1 | 2 | 3;
  /** The cell the player aims at. */
  readonly target: { readonly column: number; readonly row: number } | undefined;
  /** Cells where other anglers cast just now, on the shared lake (public events). */
  readonly ripples?: readonly { readonly column: number; readonly row: number }[];
}

/** One lake cell is 2 meters wide: the lake is a 24 meter square around the origin. */
const CELL_METERS = 2;
const LAKE_METERS = GRID_SIZE * CELL_METERS;
const CAMERA_POSITION: readonly [number, number, number] = [0, 13.5, 26];
const CAMERA_TARGET: readonly [number, number, number] = [0, 0, 1.5];
/** React Three Fiber's default camera planes, which the view kept. */
const CAMERA_NEAR = 0.1;
const CAMERA_FAR = 1_000;

/** three's directional light: from this point toward the origin (`lake-light.ts`). */
const SUN_POSITION: readonly [number, number, number] = [9, 16, 7];

/** The foot of the rod on the jetty. */
const ROD_FOOT: readonly [number, number, number] = [0.5, 0.3, 13];

/** The center of a cell on the water. Row 0 is the far shore, row 11 the jetty side. */
function cellCenter(column: number, row: number): readonly [number, number, number] {
  const half = LAKE_METERS / 2;
  return [(column + 0.5) * CELL_METERS - half, 0, (row + 0.5) * CELL_METERS - half];
}

/** Position, rotation, and length of a thin bar between two points. */
function barBetween(
  from: readonly [number, number, number],
  to: readonly [number, number, number],
) {
  const start = new Vec3(...from);
  const direction = new Vec3(...to).sub(start);
  const length = direction.length();
  const middle = start.clone().add(direction.clone().mulScalar(0.5));
  return {
    position: [middle.x, middle.y, middle.z] as const,
    quaternion: new Quat().setFromDirections(Vec3.UP, direction.mulScalar(1 / length)),
    length,
  };
}

const ROD = barBetween(ROD_FOOT, ROD_TIP);

/** Where the low poly scenery of the far bank stands: x, z, and height of each piece. */
const SCENERY: readonly (readonly [number, number, number])[] = [
  [-17, -15, 3.2],
  [-12, -17, 4.1],
  [-6, -16, 2.8],
  [1, -18, 3.6],
  [8, -16, 4.4],
  [14, -17, 3],
  [18, -13, 3.8],
  [-18, -8, 2.9],
  [18, -5, 3.3],
];

/**
 * The tree whose baked picture stands on the far bank of a lake with woods behind it. The other
 * lakes keep simple shapes there: roofs or rock.
 */
const FAR_BANK_TREES: Partial<Record<LakeId, ImpostorModelId>> = {
  1: 'tree-broadleaf',
  2: 'tree-conifer',
};

/** How tall a tree of the far bank stands per meter of its `SCENERY` height. */
const FAR_BANK_TREE_SHARE = 1.6;

/** Earlier than any distance: the far bank's trees are faded in from the start. */
const ALWAYS_FADED_IN = -1e6;

/** The materials a piece of the scene made, destroyed with it. */
interface Owned {
  readonly entities: Entity[];
  readonly materials: Material[];
}

/** Adds an entity under `parent` and remembers it for the cleanup. */
function adopt(owned: Owned, parent: Entity, entity: Entity): Entity {
  parent.addChild(entity);
  owned.entities.push(entity);
  return entity;
}

function release(owned: Owned): void {
  for (const entity of owned.entities) entity.destroy();
  for (const material of owned.materials) material.destroy();
}

/**
 * The water in its three zones, the bank around it, the land behind, the grid of the cells, the
 * far bank (simple shapes in the colors of the lake), and the jetty with the rod.
 */
function Scenery({
  palette,
  trees,
}: {
  readonly palette: LakePalette;
  /** True when the far bank shows trees (`FarBankTrees`) instead of shapes. */
  readonly trees: boolean;
}) {
  const { app } = useEngine();
  const parent = useParent();
  useLayoutEffect(() => {
    const device = app.graphicsDevice;
    const owned: Owned = { entities: [], materials: [] };
    const lit = (color: string, flat: boolean) => {
      const material = litMaterial(color, flat);
      owned.materials.push(material);
      return material;
    };

    // The lakebed.
    adopt(
      owned,
      parent,
      meshEntity(app, 'land', flatPlaneMesh(device, 120, 120), lit(palette.land, false)),
    ).setLocalPosition(0, -0.08, 0);
    adopt(
      owned,
      parent,
      meshEntity(
        app,
        'bank',
        flatPlaneMesh(device, LAKE_METERS + 3, LAKE_METERS + 3),
        lit(palette.bank, false),
      ),
    ).setLocalPosition(0, -0.04, 0);
    const waters: PerZone<string> = [palette.shallows, palette.midwater, palette.depths];
    for (const zone of ZONES) {
      // A zone is the square of all cells at least `minRing` cells from the shore.
      const side = (GRID_SIZE - 2 * zone.minRing) * CELL_METERS;
      adopt(
        owned,
        parent,
        meshEntity(
          app,
          `zone-${zone.id}`,
          flatPlaneMesh(device, side, side),
          lit(waters[zone.id], false),
        ),
      ).setLocalPosition(0, zone.id * 0.01, 0);
    }
    const gridMaterial = unlitMaterial(GEAR_COLORS.gridLine, 0.22);
    owned.materials.push(gridMaterial);
    adopt(
      owned,
      parent,
      meshEntity(app, 'grid', gridMesh(device, LAKE_METERS, GRID_SIZE), gridMaterial),
    ).setLocalPosition(0, 0.04, 0);

    // The far bank, where it has no trees.
    const backdrop = lit(palette.backdrop, true);
    for (const [x, z, height] of trees ? [] : SCENERY) {
      adopt(
        owned,
        parent,
        meshEntity(app, 'backdrop', coneMesh(device, height * 0.42, height, 6), backdrop),
      ).setLocalPosition(x, height / 2, z);
    }

    // The jetty the angler stands on, with the rod.
    adopt(
      owned,
      parent,
      meshEntity(app, 'jetty', boxMesh(device, 2.6, 0.3, 3.6), lit(GEAR_COLORS.jetty, true)),
    ).setLocalPosition(0, 0.12, 13.4);
    const rod = adopt(
      owned,
      parent,
      meshEntity(
        app,
        'rod',
        cylinderMesh(device, 0.04, 0.07, ROD.length, 6),
        lit(GEAR_COLORS.rod, true),
      ),
    );
    rod.setLocalPosition(...ROD.position);
    rod.setLocalRotation(ROD.quaternion);

    return () => {
      release(owned);
    };
  }, [app, parent, palette, trees]);
  return null;
}

/**
 * The trees of the far bank: the baked impostors of the open world (`scenes/world/impostor/`),
 * one instanced quad each, lit by the view's sun. They appear once their atlases load; until
 * then, or if they fail, the bank stays bare.
 */
function FarBankTrees({ tree }: { readonly tree: ImpostorModelId }) {
  const { app } = useEngine();
  const parent = useParent();
  useLayoutEffect(() => {
    let disposed = false;
    let dispose: (() => void) | undefined;
    void loadImpostor(app, tree).then((impostor) => {
      if (disposed || impostor === undefined) return;
      const material = createImpostorMaterial(app.graphicsDevice, impostor);
      const batch = new ImpostorBatch(app, material, 'far-bank-trees', SCENERY.length);
      const modelHeight = Math.max(1e-3, impostor.data.max[1] - impostor.data.min[1]);
      batch.begin();
      SCENERY.forEach(([x, z, height], index) => {
        const scale = (height * FAR_BANK_TREE_SHARE) / modelHeight;
        batch.push(
          x,
          -impostor.data.min[1] * scale,
          z,
          index * 2.4,
          scale,
          ALWAYS_FADED_IN,
          1,
          index * 97.3,
        );
      });
      batch.end();
      parent.addChild(batch.entity);
      dispose = () => {
        batch.dispose();
        material.destroy();
      };
    });
    return () => {
      disposed = true;
      dispose?.();
    };
  }, [app, parent, tree]);
  return null;
}

/** The cell the player aims at: a square ring on the water. */
function AimMark({ at }: { readonly at: readonly [number, number, number] }) {
  const { app } = useEngine();
  const parent = useParent();
  const [x, , z] = at;
  useLayoutEffect(() => {
    const material = unlitMaterial(GEAR_COLORS.target);
    const entity = meshEntity(
      app,
      'aim',
      flatRingMesh(app.graphicsDevice, 0.66, 0.92, 4, Math.PI / 4),
      material,
    );
    entity.setLocalPosition(x, 0.06, z);
    parent.addChild(entity);
    return () => {
      entity.destroy();
      material.destroy();
    };
  }, [app, parent, x, z]);
  return null;
}

/** Another angler's cast: a ring on the water and a small boat beside it. */
function ForeignCast({ position }: { readonly position: readonly [number, number, number] }) {
  const { app } = useEngine();
  const parent = useParent();
  const [x, , z] = position;
  useLayoutEffect(() => {
    const device = app.graphicsDevice;
    const ringMaterial = unlitMaterial(GEAR_COLORS.ripple, 0.7);
    const boatMaterial = litMaterial(GEAR_COLORS.jetty, true);
    const group = new Entity('foreign-cast', app);
    group.setLocalPosition(x, 0, z);
    const ring = meshEntity(app, 'ring', flatRingMesh(device, 0.5, 0.65, 20), ringMaterial);
    ring.setLocalPosition(0, 0.07, 0);
    group.addChild(ring);
    const boat = meshEntity(app, 'boat', boxMesh(device, 0.9, 0.25, 0.4), boatMaterial);
    boat.setLocalPosition(0.9, 0.15, 0.4);
    boat.setLocalRotation(quatFromEuler(new Quat(), 0, 0.5, 0));
    group.addChild(boat);
    parent.addChild(group);
    return () => {
      group.destroy();
      ringMaterial.destroy();
      boatMaterial.destroy();
    };
  }, [app, parent, x, z]);
  return null;
}

// Scratch values of the frame loop: one fishing view exists at a time.
const LOOK = createSkyLook();
const MIX: WeatherMix = { overcast: 0, rain: 0 };
const LIGHT = createLakeLight();
const CLEAR = new Color();

/**
 * The light of the view, following the sky of the world (`lake-light.ts`): three's ambient light
 * of 1.5 and its directional light of 1.8 from `SUN_POSITION` toward the origin at a clear
 * midday (`lightIntensity`, PORTING.md section 6), dimmed and colored by the hour and the
 * weather, and the palette sky giving way to the world's sky toward dusk, at night, and under
 * clouds. The direction stays: the view is a picture of the lake, not a sundial.
 */
function Lights({ sky }: { readonly sky: string }) {
  const { app } = useEngine();
  const paletteSky = useMemo(() => rgbOfHex(sky), [sky]);
  const sun = useRef<Entity | null>(null);
  useLayoutEffect(() => {
    const before = app.scene.ambientLight.clone();
    const made = new Entity('lake-sun', app);
    made.addComponent('light', {
      type: 'directional',
      color: new Color(1, 1, 1),
      intensity: lightIntensity(LAKE_SUN_INTENSITY),
      castShadows: false,
    });
    aimLight(made, -SUN_POSITION[0], -SUN_POSITION[1], -SUN_POSITION[2]);
    app.root.addChild(made);
    sun.current = made;
    return () => {
      sun.current = null;
      made.destroy();
      app.scene.ambientLight = before;
    };
  }, [app]);

  useFrame(({ camera }) => {
    skyLookAt(shownHour(), shownWeather(MIX), LOOK, shownRainStrength());
    lakeLightInto(LOOK, paletteSky, LIGHT);
    const [ar, ag, ab] = LIGHT.ambient;
    app.scene.ambientLight.set(linearToSrgb(ar), linearToSrgb(ag), linearToSrgb(ab), 1);
    const light = sun.current?.light;
    if (light !== undefined) {
      const [r, g, b] = LIGHT.sunColor;
      light.color = CLEAR.set(r, g, b, 1);
      light.intensity = lightIntensity(LIGHT.sunIntensity);
    }
    const [r, g, b] = LIGHT.clear;
    if (camera.camera !== undefined) camera.camera.clearColor = CLEAR.set(r, g, b, 1);
  });
  return null;
}

/** Places the camera of the view once it exists (three's `onCreated` look at the target). */
function placeCamera(camera: Entity | null): void {
  if (camera === null) return;
  camera.setPosition(...CAMERA_POSITION);
  camera.lookAt(...CAMERA_TARGET);
}

/** The camera of the view, from behind the jetty toward the middle of the lake. */
function ViewCamera() {
  return (
    <PerspectiveCamera ref={placeCamera} makeDefault fov={40} near={CAMERA_NEAR} far={CAMERA_FAR} />
  );
}

/**
 * A lake seen from the jetty: flat shaded primitives, the cell the player aims at, and the
 * magnet line. The scene shows public facts and the stage of the player's own cast; it holds
 * no game logic and knows nothing about what the lakebed hides. It is a second engine host
 * (ADR 0010) without tone mapping, mounted only while the fishing panel shows it.
 */
export function LakeScene({ lakeId, stage, strain, target, ripples = [] }: LakeSceneProps) {
  const palette = forLake(LAKE_PALETTES, lakeId);
  const trees = FAR_BANK_TREES[lakeId];
  const reducedMotion = useReducedMotion();
  const aim = target === undefined ? undefined : cellCenter(target.column, target.row);

  return (
    <div className="dp-scene" role="img" aria-label={`The water of ${lakeById(lakeId).name}`}>
      <EngineCanvas toneMapping="none" dpr={[1, 2]} clearColor={palette.sky}>
        <ViewCamera />
        <Lights sky={palette.sky} />
        <Scenery palette={palette} trees={trees !== undefined} />
        {trees === undefined ? null : <FarBankTrees tree={trees} />}
        {aim === undefined ? null : <AimMark at={aim} />}
        {ripples.map((ripple) => (
          <ForeignCast
            key={`${ripple.column}:${ripple.row}`}
            position={cellCenter(ripple.column, ripple.row)}
          />
        ))}
        <MagnetLine stage={stage} strain={strain} target={aim} reducedMotion={reducedMotion} />
      </EngineCanvas>
    </div>
  );
}
