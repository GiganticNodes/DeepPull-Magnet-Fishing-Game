import {
  AnimClip,
  AnimEvaluator,
  DefaultAnimBinder,
  type AnimTrack,
  type GraphNode,
} from 'playcanvas';

/**
 * The clips of a skinned model placed by `ModelSlot` (characters, and any slot model that ships
 * clips): one clip shows at a time, cross-faded into the next, the way the player's clips are
 * (`entities/player/player-animator.ts`). A model with an `idle` clip idles from the moment it
 * is placed, from its own point of the loop, so a row of people never breathes in step. Whoever
 * places the model picks other clips by name (`play`), or poses a clip at a time of an outside
 * clock (`playAt`, the merchant's weigh in step with his counter scale). Presentation only.
 */

/** The clip a model plays when nothing else is asked for. */
export const IDLE_CLIP = 'idle';

/** How long one clip fades into the next, in seconds. */
export const CLIP_FADE_SECONDS = 0.35;

export interface SlotClipsOptions {
  /**
   * Where in their loops the clips start, as a share of each clip's length (0 to 1). Give every
   * placement its own (`ModelSlot` draws one at random) so copies of a model do not move as one.
   */
  readonly phase?: number;
}

/** One clip of the model. */
interface Entry {
  readonly clip: AnimClip;
  /** True while an outside clock sets its time (`playAt`): it does not run on its own. */
  held: boolean;
}

/**
 * Moves each presence toward 1 for the clip playing and 0 for the others, linearly over
 * `fadeSeconds` (at once without a fade). Presences that reached 0 are dropped, except the one
 * playing.
 */
export function fadePresences(
  presences: Map<string, number>,
  playing: string | undefined,
  delta: number,
  fadeSeconds: number,
): void {
  const rate = fadeSeconds > 0 ? Math.max(0, delta) / fadeSeconds : Infinity;
  for (const [name, value] of presences) {
    const target = name === playing ? 1 : 0;
    const next = target > value ? Math.min(target, value + rate) : Math.max(target, value - rate);
    if (next <= 0 && name !== playing) presences.delete(name);
    else presences.set(name, next);
  }
}

/**
 * The blend weights that give the weighted average of `weights` (normalized to one) with
 * PlayCanvas's evaluator, which blends its clips one after the other: the first sets the pose
 * and each next one is mixed in by its blend weight. So each clip gets its share of the running
 * total, and a blend never pulls the skeleton toward its rest pose.
 */
export function evaluatorWeights(weights: readonly number[]): number[] {
  let total = 0;
  for (const weight of weights) total += Math.max(0, weight);
  let sofar = 0;
  return weights.map((weight) => {
    const share = total > 0 ? Math.max(0, weight) / total : 0;
    if (share <= 0) return 0;
    sofar += share;
    return share / sofar;
  });
}

/** Plays the named clips of one placement of a skinned model. */
export class SlotClips {
  private readonly evaluator: AnimEvaluator;
  /** The clips by name, in the order the evaluator blends them. */
  private readonly entries = new Map<string, Entry>();
  private readonly presences = new Map<string, number>();
  private playing: string | undefined;
  private fadeSeconds = CLIP_FADE_SECONDS;
  /** True to hold the pose where it is (less motion asked for); fades still finish. */
  paused = false;
  /**
   * Called at the end of every `update`, once the clips posed the skeleton: a caller layers its
   * own offsets on the bones there (a hurt animal's lowered head and favored leg), and the next
   * update poses from the clips afresh, so offsets never pile up.
   */
  afterPose: ((delta: number) => void) | undefined = undefined;

  /**
   * @param root The placement's root, as `instantiateRenderEntity` made it: the tracks find
   *   their nodes under it by the names in the file (`mixamorig:Hips`).
   * @param tracks The animation tracks of the model (`modelTracks` of `assets/loaders.ts`).
   */
  constructor(root: GraphNode, tracks: readonly AnimTrack[], options: SlotClipsOptions = {}) {
    this.evaluator = new AnimEvaluator(new DefaultAnimBinder(root));
    const phase = clampPhase(options.phase ?? 0);
    for (const track of tracks) {
      if (this.entries.has(track.name)) continue;
      const clip = new AnimClip(track, phase * track.duration, 1, true, true);
      clip.name = track.name;
      clip.blendWeight = 0;
      this.evaluator.addClip(clip);
      this.entries.set(track.name, { clip, held: false });
    }
    if (this.entries.has(IDLE_CLIP)) {
      this.playing = IDLE_CLIP;
      this.presences.set(IDLE_CLIP, 1);
    }
  }

  /** The names of the model's clips. */
  get names(): string[] {
    return [...this.entries.keys()];
  }

  /** True when the model has this clip. */
  has(name: string): boolean {
    return this.entries.has(name);
  }

  /** The clip shown now (or fading in), undefined for a model without clips or `idle`. */
  get current(): string | undefined {
    return this.playing;
  }

  /**
   * Fades from the clip shown now to `name`, which runs and repeats at its own pace. Asking for
   * the clip that shows already changes nothing. Returns false, and changes nothing, when the
   * model has no such clip.
   */
  play(name: string, fadeSeconds: number = CLIP_FADE_SECONDS): boolean {
    const entry = this.entries.get(name);
    if (entry === undefined) return false;
    if (entry.held || name !== this.playing) {
      entry.held = false;
      entry.clip.speed = 1;
    }
    this.show(name, fadeSeconds);
    return true;
  }

  /**
   * Shows `name` posed at `time` seconds into it, a time some other clock keeps (call it every
   * frame); it fades in from the clip shown before. Returns false when the model has no such
   * clip.
   */
  playAt(name: string, time: number, fadeSeconds: number = CLIP_FADE_SECONDS): boolean {
    const entry = this.entries.get(name);
    if (entry === undefined) return false;
    entry.held = true;
    entry.clip.speed = 0;
    const duration = entry.clip.track.duration;
    entry.clip.time = Math.min(Math.max(time, 0), duration);
    this.show(name, fadeSeconds);
    return true;
  }

  /** Where the clip `name` is in its loop now, 0 to 1 (0 for a clip the model lacks). */
  phaseOf(name: string): number {
    const entry = this.entries.get(name);
    if (entry === undefined) return 0;
    const duration = entry.clip.track.duration;
    if (!(duration > 0)) return 0;
    const time = entry.clip.time % duration;
    return (time < 0 ? time + duration : time) / duration;
  }

  /**
   * Runs the clip shown now at `rate` times its own pace (an animal's walk hurried into a
   * scurry). A clip posed by `playAt` is left alone; `play` starts a clip at its own pace.
   */
  setRate(rate: number): void {
    const entry = this.playing === undefined ? undefined : this.entries.get(this.playing);
    if (entry !== undefined && !entry.held) entry.clip.speed = rate;
  }

  /** Advances the clips and their fades by `delta` seconds and poses the skeleton. */
  update(delta: number): void {
    // Without a clip shown the skeleton is left as it is: the evaluator would pull it to rest.
    if (this.playing === undefined) return;
    const step = Math.max(0, delta);
    fadePresences(this.presences, this.playing, step, this.fadeSeconds);
    const names = [...this.entries.keys()];
    const weights = evaluatorWeights(names.map((name) => this.presences.get(name) ?? 0));
    for (const [index, name] of names.entries()) {
      const entry = this.entries.get(name);
      if (entry !== undefined) entry.clip.blendWeight = weights[index] ?? 0;
    }
    // Paused clips hold their pose; a fade still finishes, since the weights moved above.
    this.evaluator.update(this.paused ? 0 : step);
    this.afterPose?.(step);
  }

  /** Stops every clip. The skeleton keeps its last pose; it goes with the model's entities. */
  destroy(): void {
    this.afterPose = undefined;
    this.evaluator.removeClips();
    this.entries.clear();
    this.presences.clear();
    this.playing = undefined;
  }

  private show(name: string, fadeSeconds: number): void {
    if (name === this.playing) return;
    if (!this.presences.has(name)) {
      // A clip that was gone starts from its beginning: a gesture or a weigh opens as authored.
      const entry = this.entries.get(name);
      if (entry !== undefined && !entry.held) entry.clip.time = 0;
      this.presences.set(name, this.playing === undefined ? 1 : 0);
    }
    this.playing = name;
    this.fadeSeconds = Math.max(0, fadeSeconds);
  }
}

function clampPhase(phase: number): number {
  if (!Number.isFinite(phase)) return 0;
  return phase - Math.floor(phase);
}
