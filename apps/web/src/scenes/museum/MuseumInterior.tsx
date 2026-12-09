import { useParent } from '@playcanvas/react/hooks';
import {
  BLEND_NORMAL,
  Color,
  Entity,
  Mesh,
  MeshInstance,
  StandardMaterial,
  Vec3,
  type GraphicsDevice,
  type Texture,
} from 'playcanvas';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { isAddressEqual } from 'viem';

import { SHARED_LAKE_REFRESH_MS } from '../../app/config.ts';
import { usePlay } from '../../app/PlayContext.tsx';
import { ModelSlot } from '../../assets/ModelSlot.tsx';
import { finestBox } from '../../assets/model-levels.ts';
import { useContractEvents } from '../../chain/event-log.ts';
import { useRoster, type RosterEntry } from '../../chain/use-roster.ts';
import { EngineCanvas } from '../../engine/host/EngineCanvas.tsx';
import { PerspectiveCamera } from '../../engine/host/PerspectiveCamera.tsx';
import { useEngine, useFrame } from '../../engine/host/engine-context.ts';
import { useEnvironment } from '../../engine/scene/environment.ts';
import type { EnvironmentSpec } from '../../engine/scene/environment-radiance.ts';
import { aimLight, lightIntensity, useClearColor } from '../../engine/scene/scene-look.ts';
import { Group } from '../../engine/scene/Group.tsx';
import {
  curatorBoard,
  isRegistered,
  plaquesOf,
  progressBoard,
  type MuseumMasks,
  type Plaque,
} from '../../knowledge/museum.ts';
import { useMaxFps, useSettingsStore } from '../../state/settings-store.ts';
import { useWorldStore } from '../../state/world-store.ts';
import {
  BOARD_ROWS,
  BOARD_ROW_FACE,
  BOARD_ROW_HEIGHT,
  BOARD_ROW_WIDTH,
  BOARD_SLOT,
  CASE_PIECE_SIZE,
  PEDESTALS,
  PEDESTAL_PIECE_SIZE,
  PEDESTAL_SLOT,
  PLAQUE_FIELD,
  PLAQUE_SLOT,
  WALL_CASE_SLOT,
  boardPoses,
  casePiecePose,
  fitOnPoint,
  inFrame,
  pedestalPiecePose,
  pieceSlot,
  placeOf,
  plaquePose,
  showcaseCodes,
  wallCases,
  type HallPose,
} from '../../systems/museum/hall-displays.ts';
import { MUSEUM_HALL, hallFloor } from '../../systems/museum/hall-layout.ts';
import { DPR_STEPS, QUALITY_PRESETS } from '../../systems/quality.ts';
import { useReducedMotion } from '../../systems/use-reduced-motion.ts';
import { flatPlaneMesh, litMaterial, meshEntity } from '../lake/lake-meshes.ts';
import { poseMatrix, type InstancePose } from '../lake/level-instances.ts';
import {
  canvasTexture,
  curatorLines,
  type BoardLine,
  paintBoard,
  paintPlaques,
  plaqueCell,
  plaqueLines,
  progressLines,
  PLAQUE_ATLAS_COLUMNS,
} from './display-text.ts';
import { InstancedModel, MuseumHall } from './MuseumHall.tsx';

/**
 * The museum interior (PRD 13.2 interiors, 15.3 group 4): the hall with its wall cases, the
 * player's registered finds on the shelves, their best finds on the pedestals, the plaques of
 * first discoveries above the cases, and the Curator and Progress boards at the back wall. It is
 * what the player sees inside the museum while its panel is open; the world waits meanwhile, so
 * only one canvas renders. Everything shown is public: the player's own collection, the plaques,
 * and the boards come from public views and events.
 */

const HALL_ORIGIN = { x: 0, z: 0, heading: 0 } as const;
const { halfWidth, halfLength } = hallFloor(MUSEUM_HALL);
/** Height of the walls and the ceiling above the floor. */
const CEILING = 6;
/** How bright the light thrown back onto the ceiling is, as a share of its own color. */
const CEILING_BOUNCE = 0.3;

const COLORS = {
  background: '#2a221c',
  floor: '#6b5f52',
  ceiling: '#d8ccb8',
  light: '#ffe8c6',
  panel: '#fff3dc',
  hemisphereSky: '#efe2c8',
  hemisphereGround: '#4d3b2c',
} as const;

/** The light of the hall: daylight from the roof lights and the warm lamps over the cases. */
function HallLook() {
  const { app } = useEngine();
  const parent = useParent();
  const quality = useWorldStore((state) => state.quality);
  useClearColor(COLORS.background);
  const environment: EnvironmentSpec = {
    resolution: QUALITY_PRESETS[quality].environmentResolution,
    intensity: 0.7,
    formers: [
      {
        form: 'rect',
        intensity: 1.4,
        color: COLORS.panel,
        position: [0, 7, 0],
        scale: [2 * halfWidth - 4, 2 * halfLength - 4],
      },
      {
        form: 'rect',
        intensity: 0.35,
        color: COLORS.floor,
        position: [0, -5, 0],
        scale: [2 * halfWidth, 2 * halfLength],
      },
    ],
    hemisphere: {
      sky: COLORS.hemisphereSky,
      ground: COLORS.hemisphereGround,
      intensity: 1.15,
    },
  };
  useEnvironment(environment);

  useLayoutEffect(() => {
    const key = new Entity('museum-light', app);
    key.addComponent('light', {
      type: 'directional',
      castShadows: false,
      color: new Color().fromString(COLORS.light),
      intensity: lightIntensity(1.5),
    });
    // From the roof lights, a little toward the back of the hall.
    aimLight(key, 0.25, -1, 0.35);
    parent.addChild(key);
    return () => {
      key.destroy();
    };
  }, [app, parent]);
  return null;
}

/** The floor and the ceiling, which the wall modules leave open. */
function FloorAndCeiling() {
  const { app } = useEngine();
  const parent = useParent();
  useLayoutEffect(() => {
    const device = app.graphicsDevice;
    const floorMaterial = litMaterial(COLORS.floor, false);
    floorMaterial.gloss = 0.45;
    floorMaterial.update();
    const ceilingMaterial = litMaterial(COLORS.ceiling, false);
    // The ceiling faces away from the key light and the roof panels: the light it gets is what
    // the lamps and the pale walls throw back up, so it would read as a dark void without this.
    ceilingMaterial.emissive = new Color().fromString(COLORS.ceiling);
    ceilingMaterial.emissiveIntensity = CEILING_BOUNCE;
    ceilingMaterial.update();
    const width = 2 * halfWidth + 1;
    const length = 2 * halfLength + 1;
    const floorMesh = flatPlaneMesh(device, width, length);
    const ceilingMesh = flatPlaneMesh(device, width, length);
    const floor = meshEntity(app, 'museum-floor', floorMesh, floorMaterial);
    const ceiling = meshEntity(app, 'museum-ceiling', ceilingMesh, ceilingMaterial);
    ceiling.setLocalPosition(0, CEILING, 0);
    // The plane faces up; turned over it faces the floor.
    ceiling.setLocalEulerAngles(180, 0, 0);
    parent.addChild(floor);
    parent.addChild(ceiling);
    return () => {
      floor.destroy();
      ceiling.destroy();
      floorMesh.destroy();
      ceilingMesh.destroy();
      floorMaterial.destroy();
      ceilingMaterial.destroy();
    };
  }, [app, parent]);
  return null;
}

/** Where the visitor stands: inside the doorway, at eye height, looking down the hall. */
const EYE = new Vec3(0, 1.65, -halfLength + 1.6);
/** The camera looks a little to the right of the middle, as the panel covers the right side. */
const LOOK_SIDE = -1.1;
/** The slow look around: how far, in meters at the far wall, and one swing in seconds. */
const SWAY_METERS = 1.4;
const SWAY_SECONDS = 26;
const LOOK = new Vec3();

function VisitorCamera() {
  const camera = useRef<Entity | null>(null);
  const reducedMotion = useReducedMotion();
  useFrame(({ elapsed }) => {
    const current = camera.current;
    if (current === null) return;
    const sway = reducedMotion ? 0 : Math.sin((elapsed / SWAY_SECONDS) * 2 * Math.PI);
    LOOK.set(LOOK_SIDE + sway * SWAY_METERS, 1.25, halfLength);
    current.setPosition(EYE);
    current.lookAt(LOOK);
  });
  return <PerspectiveCamera ref={camera} makeDefault fov={58} near={0.05} far={80} />;
}

function instancePoses(poses: readonly HallPose[]): readonly InstancePose[] {
  return poses.map((pose) => ({
    matrix: poseMatrix(pose.x, pose.y, pose.z, pose.heading, 1),
    x: pose.x,
    y: pose.y,
    z: pose.z,
    scale: 1,
  }));
}

/** One find, scaled to fit its place, its foot on the place's point. */
function Piece({
  code,
  pose,
  size,
}: {
  readonly code: number;
  readonly pose: HallPose;
  readonly size: number;
}) {
  return (
    <Group position={[pose.x, pose.y, pose.z]} rotation={[0, pose.heading, 0]}>
      <ModelSlot
        id={pieceSlot(code)}
        onPlace={(root) => {
          const box = finestBox(root);
          const fit = fitOnPoint(box.center, box.halfExtents, size);
          root.setLocalScale(fit.scale, fit.scale, fit.scale);
          root.setLocalPosition(fit.offset.x, fit.offset.y, fit.offset.z);
          return undefined;
        }}
      >
        {null}
      </ModelSlot>
    </Group>
  );
}

/** A mesh of flat quads, each with its own corner of a texture. */
interface TextQuad {
  /** Middle of the quad, its heading (the quad faces `forwardOf(heading)`), and its size. */
  readonly pose: HallPose;
  readonly width: number;
  readonly height: number;
  readonly uv: {
    readonly u0: number;
    readonly v0: number;
    readonly u1: number;
    readonly v1: number;
  };
}

function quadsMesh(device: GraphicsDevice, quads: readonly TextQuad[]): Mesh {
  const positions = new Float32Array(quads.length * 12);
  const normals = new Float32Array(quads.length * 12);
  const uvs = new Float32Array(quads.length * 8);
  const indices = new Uint16Array(quads.length * 6);
  for (const [index, quad] of quads.entries()) {
    const corners = [
      [-quad.width / 2, -quad.height / 2, quad.uv.u0, quad.uv.v0],
      [quad.width / 2, -quad.height / 2, quad.uv.u1, quad.uv.v0],
      [quad.width / 2, quad.height / 2, quad.uv.u1, quad.uv.v1],
      [-quad.width / 2, quad.height / 2, quad.uv.u0, quad.uv.v1],
    ] as const;
    const facing = { x: Math.sin(quad.pose.heading), z: Math.cos(quad.pose.heading) };
    for (const [corner, [x, y, u, v]] of corners.entries()) {
      const point = inFrame(quad.pose, { x, y, z: 0 });
      const at = (index * 4 + corner) * 3;
      positions.set([point.x, point.y, point.z], at);
      normals.set([facing.x, 0, facing.z], at);
      // A canvas is uploaded with its top row at v = 0, while the cells count v up from the
      // bottom of the painting: turn it over here, or the text reads upside down on the wrong row.
      uvs.set([u, 1 - v], (index * 4 + corner) * 2);
    }
    const base = index * 4;
    indices.set([base, base + 1, base + 2, base, base + 2, base + 3], index * 6);
  }
  const mesh = new Mesh(device);
  mesh.setPositions(positions);
  mesh.setNormals(normals);
  mesh.setUvs(0, uvs);
  mesh.setIndices(indices);
  mesh.update();
  return mesh;
}

/** Ink painted on the face behind it: the texture's alpha cuts the letters out. */
function inkMaterial(texture: Texture): StandardMaterial {
  const material = new StandardMaterial();
  material.name = 'museum-ink';
  material.diffuse = new Color(1, 1, 1);
  material.diffuseMap = texture;
  material.opacityMap = texture;
  material.opacityMapChannel = 'a';
  material.blendType = BLEND_NORMAL;
  material.depthWrite = false;
  material.useMetalness = true;
  material.metalness = 0;
  material.gloss = 0.2;
  material.update();
  return material;
}

/** Text quads with one canvas texture, drawn in one call. */
function TextQuads({
  name,
  canvas,
  quads,
}: {
  readonly name: string;
  readonly canvas: HTMLCanvasElement | undefined;
  readonly quads: readonly TextQuad[];
}) {
  const { app } = useEngine();
  const parent = useParent();
  useLayoutEffect(() => {
    if (canvas === undefined || quads.length === 0) return undefined;
    const device = app.graphicsDevice;
    const texture = canvasTexture(device, canvas);
    const material = inkMaterial(texture);
    const mesh = quadsMesh(device, quads);
    const entity = new Entity(name, app);
    entity.addComponent('render', {
      meshInstances: [new MeshInstance(mesh, material)],
      castShadows: false,
      receiveShadows: false,
    });
    parent.addChild(entity);
    return () => {
      entity.destroy();
      mesh.destroy();
      material.destroy();
      texture.destroy();
    };
  }, [app, parent, name, canvas, quads]);
  return null;
}

const CASES = wallCases();
const CASE_POSES = instancePoses(CASES.map((wallCase) => wallCase.pose));
const PEDESTAL_POSES = instancePoses(PEDESTALS);
const BOARD_POSES = boardPoses();

/** The finds of the collection: every registered code on its shelf, the best on the pedestals. */
function Collection({ museum }: { readonly museum: MuseumMasks }) {
  const shelved = CASES.flatMap((wallCase) =>
    wallCase.codes.flatMap((code, place) =>
      code !== undefined && isRegistered(museum, code)
        ? [{ code, pose: casePiecePose(wallCase, place) }]
        : [],
    ),
  );
  const shown = showcaseCodes(museum);
  return (
    <>
      {shelved.map(({ code, pose }) => (
        <Piece key={`case-${code}`} code={code} pose={pose} size={CASE_PIECE_SIZE} />
      ))}
      {shown.map((code, index) => {
        const pedestal = PEDESTALS[index];
        return pedestal === undefined ? null : (
          <Piece
            key={`pedestal-${code}`}
            code={code}
            pose={pedestalPiecePose(pedestal)}
            size={PEDESTAL_PIECE_SIZE}
          />
        );
      })}
    </>
  );
}

/** The plaque frames of first discoveries above the cases, with their engraving. */
function Plaques({ plaques }: { readonly plaques: readonly Plaque<`0x${string}`>[] }) {
  const { wallet } = usePlay();
  const placed = useMemo(
    () =>
      plaques.flatMap((plaque) => {
        const at = placeOf(CASES, plaque.code);
        return at === undefined ? [] : [{ plaque, pose: plaquePose(at.wallCase, at.place) }];
      }),
    [plaques],
  );
  const frames = useMemo(() => instancePoses(placed.map(({ pose }) => pose)), [placed]);
  const canvas = useMemo(
    () =>
      placed.length === 0
        ? undefined
        : paintPlaques(placed.map(({ plaque }) => plaqueLines(plaque, wallet))),
    [placed, wallet],
  );
  const quads = useMemo(() => {
    const rows = Math.max(1, Math.ceil(placed.length / PLAQUE_ATLAS_COLUMNS));
    return placed.map(({ pose }, index) => ({
      pose: inFrame(pose, { x: 0, y: PLAQUE_FIELD.y, z: PLAQUE_FIELD.face + 0.002 }),
      width: PLAQUE_FIELD.width,
      height: PLAQUE_FIELD.height,
      uv: plaqueCell(index, rows),
    }));
  }, [placed]);
  return (
    <>
      <InstancedModel slot={PLAQUE_SLOT} poses={frames} />
      <TextQuads name="museum-plaque-text" canvas={canvas} quads={quads} />
    </>
  );
}

const BOARD_TOP = (BOARD_ROWS[0] ?? 0) + BOARD_ROW_HEIGHT / 2;
const BOARD_BOTTOM = (BOARD_ROWS.at(-1) ?? 0) - BOARD_ROW_HEIGHT / 2;
/** The painted rows of each board: one quad over its ten gold rows. */
const BOARD_QUADS: readonly (readonly TextQuad[])[] = BOARD_POSES.map((pose) => [
  {
    pose: inFrame(pose, { x: 0, y: (BOARD_TOP + BOARD_BOTTOM) / 2, z: BOARD_ROW_FACE }),
    width: BOARD_ROW_WIDTH,
    height: BOARD_TOP - BOARD_BOTTOM,
    uv: { u0: 0, v0: 0, u1: 1, v1: 1 },
  },
]);

/** The two boards at the back wall with their rows painted on. */
function Boards({ roster }: { readonly roster: readonly RosterEntry[] }) {
  const { wallet } = usePlay();
  // A string, so the rows are painted again only when one changes, not on every read.
  const key = JSON.stringify([
    curatorLines(curatorBoard(roster), wallet),
    progressLines(progressBoard(roster), wallet),
  ]);
  const canvases = useMemo(
    () => (JSON.parse(key) as BoardLine[][]).map((lines) => paintBoard(lines, BOARD_ROW_HEIGHT)),
    [key],
  );
  return (
    <>
      {BOARD_POSES.map((pose, index) => (
        <Group key={index} position={[pose.x, pose.y, pose.z]} rotation={[0, pose.heading, 0]}>
          <ModelSlot id={BOARD_SLOT}>{null}</ModelSlot>
        </Group>
      ))}
      {BOARD_QUADS.map((quads, index) => (
        <TextQuads key={index} name="museum-board-text" canvas={canvases[index]} quads={quads} />
      ))}
    </>
  );
}

/** The public facts the hall shows: the player's collection, the plaques, and the boards. */
function Exhibits() {
  const { wallet } = usePlay();
  const roster = useRoster();
  const exhibited = useContractEvents('Exhibited', undefined, {
    refetchInterval: SHARED_LAKE_REFRESH_MS,
  });
  const own = roster.data?.find((entry) => isAddressEqual(entry.player, wallet));
  const plaques = useMemo(
    () =>
      exhibited.logs === undefined
        ? []
        : plaquesOf(
            exhibited.logs.map((log) => ({
              player: log.args.player,
              recordId: log.args.recordId,
              code: log.args.code,
              contentCode: log.args.contentCode,
              firstDiscovery: log.args.firstDiscovery,
              at: log.time,
              block: log.blockNumber,
              index: log.logIndex,
            })),
          ),
    [exhibited.logs],
  );
  return (
    <>
      <InstancedModel slot={WALL_CASE_SLOT} poses={CASE_POSES} />
      <InstancedModel slot={PEDESTAL_SLOT} poses={PEDESTAL_POSES} />
      {own === undefined ? null : <Collection museum={own.museum} />}
      <Plaques plaques={plaques} />
      {roster.data === undefined ? null : <Boards roster={roster.data} />}
    </>
  );
}

export function MuseumInterior() {
  // Antialiasing is fixed when the context is created, as in the world.
  const [antialias] = useState(() => useSettingsStore.getState().quality !== 'low');
  const maxFps = useMaxFps();
  return (
    <EngineCanvas
      antialias={antialias}
      dpr={[1, DPR_STEPS[0]]}
      toneMapping="aces"
      maxFps={maxFps}
      clearColor={COLORS.background}
    >
      <HallLook />
      <VisitorCamera />
      <FloorAndCeiling />
      <MuseumHall origin={HALL_ORIGIN} />
      <Exhibits />
    </EngineCanvas>
  );
}
