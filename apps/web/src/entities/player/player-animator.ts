import {
  AnimationMixer,
  LoopOnce,
  LoopRepeat,
  type AnimationAction,
  type AnimationClip,
  type Object3D,
} from 'three';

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

/** The clips of the gait: `walk` stands for both, the jog blends in by the ground speed. */
const GAIT: ReadonlySet<PlayerClip> = new Set(['walk', 'jog']);

/** The clip whose presence a clip follows: the jog fades in and out with the walk. */
function groupOf(clip: PlayerClip): PlayerClip {
  return GAIT.has(clip) ? 'walk' : clip;
}

/**
 * Plays the clips of the player model on its skeleton: one clip at a time, cross-faded, with
 * the walk and the jog blended by the ground speed at one shared gait phase, so the legs of the
 * two line up and the soles stay planted at any speed. Which clip plays is chosen by
 * `selectPlayerClip`; this class only drives three's mixer. One instance per mounted model.
 *
 * The weights are set here every frame instead of with three's fades, so that the cross-fade
 * and the gait blend never fight, and they always add up to one: a blend never pulls the
 * skeleton toward its rest pose.
 */
export class PlayerAnimator {
  private readonly mixer: AnimationMixer;
  private readonly actions = new Map<PlayerClip, AnimationAction>();
  /** How present each clip group is, 0 to 1, while it fades in or out. */
  private readonly presence = new Map<PlayerClip, number>();
  private playing: PlayerClip | undefined;
  private fadeSeconds = 0;
  /** The ground speed of this frame, for the gait. */
  private groundSpeed = 0;
  /** The gait phase, in cycles; its fraction is where both gait clips are. */
  private gaitPhase = 0;
  /** The ground speed of the walk clip, from its glTF extras. */
  readonly walkClipSpeed: number;
  /** The ground speed of the jog clip, from its glTF extras, or undefined without a jog. */
  readonly jogClipSpeed: number | undefined;

  constructor(root: Object3D, clips: readonly AnimationClip[]) {
    this.mixer = new AnimationMixer(root);
    let walkSpeed: number | undefined;
    let jogSpeed: number | undefined;
    for (const clip of clips) {
      if (!isPlayerClip(clip.name) || this.actions.has(clip.name)) continue;
      const action = this.mixer.clipAction(clip);
      if (playsOnce(clip.name)) {
        action.setLoop(LoopOnce, 1);
        action.clampWhenFinished = true;
      } else {
        action.setLoop(LoopRepeat, Infinity);
      }
      // The gait clips are posed by the shared phase, never by the mixer's clock.
      if (GAIT.has(clip.name)) action.timeScale = 0;
      this.actions.set(clip.name, action);
      if (clip.name === 'walk') walkSpeed = clipSpeedOf(clip.userData, WALK_CLIP_SPEED);
      if (clip.name === 'jog') jogSpeed = clipSpeedOf(clip.userData, JOG_CLIP_SPEED);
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
      if (!GAIT.has(member) || !action.isRunning()) {
        action.reset();
        if (GAIT.has(member)) action.timeScale = 0;
      }
      action.enabled = true;
      action.play();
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
    if (action !== undefined) action.timeScale = scale;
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
    this.mixer.update(step);
  }

  /**
   * Stops every clip and forgets what played, so the next `play` starts afresh. The animator
   * stays usable: in development React runs an effect's cleanup and mounts again while the
   * memoized animator lives on, and uncaching the mixer's bindings here would break the next
   * `play`. The mixer and its bindings go with the model's copy of the scene.
   */
  dispose(): void {
    this.mixer.stopAllAction();
    this.presence.clear();
    this.playing = undefined;
    this.gaitPhase = 0;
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
          this.actions.get(clip)?.stop();
        }
      } else {
        this.presence.set(group, next);
      }
    }
  }

  /** Advances the shared gait phase and poses the walk and the jog at it. */
  private advanceGait(delta: number): void {
    if (!this.presence.has('walk')) return;
    const walk = this.actions.get('walk');
    const jog = this.actions.get('jog');
    const share = this.jogShare;
    const walkStride = this.walkClipSpeed * (walk?.getClip().duration ?? 0);
    const jogStride =
      jog === undefined
        ? walkStride
        : (this.jogClipSpeed ?? JOG_CLIP_SPEED) * jog.getClip().duration;
    const cycles = gaitCyclesPerSecond(this.groundSpeed, walkStride, jogStride, share);
    this.gaitPhase = (this.gaitPhase + cycles * delta) % 1;
    for (const action of [walk, jog]) {
      if (action === undefined) continue;
      action.time = this.gaitPhase * action.getClip().duration;
    }
  }

  /** Gives every action its weight: presence, split by the gait share, normalized to one. */
  private applyWeights(): void {
    const share = this.jogShare;
    let total = 0;
    for (const value of this.presence.values()) total += value;
    const scale = total > 0 ? 1 / total : 0;
    for (const [clip, action] of this.actions) {
      const presence = this.presence.get(groupOf(clip)) ?? 0;
      let weight = presence * scale;
      if (clip === 'walk') weight *= 1 - share;
      if (clip === 'jog') weight *= share;
      action.setEffectiveWeight(weight);
    }
  }
}
