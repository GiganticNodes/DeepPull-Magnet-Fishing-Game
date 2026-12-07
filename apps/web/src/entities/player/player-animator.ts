import { AnimClip, AnimEvaluator, DefaultAnimBinder, type GraphNode } from 'playcanvas';

import type { ModelAnimation } from '../../assets/loaders.ts';
import {
  JOG_CLIP_SPEED,
  WALK_CLIP_SPEED,
  clipSpeedOf,
  gaitCyclesPerSecond,
  isPlayerClip,
  jogShare,
  playsOnce,
  type PlayerClip,
} from '../../systems/player/player-clips.ts';

import { publishGait } from './gait-feed.ts';

/** The clips of the gait: `walk` stands for both, the jog blends in by the ground speed. */
const GAIT: ReadonlySet<PlayerClip> = new Set(['walk', 'jog']);

/** The clip whose presence a clip follows: the jog fades in and out with the walk. */
function groupOf(clip: PlayerClip): PlayerClip {
  return GAIT.has(clip) ? 'walk' : clip;
}

/**
 * One animation of the model: its track and the glTF extras of its animation (the gait clips
 * carry `speed`). `modelAnimations` of `assets/loaders.ts` reads them from a loaded model.
 */
export type PlayerClipSource = ModelAnimation;

/** A clip of the model with the state three's `AnimationAction` kept. */
interface Action {
  readonly clip: AnimClip;
  /** How fast it plays when it is not a gait clip: 1 as authored, 0 to hold its pose. */
  timeScale: number;
  /** True between `play` and `stop`, as three's active actions. */
  running: boolean;
}

/**
 * Plays the clips of the player model on its skeleton: one clip at a time, cross-faded, with
 * the walk and the jog blended by the ground speed at one shared gait phase, so the legs of the
 * two line up and the soles stay planted at any speed. Which clip plays is chosen by
 * `selectPlayerClip`; this class only drives PlayCanvas's animation evaluator. One instance per
 * mounted model.
 *
 * The weights are set here every frame instead of with fades of the engine, so that the
 * cross-fade and the gait blend never fight, and they always add up to one: a blend never pulls
 * the skeleton toward its rest pose. The evaluator blends its clips one after the other (the
 * first sets the pose, each next one is mixed in by its blend weight), so each clip gets its
 * share of the running total as its blend weight: the result is the weighted average three's
 * mixer made of the same weights.
 */
export class PlayerAnimator {
  private readonly evaluator: AnimEvaluator;
  /** The clips, in the order the evaluator blends them. */
  private readonly actions = new Map<PlayerClip, Action>();
  /** How present each clip group is, 0 to 1, while it fades in or out. */
  private readonly presence = new Map<PlayerClip, number>();
  private playing: PlayerClip | undefined;
  private fadeSeconds = 0;
  /** The ground speed of this frame, for the gait. */
  private groundSpeed = 0;
  /** The gait phase, in cycles; its fraction is where both gait clips are. */
  private gaitPhase = 0;
  /** True while the gait holds its stride (a running jump in the air). */
  private gaitHeld = false;
  /** The ground speed of the walk clip, from its glTF extras. */
  readonly walkClipSpeed: number;
  /** The ground speed of the jog clip, from its glTF extras, or undefined without a jog. */
  readonly jogClipSpeed: number | undefined;

  constructor(root: GraphNode, clips: readonly PlayerClipSource[]) {
    this.evaluator = new AnimEvaluator(new DefaultAnimBinder(root));
    let walkSpeed: number | undefined;
    let jogSpeed: number | undefined;
    for (const { track, extras } of clips) {
      const name = track.name;
      if (!isPlayerClip(name) || this.actions.has(name)) continue;
      // Once clips stop on their last frame (three's `LoopOnce` with `clampWhenFinished`); the
      // gait clips are posed by the shared phase, never by the evaluator's clock.
      const clip = new AnimClip(track, 0, GAIT.has(name) ? 0 : 1, false, !playsOnce(name));
      clip.blendWeight = 0;
      this.evaluator.addClip(clip);
      this.actions.set(name, { clip, timeScale: 1, running: false });
      if (name === 'walk') walkSpeed = clipSpeedOf(extras, WALK_CLIP_SPEED);
      if (name === 'jog') jogSpeed = clipSpeedOf(extras, JOG_CLIP_SPEED);
    }
    this.walkClipSpeed = walkSpeed ?? clipSpeedOf(undefined);
    this.jogClipSpeed = jogSpeed;
  }

  /** True when the model has this clip. */
  has(clip: PlayerClip): boolean {
    return this.actions.has(clip);
  }

  /** The clip playing now, or undefined before the first `play` or without clips. */
  get current(): PlayerClip | undefined {
    return this.playing;
  }

  /** The share of the jog in the gait now, 0 to 1. */
  get jogShare(): number {
    return jogShare(this.groundSpeed, this.actions.has('jog') && this.actions.has('walk'));
  }

  /**
   * Fades from the clip playing now to `clip` over `fadeSeconds`. A clip the model lacks plays
   * `idle` instead (the jog plays the walk); asking for the clip that plays already changes
   * nothing.
   */
  play(clip: PlayerClip, fadeSeconds: number): void {
    const wanted = clip === 'jog' ? 'walk' : clip;
    const next = this.actions.has(wanted) ? wanted : 'idle';
    if (next === this.playing) return;
    if (!this.actions.has(next)) return;
    const first = this.playing === undefined;
    const members = next === 'walk' ? (['walk', 'jog'] as const) : [next];
    // A gait that was fully gone sets off with the left foot, as both clips start.
    if (next === 'walk' && (this.presence.get('walk') ?? 0) <= 0) this.gaitPhase = 0;
    for (const member of members) {
      const action = this.actions.get(member);
      if (action === undefined) continue;
      if (GAIT.has(member)) {
        // Posed by the phase: it only has to run.
        action.clip.resume();
      } else {
        // From its first frame, at its own pace.
        action.clip.speed = action.timeScale;
        action.clip.play();
      }
      action.running = true;
    }
    if (first) {
      this.presence.clear();
      this.presence.set(next, 1);
    } else if (!this.presence.has(next)) {
      this.presence.set(next, 0);
    }
    this.fadeSeconds = Math.max(0, fadeSeconds);
    this.playing = next;
  }

  /** Sets how fast a clip plays: 1 as authored, 0 to hold its pose. The gait follows `setGait`. */
  setTimeScale(clip: PlayerClip, scale: number): void {
    if (GAIT.has(clip)) return;
    const action = this.actions.get(clip);
    if (action === undefined) return;
    action.timeScale = scale;
    action.clip.speed = scale;
  }

  /**
   * Holds a clip at `seconds` from its start: the caller poses it every frame by its own clock,
   * as the getting in and out of a vehicle follow the sequence that moves the figure and the
   * door. The clip plays at its own pace again the next time it starts. The gait follows
   * `setGait`.
   */
  seek(clip: PlayerClip, seconds: number): void {
    if (GAIT.has(clip)) return;
    const action = this.actions.get(clip);
    if (action === undefined || !Number.isFinite(seconds)) return;
    action.clip.speed = 0;
    action.clip.time = Math.min(action.clip.track.duration, Math.max(0, seconds));
  }

  /**
   * Holds the gait's stride where it is (true) or lets it run on (false): in the air of a running
   * jump the legs and arms keep the stride they left the ground with (`jump-motion.ts`).
   */
  holdGait(held: boolean): void {
    this.gaitHeld = held;
  }

  /** The ground speed of the figure this frame, in meters per second: it drives the gait. */
  setGait(groundSpeed: number): void {
    this.groundSpeed = Number.isFinite(groundSpeed) && groundSpeed > 0 ? groundSpeed : 0;
  }

  /** Advances the clips, their fades, and the gait by `delta` seconds and poses the skeleton. */
  update(delta: number): void {
    const step = Math.max(0, delta);
    this.advancePresence(step);
    this.advanceGait(step);
    this.applyWeights();
    this.evaluator.update(step);
  }

  /**
   * Stops every clip and forgets what played, so the next `play` starts afresh. The animator
   * stays usable: React may run an effect's cleanup and mount again while the animator lives
   * on (a remount in development once broke the next `play` this way), so the evaluator and its
   * bindings stay; they go with the model's entities.
   */
  dispose(): void {
    for (const action of this.actions.values()) this.stop(action);
    this.presence.clear();
    this.playing = undefined;
    this.gaitPhase = 0;
    this.gaitHeld = false;
  }

  private stop(action: Action): void {
    action.clip.stop();
    action.running = false;
    action.clip.blendWeight = 0;
  }

  /** Moves every group toward full presence (the one playing) or none, linearly over the fade. */
  private advancePresence(delta: number): void {
    const rate = this.fadeSeconds > 0 ? delta / this.fadeSeconds : Infinity;
    for (const [group, value] of this.presence) {
      const target = group === this.playing ? 1 : 0;
      const next = target > value ? Math.min(target, value + rate) : Math.max(target, value - rate);
      if (next <= 0 && group !== this.playing) {
        this.presence.delete(group);
        for (const clip of group === 'walk' ? (['walk', 'jog'] as const) : [group]) {
          const action = this.actions.get(clip);
          if (action !== undefined) this.stop(action);
        }
      } else {
        this.presence.set(group, next);
      }
    }
  }

  /** Advances the shared gait phase and poses the walk and the jog at it. */
  private advanceGait(delta: number): void {
    if (!this.presence.has('walk')) return;
    const walk = this.actions.get('walk')?.clip;
    const jog = this.actions.get('jog')?.clip;
    const share = this.jogShare;
    const walkStride = this.walkClipSpeed * (walk?.track.duration ?? 0);
    const jogStride =
      jog === undefined ? walkStride : (this.jogClipSpeed ?? JOG_CLIP_SPEED) * jog.track.duration;
    const cycles = this.gaitHeld
      ? 0
      : gaitCyclesPerSecond(this.groundSpeed, walkStride, jogStride, share);
    this.gaitPhase = (this.gaitPhase + cycles * delta) % 1;
    for (const clip of [walk, jog]) {
      if (clip === undefined) continue;
      clip.time = this.gaitPhase * clip.track.duration;
    }
    // The footsteps land on the pose (`systems/audio/footstep-sounds.ts`).
    publishGait(this.gaitPhase, this.presence.get('walk') ?? 0, share);
  }

  /** Gives every clip its weight: presence, split by the gait share, normalized to one. */
  private applyWeights(): void {
    const share = this.jogShare;
    let total = 0;
    for (const value of this.presence.values()) total += value;
    const scale = total > 0 ? 1 / total : 0;
    // Blended in order: each clip's blend weight is its share of the weights so far, so the
    // first sets the pose and the sum comes out as the weighted average.
    let sofar = 0;
    for (const [clip, action] of this.actions) {
      const presence = action.running ? (this.presence.get(groupOf(clip)) ?? 0) : 0;
      let weight = presence * scale;
      if (clip === 'walk') weight *= 1 - share;
      if (clip === 'jog') weight *= share;
      if (weight <= 0) {
        action.clip.blendWeight = 0;
        continue;
      }
      sofar += weight;
      action.clip.blendWeight = weight / sofar;
    }
  }
}
