import { useParent } from '@playcanvas/react/hooks';
import {
  BLEND_NORMAL,
  CULLFACE_NONE,
  Color,
  Entity,
  Mesh,
  MeshInstance,
  PRIMITIVE_TRIANGLES,
  StandardMaterial,
  Vec3,
} from 'playcanvas';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { LAKE_CELL_METERS, type LakeId } from '@deeppull/game-data';

import { ModelSlot } from '../../assets/ModelSlot.tsx';
import { catalogModelId, lakeLocation, type ModelSlotId } from '../../assets/manifest.ts';
import { useMagnetSkin } from '../../entities/cosmetics/use-cosmetics.ts';
import { playerHands } from '../../entities/player/hand-anchor.ts';
import { playerState } from '../../entities/player/player-state.ts';
import { useEngine, useFrame } from '../../engine/host/engine-context.ts';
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
  flightPoint,
  mix,
  ropePoints,
  sinkPoint,
  type Point3,
} from '../../systems/fishing/line-path.ts';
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
  THROW_SECONDS,
  castStage,
  flightSeconds,
  type RigStage,
} from '../../systems/fishing/rig-stage.ts';
import { cellOpen, openAimNear } from '../../systems/fishing/fresh-aim.ts';
import { markerBrightness } from '../../systems/fishing/marker-look.ts';
import { ThrowGate } from '../../systems/fishing/spot-throw.ts';
import { markerTone, type MarkerTone } from '../../systems/fishing/throw-check.ts';
import { isHeld, readMove } from '../../systems/input/input.ts';
import { frameToWorld } from '../../systems/locations/location-data.ts';
import { waterSurfaceAt } from '../../systems/locations/water-surface.ts';
import { forwardOf, lakeSite } from '../../systems/world-layout.ts';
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

/** Segments of the drawn rope. */
const ROPE_SEGMENTS = 16;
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
const HAND: Point3 = { x: 0, y: 0, z: 0 };
const HANG: Point3 = { x: 0, y: 0, z: 0 };
const MAGNET: Point3 = { x: 0, y: 0, z: 0 };
const BED: Point3 = { x: 0, y: 0, z: 0 };
const LANDING: Point3 = { x: 0, y: 0, z: 0 };
const SHORE: Point3 = { x: 0, y: 0, z: 0 };
const RELEASE: Point3 = { x: 0, y: 0, z: 0 };
const EYE: Point3 = { x: 0, y: 0, z: 0 };
const ROPE_LINE = new Float32Array((ROPE_SEGMENTS + 1) * 3);
const HAND_VEC = new Vec3();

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
}

function RigAt({
  lakeId,
  mounted,
}: {
  readonly lakeId: LakeId;
  readonly mounted: MountedLocation;
}) {
  const { app, canvas } = useEngine();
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

    const points = ROPE_SEGMENTS + 1;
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
    handPoint(HAND);
    HANG.x = HAND.x;
    HANG.y = HAND.y - HANG_METERS;
    HANG.z = HAND.z;
    const seconds = timeline?.seconds ?? 0;
    let slack: number;
    if (cast !== undefined)
      placeCast(cast, stage, seconds, timeline?.sinceThrow ?? 0, waterY, site);
    else copyPoint(MAGNET, HANG);
    switch (stage) {
      case 'flight':
        slack = 0.35;
        break;
      case 'sink':
        slack = 0.7;
        break;
      case 'tighten':
        slack = 0.4 * (1 - ease(seconds / 0.9));
        break;
      case 'giveUp':
      case 'slack':
        slack = 0.45;
        break;
      default:
        slack = 0;
    }
    // A stuck line shivers; each tug of the pull rhythm jerks it toward the angler.
    const tugAge = (now - store.tugAt) / 1_000;
    if (!reducedMotion && (stage === 'stuck' || stage === 'pull' || stage === 'tighten')) {
      const shiver = stage === 'stuck' ? 0.035 : 0.012;
      MAGNET.x += Math.sin(now / 23) * shiver;
      MAGNET.z += Math.cos(now / 29) * shiver;
      if (tugAge < 0.25) {
        const jerk = 0.12 * (1 - tugAge / 0.25);
        MAGNET.x += (HAND.x - MAGNET.x) * jerk * 0.05;
        MAGNET.z += (HAND.z - MAGNET.z) * jerk * 0.05;
      }
    }

    // Stirs of the water as stages begin, and the small rings while the magnet is under it.
    const stir = magnetStir(stage, state.stage);
    if (stir === 'splash') stirSplash(LANDING.x, LANDING.z);
    if (stir === 'ring') stirRing(MAGNET.x, MAGNET.z);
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
    const hidden = !playerState.onFoot;
    if (magnet !== null) {
      magnet.enabled = !hidden;
      magnet.setPosition(MAGNET.x, MAGNET.y, MAGNET.z);
    }
    const caught = catchRef.current;
    if (caught !== null) {
      caught.enabled = !hidden && (stage === 'surface' || stage === 'show');
      caught.setPosition(MAGNET.x, MAGNET.y - 0.12, MAGNET.z);
    }
    parts.rope.enabled = !hidden;
    EYE.x = MAGNET.x;
    EYE.y = MAGNET.y + MAGNET_EYE;
    EYE.z = MAGNET.z;
    const count = ropePoints(HAND, EYE, slack, ROPE_LINE, ROPE_SEGMENTS);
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

/** The angler's right hand in the world, or a point in front of the chest before it loads. */
function handPoint(out: Point3): void {
  const hand = playerHands.right;
  if (hand !== undefined) {
    HAND_VEC.copy(hand.getPosition());
    out.x = HAND_VEC.x;
    out.y = HAND_VEC.y;
    out.z = HAND_VEC.z;
    return;
  }
  const forward = forwardOf(playerState.heading);
  out.x = playerState.x + forward.x * 0.35;
  out.y = playerState.y + 1.15;
  out.z = playerState.z + forward.z * 0.35;
}

/**
 * Where the magnet is in a stage of the cast, written into `MAGNET` (and the bed point into
 * `BED`, the landing into `LANDING`): in the hand, flying, sinking, dragged along the bottom,
 * stuck, coming up, or hanging from the hand with the catch.
 */
function placeCast(
  cast: FishingCast,
  stage: RigStage | 'rest',
  seconds: number,
  sinceThrow: number,
  waterY: number,
  site: AimSite,
): void {
  LANDING.x = cast.landing.x;
  LANDING.y = waterY;
  LANDING.z = cast.landing.z;
  // Where the rope leaves the water on the way in: a step out from the stance toward the landing.
  const toward = Math.hypot(LANDING.x - site.stance.x, LANDING.z - site.stance.z) || 1;
  SHORE.x = site.stance.x + ((LANDING.x - site.stance.x) / toward) * 1.2;
  SHORE.y = waterY;
  SHORE.z = site.stance.z + ((LANDING.z - site.stance.z) / toward) * 1.2;
  const flight = flightSeconds(cast.distance);
  const dragSeconds = Math.max(0, sinceThrow - THROW_SECONDS - flight - SINK_SECONDS);
  dragPoint(BED, LANDING, SHORE, waterY, dragSeconds);
  switch (stage) {
    case 'rest':
    case 'ready':
    case 'charging':
    case 'throw':
    case 'show':
      copyPoint(MAGNET, HANG);
      copyPoint(RELEASE, HANG);
      return;
    case 'flight':
      flightPoint(MAGNET, RELEASE, LANDING, seconds / flight);
      return;
    case 'sink':
      sinkPoint(MAGNET, LANDING, waterY, seconds / SINK_SECONDS);
      return;
    case 'tighten':
    case 'pull':
    case 'stuck':
      copyPoint(MAGNET, BED);
      return;
    case 'surface': {
      // Up through the water at the bed, then swung in to the hand.
      const t = Math.min(1, seconds / SURFACE_SECONDS);
      if (t < 0.45) {
        const up = ease(t / 0.45);
        MAGNET.x = BED.x + (SHORE.x - BED.x) * up * 0.5;
        MAGNET.z = BED.z + (SHORE.z - BED.z) * up * 0.5;
        MAGNET.y = BED.y + (waterY + 0.25 - BED.y) * up;
      } else {
        const swing = ease((t - 0.45) / 0.55);
        const fromX = BED.x + (SHORE.x - BED.x) * 0.5;
        const fromZ = BED.z + (SHORE.z - BED.z) * 0.5;
        MAGNET.x = fromX + (HANG.x - fromX) * swing;
        MAGNET.z = fromZ + (HANG.z - fromZ) * swing;
        MAGNET.y =
          waterY + 0.25 + (HANG.y - waterY - 0.25) * swing + Math.sin(swing * Math.PI) * 0.4;
      }
      return;
    }
    case 'giveUp':
    case 'slack': {
      const length = stage === 'giveUp' ? GIVE_UP_SECONDS : SLACK_SECONDS;
      const from = stage === 'slack' && cast.phase === 'failed' ? LANDING : BED;
      const t = ease(seconds / length);
      mix(MAGNET, from, HANG, t);
      if (from === LANDING) MAGNET.y = Math.min(MAGNET.y, waterY - BED_DEPTH * 0.5 * (1 - t));
      return;
    }
    case 'blast': {
      const t = Math.min(1, seconds / BLAST_SECONDS);
      MAGNET.x = BED.x + (HANG.x - BED.x) * ease(t);
      MAGNET.z = BED.z + (HANG.z - BED.z) * ease(t);
      MAGNET.y = BED.y + (HANG.y - BED.y) * ease(t);
      return;
    }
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
