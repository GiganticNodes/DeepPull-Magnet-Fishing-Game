import { useParent } from '@playcanvas/react/hooks';
import { Entity, Quat, Vec3, type StandardMaterial } from 'playcanvas';
import { useLayoutEffect, useRef, useState } from 'react';

import { useEngine, useFrame } from '../../engine/host/engine-context.ts';
import { quatFromEuler } from '../../engine/math/euler.ts';
import { damp } from '../../engine/math/scalar.ts';
import type { LineStage } from '../../systems/fishing-flow.ts';
import {
  boxMesh,
  cylinderMesh,
  flatRingMesh,
  icosahedronMesh,
  litMaterial,
  meshEntity,
  unlitMaterial,
} from './lake-meshes.ts';
import { GEAR_COLORS } from './palette.ts';

export interface MagnetLineProps {
  /** The stage of the cast. The fishing flow derives it from the transaction state. */
  readonly stage: LineStage;
  /** How hard a stuck object strains the line: 0 to 3. */
  readonly strain: 0 | 1 | 2 | 3;
  /** The point on the water the cast goes to. Undefined: a spot in front of the jetty. */
  readonly target: readonly [number, number, number] | undefined;
  /** True when the player asked for less motion: the line moves, but nothing shakes. */
  readonly reducedMotion: boolean;
}

/** The tip of the rod, where the cable starts. */
export const ROD_TIP: readonly [number, number, number] = [0, 3.4, 11.2];

const REST_POSITION: readonly [number, number, number] = [ROD_TIP[0], ROD_TIP[1] - 1.4, ROD_TIP[2]];
const DEFAULT_TARGET: readonly [number, number, number] = [0, 0, 5];
const SINK_DEPTH = 1.8;
const LIFT_HEIGHT = 1.3;
/** Seconds an item stays on the magnet before it slips back, when the cargo is full. */
const DROP_SECONDS = 0.9;
const BLAST_SECONDS = 0.7;
const RIPPLE_PERIOD_SECONDS = 1.4;
const MAGNET_TOP = 0.2;

/** How fast the magnet closes in on its goal in each stage: higher is snappier. */
const STAGE_SPEED: Readonly<Record<LineStage, number>> = {
  rest: 3,
  windup: 6,
  sinking: 2.2,
  tension: 4,
  reeling: 0.9,
  lifted: 3,
  bare: 3,
  dropped: 3,
  snapback: 8,
  blast: 7,
  defused: 3,
};

/** Stages in which the magnet is in the water and rings spread from it. */
const IN_WATER: ReadonlySet<LineStage> = new Set(['sinking', 'tension', 'reeling']);
/** Stages in which something hangs on the magnet. */
const CARRIES: ReadonlySet<LineStage> = new Set(['lifted', 'defused', 'dropped']);

// Scratch vectors of the frame loop: one line exists at a time, and nothing here allocates.
const SURFACE = new Vec3();
const GOAL = new Vec3();
const TIP = new Vec3(...ROD_TIP);
const TOP = new Vec3();
const DIRECTION = new Vec3();
const MIDDLE = new Vec3();
const TURN = new Quat();

/** Seconds a stuck line fights before it snaps back: longer the heavier the object is. */
function snapSeconds(strain: number): number {
  return 0.4 + 0.3 * strain;
}

/** Where the magnet wants to be, written into `GOAL`. */
function setGoal(stage: LineStage, elapsed: number, strain: number): void {
  switch (stage) {
    case 'rest':
      GOAL.set(...REST_POSITION);
      return;
    case 'windup':
      GOAL.set(ROD_TIP[0], ROD_TIP[1] - 0.7, ROD_TIP[2] + 0.9);
      return;
    case 'sinking':
    case 'tension':
      GOAL.set(SURFACE.x, -SINK_DEPTH, SURFACE.z);
      return;
    case 'reeling':
      GOAL.set(SURFACE.x, -0.4, SURFACE.z);
      return;
    case 'lifted':
    case 'defused':
    case 'bare':
      GOAL.set(SURFACE.x, LIFT_HEIGHT, SURFACE.z);
      return;
    case 'dropped':
      GOAL.set(SURFACE.x, elapsed < DROP_SECONDS ? 0.9 : LIFT_HEIGHT, SURFACE.z);
      return;
    case 'snapback':
      if (elapsed < snapSeconds(strain)) GOAL.set(SURFACE.x, -SINK_DEPTH, SURFACE.z);
      else GOAL.set(...REST_POSITION);
      return;
    case 'blast':
      if (elapsed < 0.25) GOAL.set(SURFACE.x, 0.2, SURFACE.z);
      else GOAL.set(...REST_POSITION);
      return;
  }
}

/** How far the magnet shakes in a stage, in meters. */
function shakeOf(stage: LineStage, elapsed: number, strain: number): number {
  if (stage === 'tension') return 0.03;
  if (stage === 'reeling') return 0.015;
  if (stage === 'snapback' && elapsed < snapSeconds(strain)) return 0.04 * strain;
  return 0;
}

/** The entities and the materials of a line, made together and destroyed together. */
interface LineParts {
  readonly cable: Entity;
  readonly magnet: Entity;
  readonly cargo: Entity;
  readonly cargoMaterial: StandardMaterial;
  readonly ripple: Entity;
  readonly rippleMaterial: StandardMaterial;
  readonly blast: Entity;
  readonly blastMaterial: StandardMaterial;
}

/**
 * The magnet, its cable, what hangs on it, and the marks it leaves on the water. It only
 * animates: which stage a cast is in, and what came up, is decided outside the scene.
 */
export function MagnetLine({ stage, strain, target, reducedMotion }: MagnetLineProps) {
  const { app } = useEngine();
  const parent = useParent();
  const [parts, setParts] = useState<LineParts | undefined>(undefined);
  /** Seconds this line has been animating, and when its stage began on that scale. */
  const timing = useRef<{ stage: LineStage; since: number; time: number }>({
    stage,
    since: 0,
    time: 0,
  });

  useLayoutEffect(() => {
    const device = app.graphicsDevice;
    const cableMaterial = unlitMaterial(GEAR_COLORS.cable);
    const magnetMaterial = litMaterial(GEAR_COLORS.magnet, true);
    const capMaterial = litMaterial(GEAR_COLORS.magnetCap, true);
    const cargoMaterial = litMaterial(GEAR_COLORS.catch, true);
    const rippleMaterial = unlitMaterial(GEAR_COLORS.ripple, 0.8);
    const blastMaterial = unlitMaterial(GEAR_COLORS.blast, 1);

    const cable = meshEntity(app, 'cable', cylinderMesh(device, 0.025, 0.025, 1, 5), cableMaterial);

    const magnet = new Entity('magnet', app);
    magnet.setLocalPosition(...REST_POSITION);
    magnet.addChild(
      meshEntity(app, 'magnet-body', cylinderMesh(device, 0.3, 0.3, 0.28, 10), magnetMaterial),
    );
    const cap = meshEntity(
      app,
      'magnet-cap',
      cylinderMesh(device, 0.12, 0.2, 0.14, 8),
      capMaterial,
    );
    cap.setLocalPosition(0, MAGNET_TOP - 0.02, 0);
    magnet.addChild(cap);
    const cargo = meshEntity(app, 'cargo', boxMesh(device, 0.5, 0.5, 0.5), cargoMaterial);
    cargo.setLocalPosition(0, -0.42, 0);
    cargo.setLocalRotation(quatFromEuler(new Quat(), 0.3, 0.6, 0.1));
    cargo.enabled = false;
    magnet.addChild(cargo);

    const ripple = meshEntity(app, 'ripple', flatRingMesh(device, 0.55, 0.7, 20), rippleMaterial);
    ripple.enabled = false;
    const blast = meshEntity(app, 'blast', icosahedronMesh(device, 0.5, 1), blastMaterial);
    blast.enabled = false;

    for (const entity of [cable, magnet, ripple, blast]) parent.addChild(entity);
    setParts({ cable, magnet, cargo, cargoMaterial, ripple, rippleMaterial, blast, blastMaterial });
    return () => {
      setParts(undefined);
      for (const entity of [cable, magnet, ripple, blast]) entity.destroy();
      for (const material of [
        cableMaterial,
        magnetMaterial,
        capMaterial,
        cargoMaterial,
        rippleMaterial,
        blastMaterial,
      ]) {
        material.destroy();
      }
    };
  }, [app, parent]);

  // What hangs on the magnet: a defused hazard is green, anything else a catch.
  useLayoutEffect(() => {
    if (parts === undefined) return;
    parts.cargoMaterial.diffuse.fromString(
      stage === 'defused' ? GEAR_COLORS.defused : GEAR_COLORS.catch,
    );
    parts.cargoMaterial.update();
  }, [parts, stage]);

  useFrame((_, delta) => {
    if (parts === undefined) return;
    const { cable, magnet, cargo, ripple, rippleMaterial, blast, blastMaterial } = parts;

    const time = timing.current.time + delta;
    const since = timing.current.stage === stage ? timing.current.since : time;
    timing.current = { stage, since, time };
    const elapsed = time - since;
    SURFACE.set(...(target ?? DEFAULT_TARGET));

    // The magnet closes in on the goal of its stage.
    setGoal(stage, elapsed, strain);
    const shake = reducedMotion ? 0 : shakeOf(stage, elapsed, strain);
    const speed = STAGE_SPEED[stage];
    const position = magnet.getLocalPosition();
    const x = damp(position.x, GOAL.x + Math.sin(time * 41) * shake, speed, delta);
    const y = damp(position.y, GOAL.y, speed, delta);
    const z = damp(position.z, GOAL.z + Math.cos(time * 37) * shake, speed, delta);
    magnet.setLocalPosition(x, y, z);

    // The cable runs from the tip of the rod to the top of the magnet.
    TOP.set(x, y + MAGNET_TOP, z);
    DIRECTION.sub2(TOP, TIP);
    const length = DIRECTION.length();
    MIDDLE.copy(DIRECTION).mulScalar(0.5).add(TIP);
    cable.setLocalPosition(MIDDLE);
    cable.setLocalScale(1, length, 1);
    cable.setLocalRotation(TURN.setFromDirections(Vec3.UP, DIRECTION.mulScalar(1 / length)));

    // What hangs on the magnet: an item, a defused hazard, or an item about to slip back.
    cargo.enabled = CARRIES.has(stage) && !(stage === 'dropped' && elapsed >= DROP_SECONDS);

    // Rings on the water while the magnet is in it.
    const inWater = IN_WATER.has(stage);
    ripple.enabled = inWater;
    if (inWater) {
      const phase = reducedMotion ? 0.4 : (time % RIPPLE_PERIOD_SECONDS) / RIPPLE_PERIOD_SECONDS;
      const scale = 0.6 + phase * 1.8;
      ripple.setLocalPosition(SURFACE.x, 0.05, SURFACE.z);
      ripple.setLocalScale(scale, scale, scale);
      rippleMaterial.opacity = 0.8 * (1 - phase);
      rippleMaterial.update();
    }

    // A hazard that goes off: a flash that grows and fades.
    const flashing = stage === 'blast' && elapsed < BLAST_SECONDS;
    blast.enabled = flashing;
    if (flashing) {
      const phase = elapsed / BLAST_SECONDS;
      const scale = reducedMotion ? 2 : 0.4 + phase * 4;
      blast.setLocalPosition(SURFACE.x, 0.3, SURFACE.z);
      blast.setLocalScale(scale, scale, scale);
      blastMaterial.opacity = 1 - phase;
      blastMaterial.update();
    }
  });

  return null;
}
