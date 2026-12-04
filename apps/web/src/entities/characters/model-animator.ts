import {
  AnimClip,
  AnimEvaluator,
  DefaultAnimBinder,
  type AnimTrack,
  type GraphNode,
} from 'playcanvas';

/**
 * The clips of a skinned model, played on one placement of it (ADR 0010): the replacement of
 * three's `AnimationMixer` and its actions for the scenes of this folder and of `scenes/town`
 * and `scenes/lake`. A clip's tracks find their nodes by the names in the file
 * (`mixamorig:Hips`, PORTING.md section 6), under the placement's root.
 *
 * three advanced every playing action, also at weight 0; PlayCanvas's evaluator skips clips of
 * weight 0. `update` advances those itself, so a clip faded out keeps its time as it did.
 */

export interface ClipOptions {
  /** Seconds into the clip to start at. */
  readonly time?: number;
  /** Playback speed (three's `timeScale`); 0 holds the clip where `time` puts it. */
  readonly speed?: number;
  /** True to repeat (three's `LoopRepeat`), false to stop at the end. */
  readonly loop?: boolean;
  /** Blend weight (three's effective weight). */
  readonly weight?: number;
}

/** Plays the named animation tracks of a model on one placement. */
export class ModelAnimator {
  private readonly evaluator: AnimEvaluator;
  private readonly tracks: ReadonlyMap<string, AnimTrack>;

  /**
   * @param root The placement's root, as `instantiateRenderEntity` made it.
   * @param tracks The animation tracks of the model (`model.animations[].resource`).
   */
  constructor(root: GraphNode, tracks: readonly AnimTrack[]) {
    this.evaluator = new AnimEvaluator(new DefaultAnimBinder(root));
    this.tracks = new Map(tracks.map((track) => [track.name, track]));
  }

  /** Starts the named clip, or returns undefined when the model has no such track. */
  play(name: string, options: ClipOptions = {}): AnimClip | undefined {
    const track = this.tracks.get(name);
    if (track === undefined) return undefined;
    const clip = new AnimClip(
      track,
      options.time ?? 0,
      options.speed ?? 1,
      true,
      options.loop ?? true,
    );
    clip.name = name;
    clip.blendWeight = options.weight ?? 1;
    this.evaluator.addClip(clip);
    return clip;
  }

  /** Advances every clip by `delta` seconds and poses the nodes. */
  update(delta: number): void {
    for (const clip of this.evaluator.clips) {
      // The evaluator only advances clips that show; three advanced the others too.
      if (clip.blendWeight <= 0) clip.time = advancedTime(clip, delta);
    }
    this.evaluator.update(delta);
  }

  /** Stops every clip (three's `stopAllAction`). */
  destroy(): void {
    this.evaluator.removeClips();
  }
}

/** Where a clip that is not shown stands after `delta` seconds, as three's action would. */
export function advancedTime(
  clip: Pick<AnimClip, 'time' | 'speed' | 'loop'> & { readonly track: { duration: number } },
  delta: number,
): number {
  const duration = clip.track.duration;
  const time = clip.time + clip.speed * delta;
  if (duration <= 0) return 0;
  if (clip.loop) return ((time % duration) + duration) % duration;
  return Math.min(Math.max(time, 0), duration);
}

/** The animation tracks of a loaded model (a container's `animations`). */
export function modelTracks(model: {
  readonly animations: readonly { readonly resource: AnimTrack | null | undefined }[];
}): AnimTrack[] {
  const tracks: AnimTrack[] = [];
  for (const asset of model.animations) {
    const resource = asset.resource;
    if (resource !== null && resource !== undefined) tracks.push(resource);
  }
  return tracks;
}
