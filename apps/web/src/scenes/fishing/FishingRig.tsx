import { useParent } from '@playcanvas/react/hooks';
import {
  BLEND_NORMAL,
  CULLFACE_NONE,
  Color,
  Entity,
  Mesh,
  MeshInstance,
  PRIMITIVE_TRIANGLES,
  Quat,
  StandardMaterial,
  Vec3,
} from 'playcanvas';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { LAKE_CELL_METERS, type LakeId } from '@deeppull/game-data';

import { ModelSlot } from '../../assets/ModelSlot.tsx';
import { catalogModelId, lakeLocation, type ModelSlotId } from '../../assets/manifest.ts';
import { useMagnetSkin } from '../../entities/cosmetics/use-cosmetics.ts';
import { gripPoint } from '../../entities/player/hand-anchor.ts';
import { playerState } from '../../entities/player/player-state.ts';
import { useEngine, useFrame } from '../../engine/host/engine-context.ts';
import { RAD_TO_DEG } from '../../engine/math/scalar.ts';
import { usePhysics, type PhysicsApi } from '../../engine/physics/physics-context.ts';
import { Group } from '../../engine/scene/Group.tsx';
import { usePlayerStore } from '../../state/player-store.ts';
import { useLocationStore, type MountedLocation } from '../../state/location-store.ts';
import {
  aimLimits,
  cellAtPoint,
  cellCenterInFrame,
  cellCenterPoint,
  landingPoint,
  restingAim,
  type AimSite,
} from '../../systems/fishing/aim.ts';
import { marksAround, withScanWindow, type CellMark } from '../../systems/fishing/aim-marks.ts';
import {
  castAnchor,
  clampToReach,
  levelForPoint,
  reachArc,
} from '../../systems/fishing/cast-reach.ts';
import { predictedAim, restingControls, stepControls } from '../../systems/fishing/controls.ts';
import {
  fishingBusy,
  fishingLive,
  useFishingStore,
  type FishingCast,
  type FishingOverlay,
} from '../../systems/fishing/fishing-store.ts';
import {
  BED_DEPTH,
  HANG_METERS,
  dragPoint,
  ease,
  mix,
  strokeTime,
  type Point3,
} from '../../systems/fishing/line-path.ts';
import { APPROACH_OUT, RetrievePath } from '../../systems/fishing/retrieve-path.ts';
import {
  CastGround,
  EDGE_STEP,
  HandPendulum,
  RopeChain,
  paidOutLength,
  type RopeGround,
} from '../../systems/fishing/rope-chain.ts';
import {
  LIFT_AT_SECONDS,
  coilAtFeet,
  handsPull,
  tailLength,
} from '../../systems/fishing/rope-hold.ts';
import {
  ballisticPoint,
  entrySpeed,
  flightSeconds,
  releaseSeconds,
  sinkDepth,
} from '../../systems/fishing/throw-motion.ts';
import {
  MAGNET_BUBBLE_STRENGTH,
  MAGNET_RING_STRENGTH,
  magnetBeat,
  magnetStir,
  magnetWater,
  stirBeat,
  stirRing,
  stirSplash,
} from '../../systems/fishing/magnet-water.ts';
import {
  BLAST_SECONDS,
  GIVE_UP_SECONDS,
  SINK_SECONDS,
  SLACK_SECONDS,
  SURFACE_SECONDS,
  castStage,
  type RigStage,
} from '../../systems/fishing/rig-stage.ts';
import { cellOpen, openAimNear } from '../../systems/fishing/fresh-aim.ts';
import { markerBrightness } from '../../systems/fishing/marker-look.ts';
import { ThrowGate } from '../../systems/fishing/spot-throw.ts';
import { markerTone, type MarkerTone } from '../../systems/fishing/throw-check.ts';
import { isHeld, readMove } from '../../systems/input/input.ts';
import { frameToWorld } from '../../systems/locations/location-data.ts';
import { waterSurfaceAt } from '../../systems/locations/water-surface.ts';
import { groundUnder } from '../../systems/player/walk-ground.ts';
import { lakeSite } from '../../systems/world-layout.ts';
import { useReducedMotion } from '../../systems/use-reduced-motion.ts';
import { flatRingMesh, icosahedronMesh, meshEntity, unlitMaterial } from '../lake/lake-meshes.ts';
import { SKY } from '../sky/sky-state.ts';
import { trackFishingPointer, type FishingPointer } from './fishing-pointer.ts';
import { ROPE_SIDES, ropeIndices, ropeTube } from './rope-mesh.ts';
import { SpotThrow } from './SpotThrow.tsx';

/**
 * Fishing in the world (PRD 13.2 and 13.3): the angler at the lake's stance aims over the water,
 * winds up, and throws the magnet on its rope; the magnet flies, splashes, sinks, is dragged
 * along the bottom, and comes up with what it caught. This component reads the controls once per
 * frame (`stepControls`), writes the aim to the fishing store, and draws the aim marker, the
 * quiet marks on the water near it, the magnet, its rope from the angler's hand, and the catch.
 * Every stage follows the cast's transaction (`castStage`); nothing here decides an outcome.
 * Mount it inside the world's physics, after the player.
 */
export function FishingRig() {
  const lakeId = useFishingStore((state) => state.lakeId);
  const mounted = useLocationStore((state) =>
    lakeId === undefined ? undefined : state.loaded[lakeLocation(lakeId)],
  );
  useEffect(() => {
    if (lakeId !== undefined && mounted?.stance !== undefined) return;
    fishingLive.aiming = false;
    fishingLive.charging = false;
    fishingLive.power = 0;
  }, [lakeId, mounted]);
  // Not fishing: the click at a fishing spot starts fishing there.
  if (lakeId === undefined) return <SpotThrow />;
  if (mounted?.stance === undefined) return null;
  return <RigAt lakeId={lakeId} mounted={mounted} />;
}

/** Segments of the rope from the leading hand to the magnet (its physics and its drawing). */
const ROPE_SEGMENTS = 20;
/** Segments of the rope's other end: from the coil hand or the coil at the feet to the hands. */
const TAIL_SEGMENTS = 8;
/** Points of the whole drawn rope: the tail, then the line to the magnet. */
const ROPE_POINTS = TAIL_SEGMENTS + 1 + ROPE_SEGMENTS + 1;
/** The rope's radius in meters: a 6 mm braided rope, a little thicker so it reads at range. */
const ROPE_RADIUS = 0.006;
/** The magnet's eye sits this far above the model's origin. */
const MAGNET_EYE = 0.06;
/** How long the marker flashes after a refused throw, in milliseconds. */
const REFUSED_MS = 900;
/** Marker colors per tone (linear sRGB hex): clear water, a wait, a throw that cannot go. */
const TONE_COLORS: Readonly<Record<MarkerTone, string>> = {
  clear: '#e8f4ef',
  wait: '#e8c15a',
  blocked: '#e0614f',
};
/** Colors of the marks near the aim, and how strongly each kind tints its cell. */
const MARK_COLORS: Readonly<Record<CellMark, readonly [number, number, number, number]>> = {
  treasure: [1, 0.82, 0.3, 0.5],
  stuck: [0.95, 0.5, 0.2, 0.42],
  signalValuable: [1, 0.85, 0.35, 0.36],
  signalMetal: [0.55, 0.78, 0.95, 0.32],
  signalNothing: [0.75, 0.75, 0.72, 0.2],
  outOfReach: [0.75, 0.25, 0.2, 0.22],
  open: [0.85, 0.95, 0.95, 0.08],
  scan: [0.6, 0.95, 0.85, 0.3],
};

/** The edge of the cable's reach on the water (ADR 0016): a faint pale line. */
const REACH_EDGE_COLOR: readonly [number, number, number, number] = [0.92, 0.97, 1, 0.34];

// Scratch of the frame loop: one rig exists at a time, and nothing here allocates per frame.
/** The rope through the right fist, and through the left. */
const HAND: Point3 = { x: 0, y: 0, z: 0 };
const LEFT: Point3 = { x: 0, y: 0, z: 0 };
/** Where the line from the magnet reaches the hands, and the other hand on it. */
const LEAD: Point3 = { x: 0, y: 0, z: 0 };
const REAR: Point3 = { x: 0, y: 0, z: 0 };
/** The ends of the tail: the coil (in the left hand or on the ground) and the hand it runs to. */
const TAIL_FROM: Point3 = { x: 0, y: 0, z: 0 };
const TAIL_TO: Point3 = { x: 0, y: 0, z: 0 };
const COIL: Point3 = { x: 0, y: 0, z: 0 };
const PATH_END: Point3 = { x: 0, y: 0, z: 0 };
const SCRATCH: Point3 = { x: 0, y: 0, z: 0 };
const HANG: Point3 = { x: 0, y: 0, z: 0 };
const MAGNET: Point3 = { x: 0, y: 0, z: 0 };
const BED: Point3 = { x: 0, y: 0, z: 0 };
const LANDING: Point3 = { x: 0, y: 0, z: 0 };
const SHORE: Point3 = { x: 0, y: 0, z: 0 };
const RELEASE: Point3 = { x: 0, y: 0, z: 0 };
const EYE: Point3 = { x: 0, y: 0, z: 0 };
const ROPE_LINE = new Float32Array(ROPE_POINTS * 3);
const SAMPLE: Point3 = { x: 0, y: 0, z: 0 };
const UP = new Vec3(0, 1, 0);
const TOWARD = new Vec3();
const TILT_AXIS = new Vec3();
const TILT = new Quat();
const YAW = new Quat();
/** The magnet on its short drop of rope in the hand, the thrown rope, and the ground under it. */
const PENDULUM = new HandPendulum();
const CHAIN = new RopeChain(ROPE_SEGMENTS);
const TAIL = new RopeChain(TAIL_SEGMENTS);
const GROUND = new CastGround(64);
/** The way the magnet comes in at the end (`retrieve-path.ts`). */
const RETRIEVE = new RetrievePath();

/** The deck or bank under the angler's feet, for the rope near the body (no water). */
class FeetGround implements RopeGround {
  feet = 0;
  readonly water = Number.NEGATIVE_INFINITY;
  floorAt(): number {
    return this.feet;
  }
}
const FEET = new FeetGround();
/** The magnet's up axis (from its body to its eye, toward the rope), smoothed. */
const MAGNET_AXIS = new Vec3(0, 1, 0);

/** Stages in which the magnet hangs from the hand on its short drop of rope. */
const IN_HAND: ReadonlySet<RigStage | 'rest'> = new Set([
  'rest',
  'ready',
  'charging',
  'throw',
  'show',
]);
/** The sideways breeze on the rope in the air, meters per second squared. */
const ROPE_BREEZE = 0.35;
/** A magnet farther than this from the hand (a teleport, a stand-up) hangs afresh, meters. */
const PENDULUM_RESET_METERS = 2.5;
/** Stages that bring the magnet up through the surface: it rings the water where it comes out. */
const COMES_OUT: ReadonlySet<RigStage | 'rest'> = new Set(['surface', 'slack', 'giveUp', 'blast']);
/** Seconds the rope takes to go from the coil hand to the coil at the feet and back. */
const ROUTE_SECONDS = 0.3;
/** Where the slack falls at the feet while the angler pulls: ahead and to the left, meters. */
const COIL_AHEAD = 0.3;
const COIL_LEFT = 0.2;
/** The shallowest and deepest bed the magnet sinks to, meters under the surface. */
const BED_RANGE = [0.5, 5] as const;

/** The drawn parts, made together and destroyed together. */
interface RigParts {
  readonly marker: Entity;
  readonly markerMaterial: StandardMaterial;
  readonly blast: Entity;
  readonly blastMaterial: StandardMaterial;
  readonly rope: Entity;
  readonly ropeMesh: Mesh;
  readonly ropePositions: Float32Array;
  readonly ropeNormals: Float32Array;
  readonly marks: Entity;
  readonly marksMesh: Mesh;
  readonly marksMaterial: StandardMaterial;
}

/** What the frame loop remembers between frames. */
interface RigMemory {
  controls: ReturnType<typeof restingControls>;
  pointer: FishingPointer | undefined;
  throwWasHeld: boolean;
  /** Holds back the press that started fishing until it is let go. */
  gate: ThrowGate;
  /** True once the player moved the aim since fishing began or the last cast ended. */
  handAimed: boolean;
  /** What the marker was last checked for fresh water against (the overlay, the cast). */
  freshOverlay: FishingOverlay | undefined;
  stage: RigStage | 'rest' | undefined;
  castAt: number;
  beatAt: number;
  /** What the marks were last drawn for. */
  marksOverlay: FishingOverlay | undefined;
  marksCell: number | undefined;
  /** Whether the edge of the reach was drawn with the marks. */
  marksReach: boolean;
  /** The cast the ground under the rope was sampled for (its `startedAt`). */
  groundFor: number;
  /** Meters from the water's surface down to the bed where the magnet landed. */
  bedDepth: number;
  /** True while the thrown rope's physics runs (from the release until the magnet is back). */
  chainLive: boolean;
  /** Meters of rope paid out from the hand. */
  ropeLength: number;
  /** True while the magnet hangs from the hand on the pendulum. */
  inHand: boolean;
  /** The cast whose release point `RELEASE` holds (its `startedAt`). */
  releaseFor: number;
  /** 0 while the rope runs from the coil hand to the right fist, 1 while both hands pull. */
  pullMix: number;
  /** 0 while the coil is in the left hand, 1 while it lies at the feet. */
  coilMix: number;
  /** True while the magnet was under the water last frame. */
  eyeUnder: boolean;
}

function RigAt({
  lakeId,
  mounted,
}: {
  readonly lakeId: LakeId;
  readonly mounted: MountedLocation;
}) {
  const { app, canvas } = useEngine();
  const physics = usePhysics();
  const parent = useParent();
  const reducedMotion = useReducedMotion();
  // The shore the player fishes from, else the location's own stance (`shore-spot.ts`).
  const shoreStance = useFishingStore((state) => state.stance);
  const stance = shoreStance ?? mounted.stance;
  const site = useMemo<AimSite | undefined>(
    () =>
      stance === undefined
        ? undefined
        : { frame: mounted.frame, stance: { x: stance.x, z: stance.z, heading: stance.heading } },
    [mounted.frame, stance],
  );
  const limits = useMemo(() => (site === undefined ? undefined : aimLimits(site)), [site]);
  // The shore cell the angler casts from: the one nearest where it stands (ADR 0016).
  const anchor = useMemo(() => (site === undefined ? undefined : castAnchor(site)), [site]);
  useEffect(() => {
    useFishingStore.getState().setAnchorCell(anchor);
  }, [anchor]);
  /** The water's height at the lake: the surface over the middle of the grid. */
  const waterY = useMemo(() => {
    const middle = frameToWorld(mounted.frame, 0, 0);
    const surface = waterSurfaceAt(useLocationStore.getState().loaded, middle.x, middle.z);
    return surface?.level ?? lakeSite(lakeId).waterLevel;
  }, [mounted.frame, lakeId]);

  const memory = useRef<RigMemory>({
    controls: restingControls(site === undefined ? { heading: 0, distance: 4 } : restingAim(site)),
    pointer: undefined,
    throwWasHeld: false,
    gate: new ThrowGate(isHeld('throw')),
    handAimed: false,
    freshOverlay: undefined,
    stage: undefined,
    castAt: -1,
    beatAt: 0,
    marksOverlay: undefined,
    marksCell: undefined,
    marksReach: false,
    groundFor: Number.NaN,
    bedDepth: BED_DEPTH,
    chainLive: false,
    ropeLength: 0,
    inHand: false,
    releaseFor: Number.NaN,
    pullMix: 0,
    coilMix: 0,
    eyeUnder: false,
  });
  const [parts, setParts] = useState<RigParts | undefined>(undefined);
  const magnetRef = useRef<Entity>(null);
  const catchRef = useRef<Entity>(null);

  // The pointer over the world aims and throws.
  useEffect(() => {
    const pointer = trackFishingPointer(canvas, window);
    const held = memory.current;
    held.pointer = pointer;
    return () => {
      pointer.stop();
      if (held.pointer === pointer) held.pointer = undefined;
    };
  }, [canvas]);

  // The drawn parts.
  useLayoutEffect(() => {
    const device = app.graphicsDevice;
    const markerMaterial = unlitMaterial(TONE_COLORS.clear, 0.85);
    markerMaterial.depthWrite = false;
    markerMaterial.cull = CULLFACE_NONE;
    markerMaterial.update();
    const marker = meshEntity(
      app,
      'fishing-marker',
      flatRingMesh(device, 0.34, 0.46, 28),
      markerMaterial,
    );
    const blastMaterial = unlitMaterial('#fff1c2', 1);
    const blast = meshEntity(app, 'fishing-blast', icosahedronMesh(device, 0.5, 1), blastMaterial);
    blast.enabled = false;

    const points = ROPE_POINTS;
    const ropePositions = new Float32Array(points * ROPE_SIDES * 3);
    const ropeNormals = new Float32Array(points * ROPE_SIDES * 3);
    const ropeMesh = new Mesh(device);
    ropeMesh.clear(true, false);
    ropeMesh.setPositions(ropePositions);
    ropeMesh.setNormals(ropeNormals);
    ropeMesh.setIndices(ropeIndices(points));
    ropeMesh.update(PRIMITIVE_TRIANGLES);
    const ropeMaterial = new StandardMaterial();
    ropeMaterial.name = 'fishing-rope';
    ropeMaterial.diffuse = new Color(0.32, 0.3, 0.24);
    ropeMaterial.useMetalness = true;
    ropeMaterial.metalness = 0;
    ropeMaterial.gloss = 0.25;
    ropeMaterial.update();
    const rope = new Entity('fishing-rope', app);
    const ropeInstance = new MeshInstance(ropeMesh, ropeMaterial);
    ropeInstance.cull = false;
    rope.addComponent('render', {
      meshInstances: [ropeInstance],
      castShadows: false,
      receiveShadows: false,
    });

    const marksMaterial = new StandardMaterial();
    marksMaterial.name = 'fishing-marks';
    marksMaterial.useLighting = false;
    marksMaterial.diffuse = new Color(0, 0, 0);
    marksMaterial.emissive = new Color(1, 1, 1);
    marksMaterial.emissiveVertexColor = true;
    marksMaterial.opacityVertexColor = true;
    marksMaterial.opacityVertexColorChannel = 'a';
    marksMaterial.blendType = BLEND_NORMAL;
    marksMaterial.depthWrite = false;
    // Seen from above whichever way the frame turns the triangles.
    marksMaterial.cull = CULLFACE_NONE;
    marksMaterial.update();
    const marksMesh = new Mesh(device);
    setMarkStreams(marksMesh, new Float32Array(18), new Uint8Array(24));
    const marks = new Entity('fishing-marks', app);
    const marksInstance = new MeshInstance(marksMesh, marksMaterial);
    marksInstance.cull = false;
    marks.addComponent('render', {
      meshInstances: [marksInstance],
      castShadows: false,
      receiveShadows: false,
    });

    const entities = [marker, blast, rope, marks];
    for (const entity of entities) parent.addChild(entity);
    setParts({
      marker,
      markerMaterial,
      blast,
      blastMaterial,
      rope,
      ropeMesh,
      ropePositions,
      ropeNormals,
      marks,
      marksMesh,
      marksMaterial,
    });
    return () => {
      setParts(undefined);
      for (const entity of entities) entity.destroy();
      for (const material of [markerMaterial, blastMaterial, ropeMaterial, marksMaterial]) {
        material.destroy();
      }
    };
  }, [app, parent]);

  // Other anglers' casts at the shared lake ring the water while the player fishes here.
  const ripples = useFishingStore((state) => state.overlay.ripples);
  useEffect(() => {
    const points = new Float32Array(ripples.length * 2);
    ripples.forEach((cell, index) => {
      const at = cellCenterPoint(mounted.frame, cell);
      points[index * 2] = at.x;
      points[index * 2 + 1] = at.z;
    });
    magnetWater.others = points;
    return () => {
      magnetWater.others = new Float32Array(0);
    };
  }, [ripples, mounted.frame]);

  useFrame((_, delta) => {
    if (parts === undefined || site === undefined || limits === undefined) return;
    const now = performance.now();
    const store = useFishingStore.getState();
    const state = memory.current;
    const busy = fishingBusy(store, now);
    const sheetOpen = usePlayerStore.getState().panel !== undefined;

    // The controls: aim, wind up, throw; a tap on a taut line is the pull rhythm (visual only).
    const pointerMove = state.pointer?.takeMove() ?? { dx: 0, dy: 0 };
    const throwHeld = state.gate.pass(
      !sheetOpen && (isHeld('throw') || (state.pointer?.throwHeld() ?? false)),
    );
    const pressed = throwHeld && !state.throwWasHeld;
    if (busy && pressed) store.tug(now);
    // No magnet to throw: the press is refused with its reason instead of doing nothing.
    if (!busy && pressed && store.gear === undefined) store.refuse({ kind: 'noTool' }, now);
    state.throwWasHeld = throwHeld;
    const axes = sheetOpen ? { x: 0, y: 0 } : readMove();
    const pointerDx = sheetOpen ? 0 : pointerMove.dx;
    const pointerDy = sheetOpen ? 0 : pointerMove.dy;
    if (axes.x !== 0 || axes.y !== 0 || pointerDx !== 0 || pointerDy !== 0) state.handAimed = true;
    const step = stepControls(
      state.controls,
      { axes, pointerDx, pointerDy, throwHeld, dt: delta },
      limits,
      !busy && store.gear !== undefined,
    );
    // The cable reaches from where the angler stands (ADR 0016): an aim pushed past its reach
    // stops at the edge, and the HUD says which cable reaches further.
    const cable = store.overlay.cableLevel;
    const held =
      anchor === undefined ? undefined : clampToReach(site, limits, step.state.aim, anchor, cable);
    if (held?.pushed === true && anchor !== undefined) {
      store.pushReach(levelForPoint(site.frame, landingPoint(site, step.state.aim), anchor), now);
    }
    state.controls = held === undefined ? step.state : { ...step.state, aim: held.aim };
    // Fresh water: until the player aims by hand, the marker rests on the nearest cell a throw
    // can go to (reached by the cable). After a cast it stays put: the same cell takes the next
    // throw at once (ADR 0015).
    if (!busy && !step.state.charging && !state.handAimed) {
      if (state.freshOverlay !== store.overlay) {
        state.freshOverlay = store.overlay;
        const facts = { cableLevel: store.overlay.cableLevel, anchorCell: anchor ?? 0 };
        const point = landingPoint(site, state.controls.aim);
        const here = cellAtPoint(site.frame, point.x, point.z);
        if (anchor !== undefined && (here === undefined || !cellOpen(here, facts))) {
          const fresh = openAimNear(site, limits, state.controls.aim, (cell) =>
            cellOpen(cell, facts),
          );
          if (fresh !== undefined) state.controls = { ...state.controls, aim: fresh };
        }
      }
    }
    const predicted = predictedAim(limits, state.controls);
    const landing = landingPoint(site, predicted);
    const cell = cellAtPoint(site.frame, landing.x, landing.z);
    store.setAimedCell(cell);
    const heldSeconds = step.state.heldSeconds;
    // The angler keeps facing the aim through the cast: the aim stays put while the magnet is away.
    fishingLive.aiming = true;
    fishingLive.charging = step.state.charging;
    fishingLive.power = step.state.charging ? Math.min(1, heldSeconds / 1.1) : 0;
    fishingLive.held = step.state.charging ? heldSeconds : 0;
    fishingLive.heading = state.controls.aim.heading;
    fishingLive.x = landing.x;
    fishingLive.z = landing.z;
    fishingLive.y = waterY;
    fishingLive.distance = predicted.distance;
    fishingLive.minDistance = limits.minDistance;
    fishingLive.maxDistance = limits.maxDistance;
    if (step.thrown !== undefined) {
      const thrown =
        anchor === undefined
          ? step.thrown
          : clampToReach(site, limits, step.thrown, anchor, cable).aim;
      const at = landingPoint(site, thrown);
      store.requestThrow({
        aim: thrown,
        cell: cellAtPoint(site.frame, at.x, at.z),
        landing: at,
        at: now,
      });
    }

    // The marker on the water, colored by what the throw there would meet.
    const refused = store.refused !== undefined && now - store.refused.at < REFUSED_MS;
    const tone = refused ? 'blocked' : markerTone(store.blocker);
    parts.marker.enabled = !busy;
    if (!busy) {
      parts.marker.setPosition(landing.x, waterY + 0.03, landing.z);
      const pulse = reducedMotion ? 1 : 1 + 0.08 * Math.sin(now / 160);
      const grow = step.state.charging ? 0.85 + 0.3 * fishingLive.power : 1;
      const scale = (refused ? 1.4 : grow) * pulse;
      parts.marker.setLocalScale(scale, 1, scale);
      // Unlit: it follows the night (`marker-look.ts`) instead of shining like a lamp.
      const bright = markerBrightness(SKY.lampGlow);
      const emissive = parts.markerMaterial.emissive.fromString(TONE_COLORS[tone]);
      emissive.set(emissive.r * bright, emissive.g * bright, emissive.b * bright, 1);
      parts.markerMaterial.update();
      const marks = parts.marksMaterial.emissive;
      if (Math.abs(marks.r - bright) > 0.004) {
        marks.set(bright, bright, bright, 1);
        parts.marksMaterial.update();
      }
    }

    // The quiet marks near the aim: rebuilt only when what they show changes.
    const overlay = store.overlay;
    const marked = busy ? undefined : cell;
    const showReach = !busy;
    if (
      overlay !== state.marksOverlay ||
      marked !== state.marksCell ||
      showReach !== state.marksReach
    ) {
      state.marksOverlay = overlay;
      state.marksCell = marked;
      state.marksReach = showReach;
      writeMarks(parts.marksMesh, marked, overlay, mounted, waterY, showReach);
    }

    // The cast: the magnet, the rope, the catch, and the water's stirs.
    const cast = store.cast?.lakeId === lakeId ? store.cast : undefined;
    const timeline = cast === undefined ? undefined : castStage(cast, now);
    const stage: RigStage | 'rest' =
      timeline !== undefined && timeline.stage !== 'rest'
        ? timeline.stage
        : step.state.charging
          ? 'charging'
          : 'ready';
    if (cast !== undefined && state.castAt !== cast.startedAt) {
      state.castAt = cast.startedAt;
      state.stage = undefined;
    }
    const seconds = timeline?.seconds ?? 0;
    const hidden = !playerState.onFoot;
    const dt = Math.min(0.1, Math.max(0, delta));
    handPoints(HAND, LEFT);
    HANG.x = HAND.x;
    HANG.y = HAND.y - HANG_METERS;
    HANG.z = HAND.z;
    FEET.feet = playerState.y;
    // The ground under the rope, sampled once per cast along the line of the throw.
    if (cast !== undefined && state.groundFor !== cast.startedAt) {
      state.groundFor = cast.startedAt;
      state.bedDepth = sampleCastGround(cast, site, waterY, physics);
    }

    // In the hand the magnet swings under the fist on its drop of rope (`HandPendulum`); thrown,
    // it flies, sinks, is dragged, and comes back along `placeCast`. `EYE` is where the rope
    // meets it.
    const inHand = cast === undefined || IN_HAND.has(stage);
    if (inHand) {
      const away = Math.hypot(EYE.x - HAND.x, EYE.y - HAND.y, EYE.z - HAND.z);
      const far = away > PENDULUM_RESET_METERS;
      if (hidden || !PENDULUM.ready || far) PENDULUM.reset(HANG);
      else if (!state.inHand) PENDULUM.reset(EYE);
      PENDULUM.step(dt, HAND, HANG_METERS);
      copyPoint(EYE, PENDULUM.position);
      // The throw lets go from wherever the swing has the magnet at the release.
      if (stage === 'throw' && cast !== undefined) {
        copyPoint(RELEASE, EYE);
        state.releaseFor = cast.startedAt;
      }
    } else {
      // Seen first in flight (a reload mid-cast): it leaves from the hand.
      if (state.releaseFor !== cast.startedAt) {
        copyPoint(RELEASE, HANG);
        state.releaseFor = cast.startedAt;
      }
      placeCast(cast, stage, seconds, timeline?.sinceThrow ?? 0, waterY, site, state.bedDepth);
    }
    state.inHand = inHand;
    // A stuck line shivers; each tug of the pull rhythm jerks it toward the angler.
    const tugAge = (now - store.tugAt) / 1_000;
    if (!reducedMotion && (stage === 'stuck' || stage === 'pull' || stage === 'tighten')) {
      const shiver = stage === 'stuck' ? 0.035 : 0.012;
      EYE.x += Math.sin(now / 23) * shiver;
      EYE.z += Math.cos(now / 29) * shiver;
      if (tugAge < 0.25) {
        const jerk = 0.12 * (1 - tugAge / 0.25);
        EYE.x += (HAND.x - EYE.x) * jerk * 0.05;
        EYE.z += (HAND.z - EYE.z) * jerk * 0.05;
      }
    }

    // The rope runs from the coil through the hands to the magnet. Holding, the coil is in the
    // left hand and the line leaves the right fist; pulling hand over hand, the line from the
    // water comes to the hand in front, runs to the other, and the slack falls at the feet. The
    // coil stays at the feet until the angler rests again (`coilAtFeet`): the celebration's raised
    // hands never hold the tail between them.
    const pulling = cast !== undefined && handsPull(stage, seconds);
    const coiled = cast !== undefined && coilAtFeet(stage);
    const route = Math.min(1, dt / ROUTE_SECONDS);
    state.pullMix = Math.min(1, Math.max(0, state.pullMix + (pulling ? route : -route)));
    state.coilMix = Math.min(1, Math.max(0, state.coilMix + (coiled ? route : -route)));
    const routed = ease(state.pullMix);
    const grounded = Math.max(routed, ease(state.coilMix));
    const fx = Math.sin(playerState.heading);
    const fz = Math.cos(playerState.heading);
    // The hand further toward the water leads; they change over smoothly as one passes the other.
    const ahead = (LEFT.x - HAND.x) * fx + (LEFT.z - HAND.z) * fz;
    const leftLeads = ease(ahead / 0.08 + 0.5);
    mix(LEAD, HAND, LEFT, leftLeads * routed);
    mix(REAR, LEFT, HAND, leftLeads);
    COIL.x = playerState.x + fx * COIL_AHEAD + fz * COIL_LEFT;
    COIL.y = playerState.y + 0.01;
    COIL.z = playerState.z + fz * COIL_AHEAD - fx * COIL_LEFT;
    mix(TAIL_FROM, LEFT, COIL, grounded);
    mix(TAIL_TO, HAND, REAR, routed);
    const tailSpan = Math.hypot(
      TAIL_TO.x - TAIL_FROM.x,
      TAIL_TO.y - TAIL_FROM.y,
      TAIL_TO.z - TAIL_FROM.z,
    );
    const tailRope = tailLength(tailSpan, grounded);

    // The line: straight under the magnet's weight in the hand; once thrown, it pays out behind
    // the magnet, is let down the bank while the magnet sinks, and pulls taut over the edge.
    const jumped =
      Math.hypot(
        (CHAIN.points[0] ?? 0) - LEAD.x,
        (CHAIN.points[1] ?? 0) - LEAD.y,
        (CHAIN.points[2] ?? 0) - LEAD.z,
      ) > PENDULUM_RESET_METERS;
    if (hidden || !state.chainLive || jumped) {
      state.chainLive = !hidden;
      state.ropeLength = Math.hypot(EYE.x - LEAD.x, EYE.y - LEAD.y, EYE.z - LEAD.z);
      CHAIN.reset(LEAD, EYE);
      TAIL.reset(TAIL_FROM, TAIL_TO);
    }
    if (inHand) {
      CHAIN.windX = 0;
      CHAIN.windZ = 0;
      state.ropeLength = HANG_METERS;
      CHAIN.step(dt, LEAD, EYE, HANG_METERS, FEET);
    } else {
      if (stage === 'flight' && state.stage !== 'flight') {
        // A light breeze across the throw, from one side or the other by the cast.
        const side = Math.floor(cast.startedAt) % 2 === 0 ? 1 : -1;
        const along = Math.hypot(LANDING.x - HAND.x, LANDING.z - HAND.z) || 1;
        CHAIN.windX = (-(LANDING.z - HAND.z) / along) * ROPE_BREEZE * side;
        CHAIN.windZ = ((LANDING.x - HAND.x) / along) * ROPE_BREEZE * side;
      }
      const taut = GROUND.tautLength(LEAD, EYE);
      const draped = stage === 'sink' ? GROUND.drapedLength(LEAD, EYE) : taut;
      state.ropeLength = paidOutLength(stage, taut, state.ropeLength, dt, draped);
      CHAIN.step(dt, LEAD, EYE, state.ropeLength, GROUND);
    }
    TAIL.step(dt, TAIL_FROM, TAIL_TO, tailRope, FEET);
    ROPE_LINE.set(TAIL.points, 0);
    ROPE_LINE.set(CHAIN.points, TAIL.count * 3);
    const count = TAIL.count + CHAIN.count;

    // The magnet hangs from its eye along the rope: its up axis turns toward the rope's next
    // point, and its body sits under the eye.
    const near = (count - 2) * 3;
    TOWARD.set(
      (ROPE_LINE[near] ?? HAND.x) - EYE.x,
      (ROPE_LINE[near + 1] ?? HAND.y) - EYE.y,
      (ROPE_LINE[near + 2] ?? HAND.z) - EYE.z,
    );
    if (TOWARD.lengthSq() > 1e-8) {
      TOWARD.normalize();
      MAGNET_AXIS.lerp(MAGNET_AXIS, TOWARD, 1 - Math.exp(-14 * dt)).normalize();
    }
    MAGNET.x = EYE.x - MAGNET_AXIS.x * MAGNET_EYE;
    MAGNET.y = EYE.y - MAGNET_AXIS.y * MAGNET_EYE;
    MAGNET.z = EYE.z - MAGNET_AXIS.z * MAGNET_EYE;

    // Stirs of the water: the landing splashes as the sink begins, the magnet rings the water
    // where it comes out of it, and small rings rise while it is under.
    const stir = magnetStir(stage, state.stage);
    if (stir === 'splash') stirSplash(LANDING.x, LANDING.z);
    const under = !inHand && EYE.y < waterY;
    if (state.eyeUnder && !under && COMES_OUT.has(stage)) stirRing(EYE.x, EYE.z);
    state.eyeUnder = under;
    if (state.stage !== stage) state.beatAt = now;
    state.stage = stage;
    const beat = magnetBeat(stage);
    if (beat !== undefined && now - state.beatAt >= beat * 1_000) {
      state.beatAt = now;
      const spread = stage === 'sink' ? 0.25 : 0;
      stirBeat(
        MAGNET.x + (Math.random() - 0.5) * spread,
        MAGNET.z + (Math.random() - 0.5) * spread,
        stage === 'sink' ? MAGNET_BUBBLE_STRENGTH : MAGNET_RING_STRENGTH * 0.6,
      );
    }

    // The magnet model, the catch under it, and the rope from the hand to the magnet's eye.
    const magnet = magnetRef.current;
    if (magnet !== null) {
      magnet.enabled = !hidden;
      magnet.setPosition(MAGNET.x, MAGNET.y, MAGNET.z);
      TILT_AXIS.cross(UP, MAGNET_AXIS);
      const tilt = Math.acos(Math.min(1, Math.max(-1, MAGNET_AXIS.y)));
      if (TILT_AXIS.lengthSq() > 1e-10)
        TILT.setFromAxisAngle(TILT_AXIS.normalize(), tilt * RAD_TO_DEG);
      else TILT.set(0, 0, 0, 1);
      YAW.setFromAxisAngle(UP, playerState.heading * RAD_TO_DEG);
      magnet.setRotation(TILT.mul(YAW));
    }
    const caught = catchRef.current;
    if (caught !== null) {
      caught.enabled = !hidden && (stage === 'surface' || stage === 'show');
      caught.setPosition(
        MAGNET.x - MAGNET_AXIS.x * 0.12,
        MAGNET.y - MAGNET_AXIS.y * 0.12,
        MAGNET.z - MAGNET_AXIS.z * 0.12,
      );
    }
    parts.rope.enabled = !hidden;
    ropeTube(ROPE_LINE, count, ROPE_RADIUS, parts.ropePositions, parts.ropeNormals);
    parts.ropeMesh.setPositions(parts.ropePositions);
    parts.ropeMesh.setNormals(parts.ropeNormals);
    parts.ropeMesh.update(PRIMITIVE_TRIANGLES, false);

    // A hazard that goes off: a flash at the surface that grows and fades.
    const flashing = stage === 'blast' && seconds < BLAST_SECONDS;
    parts.blast.enabled = flashing;
    if (flashing) {
      const phase = seconds / BLAST_SECONDS;
      const scale = reducedMotion ? 1.6 : 0.4 + phase * 3.2;
      parts.blast.setPosition(BED.x, waterY + 0.3, BED.z);
      parts.blast.setLocalScale(scale, scale, scale);
      parts.blastMaterial.opacity = 1 - phase;
      parts.blastMaterial.update();
    }
  });

  const gear = useFishingStore((state) => state.gear);
  const cast = useFishingStore((state) => state.cast);
  const view = cast?.lakeId === lakeId ? cast.view : undefined;
  const hanging = hangingModel(view);
  const magnetId: ModelSlotId | undefined =
    gear === undefined
      ? undefined
      : (`magnet-class-${cast?.tool ?? gear.tool}-level-${gear.level}` as ModelSlotId);
  // The equipped magnet skin shows on every magnet the player throws (PRD 8.18).
  const skin = useMagnetSkin(magnetId);

  return (
    <>
      <Group ref={magnetRef} name="fishing-magnet">
        {magnetId === undefined ? null : (
          <ModelSlot key={magnetId} id={magnetId} castShadows onPlace={skin}>
            {null}
          </ModelSlot>
        )}
      </Group>
      <Group ref={catchRef} name="fishing-catch" visible={false}>
        {hanging === undefined ? null : (
          <ModelSlot key={hanging} id={hanging} castShadows>
            {null}
          </ModelSlot>
        )}
      </Group>
    </>
  );
}

/** The model that comes up on the magnet: an item or a container, a defused hazard, or none. */
function hangingModel(view: FishingCast['view']): ModelSlotId | undefined {
  if (view === undefined) return undefined;
  if (view.kind === 'caught') return catalogModelId(view.entry.code);
  if (view.kind === 'hazard' && view.defused) return catalogModelId(view.entry.code);
  return undefined;
}

function copyPoint(out: Point3, from: Point3): void {
  out.x = from.x;
  out.y = from.y;
  out.z = from.z;
}

/**
 * Where the rope runs through the angler's right and left fists in the world (`gripPoint`), or
 * points in front of the chest before the model loads.
 */
function handPoints(right: Point3, left: Point3): void {
  const fx = Math.sin(playerState.heading);
  const fz = Math.cos(playerState.heading);
  if (!gripPoint('right', right)) {
    right.x = playerState.x + fx * 0.35 - fz * 0.15;
    right.y = playerState.y + 1.0;
    right.z = playerState.z + fz * 0.35 + fx * 0.15;
  }
  if (!gripPoint('left', left)) {
    left.x = playerState.x + fx * 0.2 + fz * 0.2;
    left.y = playerState.y + 0.95;
    left.z = playerState.z + fz * 0.2 - fx * 0.2;
  }
}

/** Samples the line of the throw at most this far past the landing point, meters. */
const GROUND_PAST_METERS = 3;
/** Rays for the ground start this far above the higher of the feet and the water. */
const GROUND_RAY_RISE = 2.5;
/** And reach this far down: past the deepest bed. */
const GROUND_RAY_REACH = 40;
/** Halvings that find a quay's wall between two samples (about 4 mm at a 0.25 m spacing). */
const EDGE_HALVINGS = 6;
/** Over open water the floor under the rope is at least this far under the surface, meters. */
const SHALLOW_METERS = 0.05;
/** Ground over the water's outline counts as a bank only this far over the surface, meters. */
const BANK_RISE_METERS = 0.15;

/**
 * Samples the ground under the line of a cast once, from the stance out past the landing point
 * (`GROUND`): the bank or a jetty deck where a ray from above meets it, the bed where it meets
 * that under the water, and the bank's edge (a quay wall found closely by halving). Returns the
 * depth of the bed under the landing point, held to `BED_RANGE` (`BED_DEPTH` where no ray finds
 * it).
 */
function sampleCastGround(
  cast: FishingCast,
  site: AimSite,
  waterY: number,
  physics: PhysicsApi,
): number {
  const loaded = useLocationStore.getState().loaded;
  const dx = cast.landing.x - site.stance.x;
  const dz = cast.landing.z - site.stance.z;
  const span = Math.hypot(dx, dz) + GROUND_PAST_METERS;
  const spacing = Math.max(0.25, span / (GROUND.capacity - 1));
  const feet = playerState.y;
  GROUND.begin(site.stance.x, site.stance.z, dx, dz, feet, waterY, spacing);
  const top = Math.max(feet, waterY) + GROUND_RAY_RISE;
  const alive = physics.alive();
  // Over water the rope lies on a deck above it or sinks to the bed; on land it rests on the bank.
  const floorUnder = (x: number, z: number): number => {
    const hit = alive
      ? groundUnder(physics.rapier, physics.world, x, z, top, GROUND_RAY_REACH)
      : undefined;
    const water = waterSurfaceAt(loaded, x, z);
    if (water === undefined) return hit ?? feet;
    if (hit !== undefined && hit > waterY + BANK_RISE_METERS) return hit;
    const bed = water.bed ?? hit;
    // Over open water the floor is under the surface, even where the bed's shelf reads higher
    // at the foot of a quay wall.
    return Math.min(
      waterY - SHALLOW_METERS,
      Math.max(bed ?? waterY - BED_DEPTH, waterY - BED_RANGE[1]),
    );
  };
  for (let index = 0; index < GROUND.capacity; index += 1) {
    GROUND.samplePoint(index, SAMPLE);
    GROUND.setSample(index, floorUnder(SAMPLE.x, SAMPLE.z));
  }
  // A wall between two samples: halve the gap until the edge is known to a few millimeters.
  const edge = GROUND.findEdge();
  if (edge > 0) {
    let bank = (edge - 1) * spacing;
    let water = edge * spacing;
    const height = GROUND.edgeTop;
    if (height - GROUND.floorAlong(water) > EDGE_STEP) {
      for (let halving = 0; halving < EDGE_HALVINGS; halving += 1) {
        const middle = (bank + water) / 2;
        GROUND.pointAlong(middle, waterY, SAMPLE);
        // The wall's top or the water's floor, whichever the point is nearer to.
        if (floorUnder(SAMPLE.x, SAMPLE.z) > (height + waterY) / 2) {
          bank = middle;
        } else {
          water = middle;
        }
      }
      GROUND.setEdge((bank + water) / 2, height);
    }
  }
  const landing = waterSurfaceAt(loaded, cast.landing.x, cast.landing.z);
  const under = alive
    ? groundUnder(
        physics.rapier,
        physics.world,
        cast.landing.x,
        cast.landing.z,
        waterY - 0.05,
        GROUND_RAY_REACH,
      )
    : undefined;
  const bed = landing?.bed ?? under;
  if (bed === undefined || landing === undefined) return BED_DEPTH;
  return Math.min(BED_RANGE[1], Math.max(BED_RANGE[0], waterY - bed));
}

/**
 * The magnet dragged along the bed toward the bank, `seconds` into the drag, into `out` (its
 * eye): the line comes in with each pull of the hands (`strokeTime`), and the magnet stays on the
 * bed under the water.
 */
function dragAt(out: Point3, seconds: number, waterY: number, bedDepth: number): void {
  dragPoint(out, LANDING, SHORE, waterY, strokeTime(Math.max(0, seconds)), bedDepth);
  const floor = GROUND.floorAt(out.x, out.z);
  out.y = Math.min(waterY - 0.12, Math.max(floor, waterY - BED_RANGE[1])) + MAGNET_EYE;
}

/**
 * The magnet coming back along `RETRIEVE` from `from` over `total` seconds, `seconds` in: hand
 * over hand under the water to the bank and up it until `reelSeconds`, then lifted to the hand.
 */
function retrieve(from: Point3, seconds: number, reelSeconds: number, total: number): void {
  RETRIEVE.plan(from, GROUND, MAGNET_EYE, SCRATCH);
  if (seconds < reelSeconds) {
    // Scaled by the strokes up to `reelSeconds`, so the way ends right where the lift begins.
    RETRIEVE.at(EYE, ease(Math.min(1, strokeTime(seconds) / strokeTime(reelSeconds))));
    return;
  }
  RETRIEVE.end(PATH_END);
  const k = ease((seconds - reelSeconds) / Math.max(0.05, total - reelSeconds));
  mix(EYE, PATH_END, HANG, k);
  EYE.y += Math.sin(k * Math.PI) * 0.12;
}

/**
 * Where the rope meets the thrown magnet in a stage of the cast, written into `EYE` (the bed
 * point under it into `BED`, the landing into `LANDING`): flying on its ballistic arc from the
 * release point `RELEASE`, sinking against the water's drag to the bed, dragged along the
 * bottom toward the bank, stuck, or coming back: under the water to the bank, up through the
 * surface at its edge, up the wall or the bank, and lifted to the hand (`RETRIEVE`). The stages
 * in the hand are the pendulum's (`IN_HAND`).
 */
function placeCast(
  cast: FishingCast,
  stage: RigStage | 'rest',
  seconds: number,
  sinceThrow: number,
  waterY: number,
  site: AimSite,
  bedDepth: number,
): void {
  LANDING.x = cast.landing.x;
  LANDING.y = waterY;
  LANDING.z = cast.landing.z;
  // Where the drag heads: under the water just off the bank's edge on the line of the cast.
  if (Number.isFinite(GROUND.edgeAlong)) {
    GROUND.pointAlong(GROUND.edgeAlong + APPROACH_OUT, waterY, SHORE);
  } else {
    const toward = Math.hypot(LANDING.x - site.stance.x, LANDING.z - site.stance.z) || 1;
    SHORE.x = site.stance.x + ((LANDING.x - site.stance.x) / toward) * 1.2;
    SHORE.y = waterY;
    SHORE.z = site.stance.z + ((LANDING.z - site.stance.z) / toward) * 1.2;
  }
  const flight = flightSeconds(cast.distance);
  // Seconds since the magnet hit the water, and how far it sinks from its entry speed.
  const landed = Math.max(0, sinceThrow - releaseSeconds(cast.distance) - flight);
  const entry = entrySpeed(RELEASE.y - waterY, flight);
  const eyeBed = Math.max(0, bedDepth - MAGNET_EYE);
  dragAt(BED, landed - SINK_SECONDS, waterY, bedDepth);
  switch (stage) {
    case 'rest':
    case 'ready':
    case 'charging':
    case 'throw':
    case 'show':
      return;
    case 'flight':
      ballisticPoint(EYE, RELEASE, LANDING, flight, seconds);
      return;
    case 'sink':
      EYE.x = LANDING.x;
      EYE.z = LANDING.z;
      EYE.y = waterY - sinkDepth(seconds, entry, eyeBed);
      return;
    case 'tighten':
    case 'pull':
    case 'stuck':
      // Dragged toward the bank once it is down, still sinking if the bed is deep.
      copyPoint(EYE, BED);
      EYE.y = Math.max(BED.y, waterY - sinkDepth(landed, entry, eyeBed));
      return;
    case 'surface':
      // From where the drag had it when the result came.
      dragAt(SAMPLE, landed - seconds - SINK_SECONDS, waterY, bedDepth);
      retrieve(SAMPLE, seconds, LIFT_AT_SECONDS, SURFACE_SECONDS);
      return;
    case 'giveUp':
    case 'slack': {
      const length = stage === 'giveUp' ? GIVE_UP_SECONDS : SLACK_SECONDS;
      // The empty line of a failed cast comes back from where the magnet had sunk to.
      if (stage === 'slack' && cast.phase === 'failed') {
        copyPoint(SAMPLE, LANDING);
        SAMPLE.y = waterY - sinkDepth(Math.max(0, landed - seconds), entry, eyeBed);
      } else {
        dragAt(SAMPLE, landed - seconds - SINK_SECONDS, waterY, bedDepth);
      }
      retrieve(SAMPLE, seconds, length * 0.75, length);
      return;
    }
    case 'blast':
      dragAt(SAMPLE, landed - seconds - SINK_SECONDS, waterY, bedDepth);
      retrieve(SAMPLE, seconds, BLAST_SECONDS * 0.7, BLAST_SECONDS);
      return;
  }
}

/** Corners of a cell's mark, inset from its edges, in frame meters. */
const MARK_INSET = 0.18;

/** Rewrites the mesh of the marks near the aim (`marksAround`), or empties it. */
function writeMarks(
  mesh: Mesh,
  cell: number | undefined,
  overlay: FishingOverlay,
  mounted: MountedLocation,
  waterY: number,
  showReach: boolean,
): void {
  const marks = withScanWindow(marksAround(cell, overlay), overlay.scanWindow, cell);
  const edge =
    showReach && overlay.anchorCell !== undefined
      ? reachArc(mounted.frame, overlay.anchorCell, overlay.cableLevel)
      : [];
  const quads = Math.max(1, marks.length + edge.length);
  const positions = new Float32Array(quads * 6 * 3);
  const colors = new Uint8Array(quads * 6 * 4);
  const half = LAKE_CELL_METERS / 2 - MARK_INSET;
  marks.forEach((mark, index) => {
    const center = cellCenterInFrame(mark.cell);
    const corners = [
      frameToWorld(mounted.frame, center.across - half, center.toward - half),
      frameToWorld(mounted.frame, center.across + half, center.toward - half),
      frameToWorld(mounted.frame, center.across + half, center.toward + half),
      frameToWorld(mounted.frame, center.across - half, center.toward + half),
    ];
    const order = [0, 1, 2, 0, 2, 3];
    const [r, g, b, a] = MARK_COLORS[mark.mark];
    const alpha = Math.min(1, a * mark.strength * (mark.aimed ? 1.5 : 1));
    order.forEach((corner, vertex) => {
      const point = corners[corner];
      if (point === undefined) return;
      const at = (index * 6 + vertex) * 3;
      positions[at] = point.x;
      positions[at + 1] = waterY + 0.02;
      positions[at + 2] = point.z;
      const tint = (index * 6 + vertex) * 4;
      colors[tint] = Math.round(r * 255);
      colors[tint + 1] = Math.round(g * 255);
      colors[tint + 2] = Math.round(b * 255);
      colors[tint + 3] = Math.round(alpha * 255);
    });
  });
  // The edge of the reach, just under the marks so a mark on the edge reads over it.
  const [er, eg, eb, ea] = REACH_EDGE_COLOR;
  edge.forEach((quad, offset) => {
    const index = marks.length + offset;
    [0, 1, 2, 0, 2, 3].forEach((corner, vertex) => {
      const point = quad[corner];
      if (point === undefined) return;
      const at = (index * 6 + vertex) * 3;
      positions[at] = point.x;
      positions[at + 1] = waterY + 0.015;
      positions[at + 2] = point.z;
      const tint = (index * 6 + vertex) * 4;
      colors[tint] = Math.round(er * 255);
      colors[tint + 1] = Math.round(eg * 255);
      colors[tint + 2] = Math.round(eb * 255);
      colors[tint + 3] = Math.round(ea * 255);
    });
  });
  setMarkStreams(mesh, positions, colors);
}

/**
 * Writes the marks' vertices with the same three streams every time (positions, upward
 * normals, colors): the material's shader is built for that format, so a stream must never
 * come or go between updates.
 */
function setMarkStreams(mesh: Mesh, positions: Float32Array, colors: Uint8Array): void {
  const normals = new Float32Array(positions.length);
  for (let at = 1; at < normals.length; at += 3) normals[at] = 1;
  mesh.clear(true, false);
  mesh.setPositions(positions);
  mesh.setNormals(normals);
  mesh.setColors32(colors);
  mesh.update(PRIMITIVE_TRIANGLES);
}
