import { useFrame } from '@react-three/fiber';
import { useRef } from 'react';
import { MathUtils, Vector3, type Group, type Mesh, type MeshBasicMaterial } from 'three';

import type { LineStage } from '../../systems/fishing-flow.ts';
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
const SURFACE = new Vector3();
const GOAL = new Vector3();
const TIP = new Vector3(...ROD_TIP);
const TOP = new Vector3();
const DIRECTION = new Vector3();
const UP = new Vector3(0, 1, 0);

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
      GOAL.copy(SURFACE).setY(-SINK_DEPTH);
      return;
    case 'reeling':
      GOAL.copy(SURFACE).setY(-0.4);
      return;
    case 'lifted':
    case 'defused':
    case 'bare':
      GOAL.copy(SURFACE).setY(LIFT_HEIGHT);
      return;
    case 'dropped':
      GOAL.copy(SURFACE).setY(elapsed < DROP_SECONDS ? 0.9 : LIFT_HEIGHT);
      return;
    case 'snapback':
      if (elapsed < snapSeconds(strain)) GOAL.copy(SURFACE).setY(-SINK_DEPTH);
      else GOAL.set(...REST_POSITION);
      return;
    case 'blast':
      if (elapsed < 0.25) GOAL.copy(SURFACE).setY(0.2);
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

/**
 * The magnet, its cable, what hangs on it, and the marks it leaves on the water. It only
 * animates: which stage a cast is in, and what came up, is decided outside the scene.
 */
export function MagnetLine({ stage, strain, target, reducedMotion }: MagnetLineProps) {
  const magnet = useRef<Group>(null);
  const cable = useRef<Mesh>(null);
  const cargo = useRef<Mesh>(null);
  const ripple = useRef<Mesh>(null);
  const blast = useRef<Mesh>(null);
  /** Seconds this line has been animating, and when its stage began on that scale. */
  const timing = useRef<{ stage: LineStage; since: number; time: number }>({
    stage,
    since: 0,
    time: 0,
  });

  useFrame((_, delta) => {
    const magnetNow = magnet.current;
    const cableNow = cable.current;
    const cargoNow = cargo.current;
    const rippleNow = ripple.current;
    const blastNow = blast.current;
    if (!magnetNow || !cableNow || !cargoNow || !rippleNow || !blastNow) return;

    const time = timing.current.time + delta;
    const since = timing.current.stage === stage ? timing.current.since : time;
    timing.current = { stage, since, time };
    const elapsed = time - since;
    SURFACE.set(...(target ?? DEFAULT_TARGET));

    // The magnet closes in on the goal of its stage.
    setGoal(stage, elapsed, strain);
    const shake = reducedMotion ? 0 : shakeOf(stage, elapsed, strain);
    const speed = STAGE_SPEED[stage];
    const position = magnetNow.position;
    position.x = MathUtils.damp(position.x, GOAL.x + Math.sin(time * 41) * shake, speed, delta);
    position.y = MathUtils.damp(position.y, GOAL.y, speed, delta);
    position.z = MathUtils.damp(position.z, GOAL.z + Math.cos(time * 37) * shake, speed, delta);

    // The cable runs from the tip of the rod to the top of the magnet.
    TOP.copy(position).setY(position.y + MAGNET_TOP);
    DIRECTION.subVectors(TOP, TIP);
    const length = DIRECTION.length();
    cableNow.position.copy(TIP).addScaledVector(DIRECTION, 0.5);
    cableNow.scale.set(1, length, 1);
    cableNow.quaternion.setFromUnitVectors(UP, DIRECTION.divideScalar(length));

    // What hangs on the magnet: an item, a defused hazard, or an item about to slip back.
    cargoNow.visible = CARRIES.has(stage) && !(stage === 'dropped' && elapsed >= DROP_SECONDS);

    // Rings on the water while the magnet is in it.
    rippleNow.visible = IN_WATER.has(stage);
    if (rippleNow.visible) {
      const phase = reducedMotion ? 0.4 : (time % RIPPLE_PERIOD_SECONDS) / RIPPLE_PERIOD_SECONDS;
      rippleNow.position.set(SURFACE.x, 0.05, SURFACE.z);
      rippleNow.scale.setScalar(0.6 + phase * 1.8);
      (rippleNow.material as MeshBasicMaterial).opacity = 0.8 * (1 - phase);
    }

    // A hazard that goes off: a flash that grows and fades.
    blastNow.visible = stage === 'blast' && elapsed < BLAST_SECONDS;
    if (blastNow.visible) {
      const phase = elapsed / BLAST_SECONDS;
      blastNow.position.set(SURFACE.x, 0.3, SURFACE.z);
      blastNow.scale.setScalar(reducedMotion ? 2 : 0.4 + phase * 4);
      (blastNow.material as MeshBasicMaterial).opacity = 1 - phase;
    }
  });

  return (
    <>
      <mesh ref={cable}>
        <cylinderGeometry args={[0.025, 0.025, 1, 5]} />
        <meshBasicMaterial color={GEAR_COLORS.cable} />
      </mesh>

      <group ref={magnet} position={REST_POSITION}>
        <mesh>
          <cylinderGeometry args={[0.3, 0.3, 0.28, 10]} />
          <meshStandardMaterial color={GEAR_COLORS.magnet} flatShading />
        </mesh>
        <mesh position={[0, MAGNET_TOP - 0.02, 0]}>
          <cylinderGeometry args={[0.12, 0.2, 0.14, 8]} />
          <meshStandardMaterial color={GEAR_COLORS.magnetCap} flatShading />
        </mesh>
        <mesh ref={cargo} position={[0, -0.42, 0]} rotation={[0.3, 0.6, 0.1]} visible={false}>
          <boxGeometry args={[0.5, 0.5, 0.5]} />
          <meshStandardMaterial
            color={stage === 'defused' ? GEAR_COLORS.defused : GEAR_COLORS.catch}
            flatShading
          />
        </mesh>
      </group>

      <mesh ref={ripple} rotation={[-Math.PI / 2, 0, 0]} visible={false}>
        <ringGeometry args={[0.55, 0.7, 20]} />
        <meshBasicMaterial color={GEAR_COLORS.ripple} transparent opacity={0.8} />
      </mesh>

      <mesh ref={blast} visible={false}>
        <icosahedronGeometry args={[0.5, 1]} />
        <meshBasicMaterial color={GEAR_COLORS.blast} transparent opacity={1} />
      </mesh>
    </>
  );
}
