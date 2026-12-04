/**
 * Counts the files a world asks for (models and location layouts), so the loading screen can
 * show real progress and wait until nothing is left in flight (`systems/world-readiness.ts`).
 * One tracker per engine application: a new world (a reload, a renewed session) starts at zero,
 * and a file another application loads never counts here. Failed files are kept by URL for the
 * stand-in check (`assets/fallback-report.ts`). Pure apart from the promises it watches.
 */

export interface LoadCounts {
  /** Files asked for since the tracker was made. */
  readonly started: number;
  /** Files that finished, loaded or failed. */
  readonly settled: number;
  /** URLs still in flight. */
  readonly pending: readonly string[];
  /** URLs that failed to load. */
  readonly failed: readonly string[];
}

export class LoadTracker {
  private startedCount = 0;
  private settledCount = 0;
  private readonly inFlight = new Map<string, number>();
  private readonly failedUrls = new Set<string>();

  /**
   * Counts `promise` as the load of `url` until it settles. A promise that resolves to a value
   * `failed` accepts, or rejects, counts as a failed load. The caller keeps handling the promise
   * itself; the tracker only watches it.
   */
  track<T>(url: string, promise: Promise<T>, failed: (value: T) => boolean = () => false): void {
    this.startedCount += 1;
    this.inFlight.set(url, (this.inFlight.get(url) ?? 0) + 1);
    const settle = (ok: boolean): void => {
      this.settledCount += 1;
      const left = (this.inFlight.get(url) ?? 1) - 1;
      if (left > 0) this.inFlight.set(url, left);
      else this.inFlight.delete(url);
      if (!ok) this.failedUrls.add(url);
    };
    promise.then(
      (value) => {
        settle(!failed(value));
      },
      () => {
        settle(false);
      },
    );
  }

  get started(): number {
    return this.startedCount;
  }

  get settled(): number {
    return this.settledCount;
  }

  counts(): LoadCounts {
    return {
      started: this.startedCount,
      settled: this.settledCount,
      pending: [...this.inFlight.keys()],
      failed: [...this.failedUrls],
    };
  }
}

/** One tracker per application, made on first use. */
const trackers = new WeakMap<object, LoadTracker>();

/** The tracker of an engine application (any object that stands for one). */
export function loadTrackerOf(app: object): LoadTracker {
  let tracker = trackers.get(app);
  if (tracker === undefined) {
    tracker = new LoadTracker();
    trackers.set(app, tracker);
  }
  return tracker;
}
