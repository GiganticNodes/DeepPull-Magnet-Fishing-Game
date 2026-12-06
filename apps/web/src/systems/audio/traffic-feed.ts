/**
 * The ambient cars as the audio reads them (audio v2): the traffic publishes its pool of car
 * brains once, and the audio's frame loop reads their public state (place, heading, speed,
 * braking, honks) without copying. Ambient traffic is public, purely visual state.
 */

/** What the audio reads of one ambient car (`CarState` of `systems/traffic/car-brain.ts`). */
export interface HeardCar {
  readonly index: number;
  readonly active: boolean;
  readonly mode: string;
  readonly x: number;
  readonly z: number;
  readonly heading: number;
  readonly speed: number;
  readonly braking: boolean;
  /** When the car honked last (seconds of the traffic's clock). */
  readonly honkAt: number;
  readonly blockedFor: number;
  readonly spec: { readonly slot: string };
}

let cars: readonly HeardCar[] = [];

/** The traffic hands over its pool of cars (and an empty list when it unmounts). */
export function publishTrafficCars(pool: readonly HeardCar[]): void {
  cars = pool;
}

/** The pool of ambient cars, active or not. */
export function heardCars(): readonly HeardCar[] {
  return cars;
}
