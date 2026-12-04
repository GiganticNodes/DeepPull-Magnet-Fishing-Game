/**
 * The frame rate watch behind the runtime quality adaptation of ADR 0003, ported from drei's
 * `PerformanceMonitor` (10 windows of 250 ms; a decline when more than 75 % of the windows fall
 * below the lower bound, an incline when more than 75 % reach the upper bound; bounds of 40 and 60
 * fps on a 60 Hz screen, 60 and 100 above 100 Hz; a fallback after too many flips). Pure: it
 * takes timestamps and returns what happened, so the engine hook and the tests drive it alike.
 */

export interface PerformanceSamplerOptions {
  /** Windows per verdict. */
  readonly iterations?: number;
  /** Length of one window in milliseconds. */
  readonly ms?: number;
  /** Share of the windows that must agree, 0 to 1. */
  readonly threshold?: number;
  /** After more flips than this the sampler stops and reports the fallback once. */
  readonly flipflops?: number;
  /** The lower and upper frame rate bounds for the highest rate measured so far. */
  readonly bounds?: (refreshRate: number) => readonly [number, number];
}

/** What a run of windows decided. */
export type PerformanceEvent = 'incline' | 'decline' | 'fallback';

/** The answer of a sample in which nothing was decided; shared, so a frame allocates nothing. */
const NOTHING: readonly PerformanceEvent[] = [];

const DEFAULT_BOUNDS = (refreshRate: number): readonly [number, number] =>
  refreshRate > 100 ? [60, 100] : [40, 60];

export class PerformanceSampler {
  private readonly iterations: number;
  private readonly ms: number;
  private readonly threshold: number;
  private readonly flipflops: number;
  private readonly bounds: (refreshRate: number) => readonly [number, number];

  private frames: number[] = [];
  private averages: number[] = [];
  private flipped = 0;
  private refreshRate = 0;
  private lastFps = 0;
  private stopped = false;

  constructor(options: PerformanceSamplerOptions = {}) {
    this.iterations = options.iterations ?? 10;
    this.ms = options.ms ?? 250;
    this.threshold = options.threshold ?? 0.75;
    this.flipflops = options.flipflops ?? Infinity;
    this.bounds = options.bounds ?? DEFAULT_BOUNDS;
  }

  /** True once the sampler gave up after too many flips. */
  get fallback(): boolean {
    return this.stopped;
  }

  /** The frame rate of the last finished window, 0 before the first one. */
  get fps(): number {
    return this.lastFps;
  }

  /**
   * Records one frame at `now` (milliseconds, `performance.now()`). Returns what a completed run
   * of windows decided, in drei's order: `incline`, then `decline`, then `fallback` once when the
   * flips ran out. Most samples decide nothing and return an empty list.
   */
  sample(now: number): readonly PerformanceEvent[] {
    if (this.stopped) return NOTHING;
    this.frames.push(now);
    const first = this.frames[0] ?? now;
    const passed = now - first;
    if (passed < this.ms) return NOTHING;
    const fps = Math.round((this.frames.length / passed) * 1_000);
    this.frames = [];
    this.lastFps = fps;
    this.refreshRate = Math.max(this.refreshRate, fps);
    this.averages.push(fps);
    if (this.averages.length < this.iterations) return NOTHING;

    const [lower, upper] = this.bounds(this.refreshRate);
    const needed = this.iterations * this.threshold;
    const events: PerformanceEvent[] = [];
    if (this.averages.filter((value) => value >= upper).length > needed) {
      this.flipped += 1;
      events.push('incline');
    }
    if (this.averages.filter((value) => value < lower).length > needed) {
      this.flipped += 1;
      events.push('decline');
    }
    this.averages = [];
    if (this.flipped > this.flipflops) {
      this.stopped = true;
      events.push('fallback');
    }
    return events.length === 0 ? NOTHING : events;
  }
}
