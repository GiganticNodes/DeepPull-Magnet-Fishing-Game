/**
 * The player's walk as the animation plays it, for the footsteps (audio v2, section A 10): the
 * shared gait phase of the walk and the jog clips (one cycle is two steps, the left foot lands
 * at 0 and the right at 0.5), how present the walk is in the pose, and the jog's share. The
 * animator writes it every frame it poses the gait; `ticks` grows with each write, so a reader
 * can tell a walk that runs from one that stopped. Public, purely visual state.
 */
export interface PlayerGait {
  /** The gait phase, 0 to 1. */
  phase: number;
  /** How present the walk group is in the pose, 0 to 1. */
  presence: number;
  /** The jog's share of the gait, 0 (walk) to 1 (jog). */
  jog: number;
  /** Grows by one with every frame the gait is posed. */
  ticks: number;
}

export const playerGait: PlayerGait = { phase: 0, presence: 0, jog: 0, ticks: 0 };

/** The animator poses the gait at `phase`. */
export function publishGait(phase: number, presence: number, jog: number): void {
  playerGait.phase = phase;
  playerGait.presence = presence;
  playerGait.jog = jog;
  playerGait.ticks += 1;
}
