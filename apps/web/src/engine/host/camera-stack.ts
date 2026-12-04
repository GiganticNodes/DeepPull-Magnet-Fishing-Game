/**
 * Which camera renders (ADR 0010). It replaces drei's `PerspectiveCamera makeDefault`: the camera
 * that claimed the view last renders, and when it lets go, the one before it takes over again.
 * PlayCanvas renders every enabled camera, so the host enables the active one only. Pure and
 * generic over the camera type, so tests use plain objects.
 */
export class CameraStack<Camera> {
  private readonly claims: Camera[] = [];
  private readonly listeners = new Set<() => void>();
  private readonly fallback: Camera;

  constructor(fallback: Camera) {
    this.fallback = fallback;
  }

  /** The camera that renders now: the latest claim, or the host's own camera without one. */
  get active(): Camera {
    return this.claims.at(-1) ?? this.fallback;
  }

  /** Makes a camera the one that renders. Returns the function that gives the view back. */
  claim(camera: Camera): () => void {
    const before = this.active;
    this.claims.push(camera);
    if (before !== this.active) this.notify();
    return () => {
      const index = this.claims.lastIndexOf(camera);
      if (index < 0) return;
      const previous = this.active;
      this.claims.splice(index, 1);
      if (previous !== this.active) this.notify();
    };
  }

  /** Calls `listener` whenever the active camera changes. Returns the unsubscribe function. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }
}
