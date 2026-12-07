import type { ToolClass } from '@deeppull/game-data';

import type { TransactionPhase } from '../../chain/transaction-machine.ts';
import {
  CAST_ACTION,
  lineStage,
  type CastView,
  type LineStage,
  type Strain,
} from '../fishing-flow.ts';

/**
 * Which animation clip the player's figure plays (PRD 13.3 and 15.3 group 8): idle and walk
 * from the on foot movement, the fishing clips from the transaction state of the player's own
 * cast or scan, and a reaction to the decrypted result. Pure functions; the player model in
 * `entities/player` plays what they choose. Presentation only: nothing here reaches the chain,
 * and the choice is never shown to anyone but this player.
 */

/**
 * The clips of the player model (A-043), by the names the asset pipeline keeps. `jog` is never
 * chosen on its own: it blends with `walk` by the ground speed (`jogShare`).
 */
export const PLAYER_CLIPS = [
  'idle',
  'walk',
  'jog',
  'cast',
  'reel',
  'strain_almost',
  'strain_heavy',
  'strain_immovable',
  'winch',
  'crane',
  'detector_sweep',
  // The model also carries `celebrate` (both fists up with a bounce). The game no longer plays it
  // (bug 164): a find is held up from the fist instead (`fish_lift`), so it is not loaded.
  'disappointed',
  // The driver (`systems/driving/boarding.ts`): seated at the wheel, getting in and out of the
  // starter car (`enter_vehicle`, `exit_vehicle`), the pickup, and the heavy truck (one pair per
  // seat height), and sliding over to the passenger seat.
  'drive',
  'enter_vehicle',
  'exit_vehicle',
  'enter_pickup',
  'exit_pickup',
  'enter_truck',
  'exit_truck',
  'shuffle_seat',
  // In the water (`water-state.ts`): wading, treading water, the breaststroke, the heads-up
  // crawl, and pulling out onto a dock or a quay wall.
  'wade',
  'swim_idle',
  'swim',
  'swim_fast',
  'climb_out',
  // Magnet fishing in the world (`systems/fishing/rig-stage.ts`): the ready stance with the
  // magnet hanging from the right hand, the rope paying out through the left hand while the
  // magnet flies and sinks, and the last pull that lifts the magnet and its catch out.
  'fish_ready',
  'fish_payout',
  'fish_lift',
  // The jump on foot (`systems/player/jump.ts`): the wind-up, push, and rise; the fall, also
  // off an edge; and the landing that takes the weight in the knees.
  'jump',
  'fall',
  'land',
] as const;

export type PlayerClip = (typeof PLAYER_CLIPS)[number];

/** True for a clip name of the player model. */
export function isPlayerClip(name: string): name is PlayerClip {
  return (PLAYER_CLIPS as readonly string[]).includes(name);
}

/**
 * The ground speed of the walk clip in meters per second, used when the clip does not carry
 * its own `speed` in the glTF extras (player-character report: 1.4 m/s).
 */
export const WALK_CLIP_SPEED = 1.4;

/**
 * The ground speed of the jog clip in meters per second when its extras lack one
 * (player-character report: 3.8 m/s, the run of 2026-12-04). The run on foot (`RUN_SPEED`) plays
 * it at its authored speed; the gait phase follows the ground speed, so the soles stay planted.
 */
export const JOG_CLIP_SPEED = 3.8;

/** Seconds of the cross-fade from one clip to the next. */
export const CROSS_FADE_SECONDS = 0.25;

/**
 * The figure starts walking above this ground speed and stops below the lower one, so that
 * a speed hovering around one bound does not flick between idle and walk.
 */
export const WALK_START_SPEED = 0.3;
export const WALK_STOP_SPEED = 0.15;

/**
 * Between these ground speeds the walk hands over to the jog: below the first only the walk
 * plays, above the second only the jog, and in between both, by a smooth step. The walk on foot
 * (1.5 m/s) is all walk and the run (3.8 m/s) all jog; a player who starts or stops running
 * passes through the blend as the pace eases between them.
 */
export const JOG_BLEND_FROM_SPEED = 1.9;
export const JOG_BLEND_TO_SPEED = 2.9;

/**
 * How long the reaction to a decrypted cast plays, in milliseconds: as long as the
 * transaction chip of the HUD shows the finished cast (`FINISHED_VISIBLE_MS`).
 */
export const REACTION_MS = 4_000;

/**
 * The ground speed a clip was authored at, from the extras GLTFLoader copies to
 * `clip.userData`; `fallback` (the walk's 1.4 m/s by default) when the extras are missing or
 * not a positive number.
 */
export function clipSpeedOf(userData: unknown, fallback = WALK_CLIP_SPEED): number {
  if (typeof userData !== 'object' || userData === null || !('speed' in userData)) {
    return fallback;
  }
  const { speed } = userData;
  return typeof speed === 'number' && Number.isFinite(speed) && speed > 0 ? speed : fallback;
}

/**
 * The share of the jog in the gait at a ground speed, 0 to 1: 0 up to `JOG_BLEND_FROM_SPEED`,
 * 1 from `JOG_BLEND_TO_SPEED`, a smooth step in between. Always 0 for a model without a jog.
 */
export function jogShare(groundSpeed: number, hasJog: boolean): number {
  if (!hasJog || !Number.isFinite(groundSpeed)) return 0;
  const k = (groundSpeed - JOG_BLEND_FROM_SPEED) / (JOG_BLEND_TO_SPEED - JOG_BLEND_FROM_SPEED);
  const t = Math.min(1, Math.max(0, k));
  return t * t * (3 - 2 * t);
}

/**
 * Gait cycles per second at a ground speed. A cycle of a clip covers `stride` meters of ground
 * (its authored speed times its length), so `groundSpeed / stride` cycles per second keep the
 * soles planted; while the walk and the jog blend, the stride blends with them. Both clips then
 * play at the same phase, so their legs line up. 0 while the player stands, never backward.
 */
export function gaitCyclesPerSecond(
  groundSpeed: number,
  walkStride: number,
  jogStride: number,
  share: number,
): number {
  if (!Number.isFinite(groundSpeed) || groundSpeed <= 0) return 0;
  const stride = walkStride + (jogStride - walkStride) * Math.min(1, Math.max(0, share));
  return Number.isFinite(stride) && stride > 0 ? groundSpeed / stride : 0;
}

/** Whether the figure walks at `speed`, given whether it walked a moment ago. */
export function isWalking(speed: number, wasWalking: boolean): boolean {
  return speed > (wasWalking ? WALK_STOP_SPEED : WALK_START_SPEED);
}

/** How a tool class is worked: the rope by hand, the two winch magnets by crank, or the crane. */
export type ToolMotion = 'hand' | 'winch' | 'crane';

/**
 * Class 1 is the rope magnet thrown by hand; classes 2 and 3 are the winch magnets of the pickup
 * and the heavy truck; class 4 is the electromagnet on the crane truck (PRD 8.2).
 */
export function toolMotion(toolClass: ToolClass): ToolMotion {
  switch (toolClass) {
    case 1:
      return 'hand';
    case 2:
    case 3:
      return 'winch';
    case 4:
      return 'crane';
  }
}

/** One chain action of the player as the activity store reports it. */
export interface ActionState {
  readonly phase: Exclude<TransactionPhase, 'idle'>;
  /** When the action entered this phase, in milliseconds. */
  readonly since: number;
}

/** Everything the choice of a clip depends on, read once per frame. */
export interface PlayerFacts {
  /** The figure walks (`isWalking`). */
  readonly walking: boolean;
  /** The player's newest cast, while it runs or just finished. */
  readonly cast: ActionState | undefined;
  /** The tool of that cast. */
  readonly castTool: ToolClass | undefined;
  /** Its decrypted result, once there is one. */
  readonly castView: CastView | undefined;
  /** The player's newest detector scan, while it runs or just finished. */
  readonly scan: ActionState | undefined;
  /** Milliseconds, on the clock of `since`. */
  readonly now: number;
  /**
   * The clip of the fishing rig while the player fishes in the world (`fishingClip`), which
   * then takes the place of the cast clips below; undefined otherwise.
   */
  readonly fishing?: PlayerClip | undefined;
}

const RUNNING: ReadonlySet<TransactionPhase> = new Set([
  'preparing',
  'awaitingSignature',
  'pending',
  'confirmed',
  'decrypting',
]);

function isRunning(action: ActionState): boolean {
  return RUNNING.has(action.phase);
}

/** The strain clip of each strain level of a stuck object. */
const STRAIN_CLIPS: Readonly<Record<Strain, PlayerClip>> = {
  almost: 'strain_almost',
  heavy: 'strain_heavy',
  immovable: 'strain_immovable',
};

/**
 * The clip for a stage of the line (`lineStage` of the fishing flow) and the tool in use.
 *
 * - Hand rope: the throw (`cast`) while winding up and while the magnet flies and sinks, then
 *   hand over hand (`reel`) while the cable tightens and the line comes in.
 * - Winch and crane magnets are lowered and raised by the machine, so the whole cast is the
 *   crank (`winch`) or the levers (`crane`).
 * - A stuck object: by hand, the strain clip of its strain level, which is what the hand line
 *   shows. A winch or crane keeps working its crank or levers, because the strain clips hold a
 *   hand line that a machine cast does not have (the line in the lake view still shakes).
 * - Something came up (an item, or a hazard defused for its bounty): no clip of its own, so the
 *   figure stands (`idle`). Away from the fishing rig there is no magnet in the hand to hold up,
 *   and the angler never cheers or jumps at a find.
 * - Nothing, a full cargo hold, or a hazard that went off: `disappointed`.
 */
export function clipForStage(
  stage: LineStage,
  tool: ToolMotion,
  strain: CastView | undefined,
): PlayerClip | undefined {
  switch (stage) {
    case 'rest':
    case 'lifted':
    case 'defused':
      return undefined;
    case 'windup':
    case 'sinking':
      return tool === 'hand' ? 'cast' : tool;
    case 'tension':
    case 'reeling':
      return tool === 'hand' ? 'reel' : tool;
    case 'snapback':
      if (tool !== 'hand') return tool;
      return strain?.kind === 'stuck' ? STRAIN_CLIPS[strain.strain] : 'strain_heavy';
    case 'bare':
    case 'dropped':
    case 'blast':
      return 'disappointed';
  }
}

/**
 * The clip the figure plays now, in this order:
 *
 * 1. Walking always wins: a player who walks away from a cast in progress walks. `walk` stands
 *    for the whole gait: the animator blends the walk into the jog by the ground speed.
 * 2. A cast in progress, by its stage and tool.
 * 3. A detector scan in progress: `detector_sweep`.
 * 4. The result of a cast that finished during the last `REACTION_MS`.
 * 5. Otherwise `idle`. A failed transaction is not a result: the figure simply stands.
 */
export function selectPlayerClip(facts: PlayerFacts): PlayerClip {
  if (facts.walking) return 'walk';
  const { cast, scan } = facts;
  // Fishing in the world: the rig's clip, except that a running scan sweeps the detector.
  if (facts.fishing !== undefined) {
    return scan !== undefined && isRunning(scan) ? 'detector_sweep' : facts.fishing;
  }
  const tool = toolMotion(facts.castTool ?? 1);
  if (cast !== undefined && isRunning(cast)) {
    return (
      clipForStage(
        lineStage({ phase: cast.phase, action: CAST_ACTION }, undefined),
        tool,
        undefined,
      ) ?? 'idle'
    );
  }
  if (scan !== undefined && isRunning(scan)) return 'detector_sweep';
  if (cast?.phase === 'done' && facts.now - cast.since < REACTION_MS) {
    const stage = lineStage({ phase: 'done', action: CAST_ACTION }, facts.castView);
    return clipForStage(stage, tool, facts.castView) ?? 'idle';
  }
  return 'idle';
}

/**
 * True for a clip that plays once and then holds its last frame. The throw is one motion per
 * cast; its last frame is the first (the clips are seamless loops), the line held at the hip.
 * Getting in and out of a vehicle are one motion each, from the door to the seat and back, and
 * so are the slide to the passenger seat, climbing out of the water, the jump, and the landing.
 * Every other clip loops (the fall too, for a long drop).
 */
const ONCE_CLIPS: ReadonlySet<PlayerClip> = new Set<PlayerClip>([
  'cast',
  'enter_vehicle',
  'exit_vehicle',
  'enter_pickup',
  'exit_pickup',
  'enter_truck',
  'exit_truck',
  'shuffle_seat',
  'climb_out',
  'fish_lift',
  'jump',
  'land',
]);

/** True for a clip that plays once and holds its last frame (`ONCE_CLIPS`). */
export function playsOnce(clip: PlayerClip): boolean {
  return ONCE_CLIPS.has(clip);
}

/** The newest action of a kind among the activities the activity store keeps. */
export function newestAction(
  activities: readonly {
    readonly action: string;
    readonly phase: ActionState['phase'];
    readonly since: number;
  }[],
  action: string,
): ActionState | undefined {
  let found: ActionState | undefined;
  for (const activity of activities) {
    if (activity.action !== action) continue;
    if (found === undefined || activity.since >= found.since) {
      found = { phase: activity.phase, since: activity.since };
    }
  }
  return found;
}
