import { Mat4, Quat, Vec3, type AppBase, type GraphNode } from 'playcanvas';
import { useLayoutEffect, useRef, type RefObject } from 'react';

import { loadModel, type LoadedModel } from '../../assets/loaders.ts';
import { assetUrl, modelSlotOf } from '../../assets/manifest.ts';
import { InstanceBatch } from '../../engine/scene/instance-batch.ts';
import type { Quality } from '../../systems/quality.ts';
import type { TrafficModelId } from '../../systems/traffic/car-models.ts';
import { CAR_SEATS, seatOf, type SeatRole } from '../../systems/traffic/car-seats.ts';
import {
  OCCUPANT_MODELS,
  occupantLevel,
  pickOccupants,
  seatFit,
  seatReach,
  type OccupantModel,
  type Occupants,
} from '../../systems/traffic/occupants.ts';
import { seededRandom } from '../animals/habitats.ts';
import { bakeSeated, drivePose, releaseSeated, type SeatedFigure } from './occupant-bake.ts';

/**
 * The people in the ambient cars (presentation only): a driver at the wheel of every car and
 * now and then a front passenger (`systems/traffic/occupants.ts`), the character models seated
 * in the player's `drive` pose with their hands on each model's wheel (`occupant-bake.ts`). They
 * are drawn instanced, one call per seated character and level in view, only within a short
 * radius of the camera (`OCCUPANT_RADIUS`), the coarser level past `OCCUPANT_NEAR_METERS`, and
 * cast no shadows. A seated pose is baked the first time a car needs it.
 *
 * The traffic hands in each car as it goes out (`seat`) and each car's drawn root every frame
 * between `begin` and `end` (`place`).
 */

/** The pose of a figure: the driver's of one car model (its wheel), or any passenger's. */
type Variant = TrafficModelId | 'passenger';

/** A point or a direction, as the traffic reads the camera each frame. */
interface Triple {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

// Scratch of the frame loop: one traffic system exists.
const SEAT_MATRIX = new Mat4();
const PLACED = new Mat4();
const SEAT_AT = new Vec3();
const SEAT_SCALE = new Vec3();

export class CarOccupants {
  private readonly app: AppBase;
  private readonly parent: GraphNode;
  private readonly random = seededRandom(0x5ea7ed);
  /** The people of every car of the pool, by its index. */
  private readonly people = new Map<number, Occupants>();
  /** The drawn root of every car placed so far, by its index. */
  private readonly roots = new Map<number, GraphNode>();
  private readonly models = new Map<OccupantModel, LoadedModel>();
  private pose: ReadonlyMap<string, Quat> | undefined;
  /** Baked figures by model and variant; null for one that could not be baked. */
  private readonly figures = new Map<string, SeatedFigure | null>();
  private readonly batches = new Map<string, InstanceBatch>();
  /** Triangles of one copy of each batch. */
  private readonly triangles = new Map<string, number>();
  private quality: Quality = 'medium';
  private disposed = false;
  /** False hides every occupant (development before and after checks). */
  shown = true;

  constructor(app: AppBase, parent: GraphNode) {
    this.app = app;
    this.parent = parent;
    void this.load();
  }

  /** Loads the player's model for the `drive` pose and every occupant model. */
  private async load(): Promise<void> {
    const player = modelSlotOf('player');
    if (!player.available) return;
    const playerModel = await loadModel(this.app, assetUrl(player.path));
    if (this.disposed || playerModel === undefined) return;
    this.pose = drivePose(playerModel);
    await Promise.all(
      OCCUPANT_MODELS.map(async (id) => {
        const slot = modelSlotOf(id);
        if (!slot.available) return;
        const model = await loadModel(this.app, assetUrl(slot.path));
        if (!this.disposed && model !== undefined) this.models.set(id, model);
      }),
    );
  }

  /** Picks the people of a car going out on the road. */
  seat(index: number, car: TrafficModelId): void {
    this.people.set(index, pickOccupants(this.random, car));
  }

  /** The people of a car: picked now if the car went out before the occupants existed. */
  occupantsOf(index: number, car: TrafficModelId): Occupants {
    let people = this.people.get(index);
    if (people === undefined) {
      people = pickOccupants(this.random, car);
      this.people.set(index, people);
    }
    return people;
  }

  /** The drawn root of car `index` at the last frame it was placed (development checks). */
  rootOf(index: number): GraphNode | undefined {
    return this.roots.get(index);
  }

  /** The people picked for car `index`, if it went out (development checks). */
  peopleOf(index: number): Occupants | undefined {
    return this.people.get(index);
  }

  begin(quality: Quality): void {
    this.quality = quality;
    for (const batch of this.batches.values()) batch.begin();
  }

  /**
   * Draws the people of car `index` (of model `car`) at its drawn root, if near the camera at
   * `camera` looking along `forward`.
   */
  place(
    index: number,
    car: TrafficModelId,
    root: GraphNode,
    camera: Triple,
    forward: Triple,
  ): void {
    this.roots.set(index, root);
    if (this.pose === undefined || !this.shown) return;
    const at = root.getPosition();
    const dx = at.x - camera.x;
    const dy = at.y - camera.y;
    const dz = at.z - camera.z;
    const ahead = dx * forward.x + dy * forward.y + dz * forward.z;
    const level = occupantLevel(Math.hypot(dx, dy, dz), ahead, this.quality);
    if (level === undefined) return;
    const people = this.occupantsOf(index, car);
    this.placeOne(people.driver, 'driver', car, level, root);
    if (people.passenger !== undefined)
      this.placeOne(people.passenger, 'passenger', car, level, root);
  }

  end(): void {
    for (const batch of this.batches.values()) batch.end();
  }

  /** What was drawn at the last frame: people, draw calls, triangles (development checks). */
  stats(): {
    readonly people: number;
    readonly calls: number;
    readonly triangles: number;
    readonly batches: Record<string, number>;
  } {
    const batches: Record<string, number> = {};
    let people = 0;
    let calls = 0;
    let triangles = 0;
    for (const [key, batch] of this.batches) {
      if (batch.size === 0) continue;
      batches[key] = batch.size;
      people += batch.size;
      calls += 1;
      triangles += batch.size * (this.triangles.get(key) ?? 0);
    }
    return { people, calls, triangles, batches };
  }

  dispose(): void {
    this.disposed = true;
    for (const batch of this.batches.values()) batch.dispose();
    this.batches.clear();
    for (const figure of this.figures.values()) if (figure !== null) releaseSeated(figure);
    this.figures.clear();
  }

  private placeOne(
    model: OccupantModel,
    role: SeatRole,
    car: TrafficModelId,
    level: 0 | 1,
    root: GraphNode,
  ): void {
    const variant: Variant = role === 'driver' ? car : 'passenger';
    const figure = this.figure(model, variant);
    if (figure === undefined) return;
    // The nearer level, or the other one when a model lacks it.
    const chosen = (figure.levels[level]?.length ?? 0) > 0 ? level : 1 - level;
    const batch = this.batch(model, variant, chosen, figure);
    if (batch === undefined) return;
    const seats = CAR_SEATS[car];
    const seat = seatOf(seats, role);
    const { lift, scale } = seatFit(seats, figure);
    SEAT_MATRIX.setTRS(
      SEAT_AT.set(seat.x, seat.y + lift, seat.z + figure.slide * scale),
      Quat.IDENTITY,
      SEAT_SCALE.set(scale, scale, scale),
    );
    batch.pushMatrix(PLACED.mul2(root.getWorldTransform(), SEAT_MATRIX));
  }

  /** The figure of a model in a variant, baked on first use; undefined while it cannot be. */
  private figure(model: OccupantModel, variant: Variant): SeatedFigure | undefined {
    const key = `${model}|${variant}`;
    const known = this.figures.get(key);
    if (known !== undefined) return known ?? undefined;
    const loaded = this.models.get(model);
    const pose = this.pose;
    if (loaded === undefined || pose === undefined) return undefined;
    const role: SeatRole = variant === 'passenger' ? 'passenger' : 'driver';
    const car: TrafficModelId = variant === 'passenger' ? 'ambient-car-1' : variant;
    const baked = bakeSeated(this.app.graphicsDevice, loaded, pose, (body) =>
      seatReach(car, role, body),
    );
    this.figures.set(key, baked ?? null);
    return baked;
  }

  private batch(
    model: OccupantModel,
    variant: Variant,
    level: number,
    figure: SeatedFigure,
  ): InstanceBatch | undefined {
    const key = `${model}|${variant}|${level}`;
    let batch = this.batches.get(key);
    if (batch === undefined) {
      const parts = figure.levels[level] ?? [];
      if (parts.length === 0) return undefined;
      batch = new InstanceBatch(this.app, parts, {
        cast: false,
        receive: true,
        cull: true,
        name: `traffic-occupant-${key}`,
        capacity: 8,
      });
      this.parent.addChild(batch.entity);
      this.triangles.set(
        key,
        parts.reduce((sum, { mesh }) => sum + (mesh.primitive[0]?.count ?? 0) / 3, 0),
      );
      // Begun at once: this frame's `begin` has passed, and its `end` shows the copy.
      batch.begin();
      this.batches.set(key, batch);
    }
    return batch;
  }
}

/** The occupants of the traffic under `parent`, made and disposed with the traffic. */
export function useCarOccupants(app: AppBase, parent: GraphNode): RefObject<CarOccupants | null> {
  const occupants = useRef<CarOccupants | null>(null);
  useLayoutEffect(() => {
    const made = new CarOccupants(app, parent);
    occupants.current = made;
    // Development builds only: `window.deepPullOccupants` hides them for before and after checks
    // and tells what was drawn.
    const holder = window as Window & { deepPullOccupants?: unknown };
    const hook = {
      show: (on = true) => {
        made.shown = on;
        return on;
      },
      stats: () => made.stats(),
      people: (index: number) => made.peopleOf(index),
      // Where car `index` was drawn at the last frame and the way it faces (+Z of its model).
      where: (index: number) => {
        const root = made.rootOf(index);
        if (root === undefined) return null;
        const { x, y, z } = root.getPosition();
        const forward = root.forward;
        return { x, y, z, heading: Math.atan2(-forward.x, -forward.z) };
      },
    };
    if (import.meta.env.DEV) holder.deepPullOccupants = hook;
    return () => {
      if (holder.deepPullOccupants === hook) delete holder.deepPullOccupants;
      if (occupants.current === made) occupants.current = null;
      made.dispose();
    };
  }, [app, parent]);
  return occupants;
}
