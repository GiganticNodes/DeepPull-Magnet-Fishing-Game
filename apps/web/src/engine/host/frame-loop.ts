/**
 * The frame callbacks of one engine host, in the order they run (ADR 0010). It replaces the
 * subscriber list of React Three Fiber's `useFrame`: callbacks run once per frame from the lowest
 * priority to the highest, callbacks of one priority in the order they subscribed. Pure: the
 * host calls `run` from the application's `update` event, and tests call it directly.
 */

/** A frame callback: the shared frame state and the seconds since the last frame. */
export type FrameCallback<State> = (state: State, delta: number) => void;

interface Subscriber<State> {
  readonly callback: FrameCallback<State>;
  readonly priority: number;
  readonly order: number;
}

export class FrameLoop<State> {
  private subscribers: Subscriber<State>[] = [];
  private nextOrder = 0;

  /** How many callbacks are subscribed. */
  get size(): number {
    return this.subscribers.length;
  }

  /**
   * Adds a callback. Returns the function that removes it; calling that twice does nothing.
   * A callback added while the loop runs is first called in the next frame.
   */
  subscribe(callback: FrameCallback<State>, priority = 0): () => void {
    const subscriber: Subscriber<State> = { callback, priority, order: this.nextOrder };
    this.nextOrder += 1;
    // A new array, so a run in progress keeps iterating the list it started with.
    const next = [...this.subscribers, subscriber];
    next.sort((a, b) => a.priority - b.priority || a.order - b.order);
    this.subscribers = next;
    return () => {
      this.subscribers = this.subscribers.filter((entry) => entry !== subscriber);
    };
  }

  /** Calls every callback once, lowest priority first. */
  run(state: State, delta: number): void {
    for (const subscriber of this.subscribers) subscriber.callback(state, delta);
  }
}
