import type { CarState } from './car-brain.ts';
import { TRAFFIC_MODELS, type TrafficModelId } from './car-models.ts';

/**
 * Which ambient model a new car is (presentation only): a weighted pick, with sedans the most
 * common, then the small city cars, then the delivery vans, and never the model of the car just
 * ahead of it or just behind it in its lane, so a road never shows a row of identical cars. Only
 * the ambient models drive as traffic (`car-models.ts`); the player's vehicles and upgrades never
 * do. Pure: the scene hands in the cars and a random source.
 */

/** How often each model is picked, relative to the others. */
export const MODEL_WEIGHTS: Readonly<Record<TrafficModelId, number>> = {
  'ambient-car-1': 0.4,
  'ambient-car-3': 0.35,
  'ambient-car-2': 0.25,
};

/** The pool holds this many cars of each model past the model's share of the cap. */
const POOL_MARGIN = 2;

/**
 * The model of every car of the pool, by its index: each model's share of `cap` plus a margin,
 * so a model is free whenever the mix asks for it, interleaved so the pool reads mixed too.
 */
export function poolModels(cap: number): TrafficModelId[] {
  const counts = TRAFFIC_MODELS.map((model) => Math.ceil(cap * MODEL_WEIGHTS[model]) + POOL_MARGIN);
  const pool: TrafficModelId[] = [];
  for (let round = 0; pool.length < counts.reduce((sum, count) => sum + count, 0); round += 1) {
    for (const [index, model] of TRAFFIC_MODELS.entries()) {
      if (round < (counts[index] ?? 0)) pool.push(model);
    }
  }
  return pool;
}

/** The models of the nearest cars ahead and behind a point of a lane. */
export interface LaneNeighbors {
  ahead: TrafficModelId | undefined;
  behind: TrafficModelId | undefined;
}

/**
 * The models of the cars nearest ahead of and behind `s` meters along `edge` (driving on it, not
 * a wreck), written into `out`.
 */
export function laneNeighbors(
  cars: readonly CarState[],
  edge: number,
  s: number,
  out: LaneNeighbors = { ahead: undefined, behind: undefined },
): LaneNeighbors {
  let ahead = Infinity;
  let behind = Infinity;
  out.ahead = undefined;
  out.behind = undefined;
  for (const car of cars) {
    if (!car.active || car.mode === 'crash' || car.edge !== edge) continue;
    const gap = car.s - s;
    if (gap >= 0 && gap < ahead) {
      ahead = gap;
      out.ahead = car.spec.slot;
    } else if (gap < 0 && -gap < behind) {
      behind = -gap;
      out.behind = car.spec.slot;
    }
  }
  return out;
}

/**
 * The model of a new car between `neighbors`: a weighted pick among the models that differ from
 * both and that `free` says the pool can still put out; undefined when none can.
 */
export function pickModel(
  random: () => number,
  neighbors: LaneNeighbors,
  free: (model: TrafficModelId) => boolean = () => true,
): TrafficModelId | undefined {
  let total = 0;
  for (const model of TRAFFIC_MODELS) {
    if (model === neighbors.ahead || model === neighbors.behind || !free(model)) continue;
    total += MODEL_WEIGHTS[model];
  }
  if (total <= 0) return undefined;
  let roll = random() * total;
  let last: TrafficModelId | undefined;
  for (const model of TRAFFIC_MODELS) {
    if (model === neighbors.ahead || model === neighbors.behind || !free(model)) continue;
    last = model;
    roll -= MODEL_WEIGHTS[model];
    if (roll < 0) return model;
  }
  return last;
}
