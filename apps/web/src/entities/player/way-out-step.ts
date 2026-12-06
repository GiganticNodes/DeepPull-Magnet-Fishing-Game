import type { RapierCollider, RapierRigidBody } from '../../engine/physics/rapier.ts';
import type { MountedLocation } from '../../state/location-store.ts';
import { noteSwimHint } from '../../state/swim-hint-store.ts';
import { frameToWorld, locationDisc } from '../../systems/locations/location-data.ts';
import type { WaterSurface } from '../../systems/locations/water-surface.ts';
import { WALK_MAX_SLOPE, canClimb } from '../../systems/player/swim.ts';
import { SWIM_WATERLINE_METERS } from '../../systems/player/water-state.ts';
import {
  EXIT_SPACING_METERS,
  StuckWatch,
  nearestExit,
  shoreSamples,
  sideOf,
  wayOutText,
} from '../../systems/player/way-out.ts';
import { headingOf, type Place } from '../../systems/world-layout.ts';
import type { WaterProbe } from './water-probe.ts';

/**
 * The last resort out of the water for the swim (`swim-step.ts`, bug 58): when the player keeps
 * pushing against a shore it can neither walk up nor climb, a hint names the nearest way out
 * (`systems/player/way-out.ts`). The ways out of a location are found once, the first time they
 * are needed, with the swim's own water probe: from a meter out in the water facing the land,
 * a ledge the swimmer can climb, or a bank no steeper than the walk goes up. Presentation only.
 */

/** A way out is looked for from this far out in the water, facing the land, in meters. */
const LOOK_FROM_METERS = 1;
/** Shore this close to the rim of a location's disc is where a river runs out of it, in meters. */
const RIM_MARGIN_METERS = 4;

export class WayOutStep {
  private readonly watch = new StuckWatch();
  private readonly exits = new WeakMap<MountedLocation, readonly Place[]>();
  private readonly probe: WaterProbe;

  constructor(probe: WaterProbe) {
    this.probe = probe;
  }

  /** Forgets the push: the player climbs out, stood up somewhere, or left the water. */
  reset(): void {
    this.watch.reset();
  }

  /**
   * One step of a player in `water` at `at` (its feet), pushing or not, facing the view `yaw`.
   * Shows the hint toward the nearest way out once the player has been stuck long enough.
   */
  step(
    water: WaterSurface,
    at: { readonly x: number; readonly y: number; readonly z: number },
    pushing: boolean,
    inWater: boolean,
    climbable: boolean,
    yaw: number,
    keep: (collider: RapierCollider) => boolean,
    own: RapierRigidBody,
    dt: number,
  ): void {
    const location = water.location;
    if (location === undefined) {
      // A channel or the placeholder lake: banks the walk climbs everywhere, no hint needed.
      this.watch.reset();
      return;
    }
    if (!this.watch.note(at.x, at.z, pushing, inWater, climbable, dt)) return;
    const exit = nearestExit(this.exitsOf(location, water, keep, own), at.x, at.z);
    if (exit === undefined) return;
    const side = sideOf(exit.at.x - at.x, exit.at.z - at.z, yaw);
    noteSwimHint(wayOutText(side, exit.distance));
  }

  /** The ways out of a location's water, in the world, found once. */
  private exitsOf(
    location: MountedLocation,
    water: WaterSurface,
    keep: (collider: RapierCollider) => boolean,
    own: RapierRigidBody,
  ): readonly Place[] {
    const known = this.exits.get(location);
    if (known !== undefined) return known;
    const { frame } = location;
    const level = water.level;
    const rim = locationDisc(frame).radius - RIM_MARGIN_METERS;
    const found: Place[] = [];
    for (const shore of shoreSamples(location.data.water.outline, EXIT_SPACING_METERS, rim)) {
      const edge = frameToWorld(frame, shore.across, shore.toward);
      const from = frameToWorld(
        frame,
        shore.across - shore.outAcross * LOOK_FROM_METERS,
        shore.toward - shore.outToward * LOOK_FROM_METERS,
      );
      const bed = this.probe.bed(water, from.x, from.z);
      const feet = Math.max(bed ?? -Infinity, level - SWIM_WATERLINE_METERS);
      const heading = headingOf(edge.x - from.x, edge.z - from.z);
      const { facts } = this.probe.edge(from.x, from.z, heading, level, feet, keep, own);
      const walkable =
        facts.top !== undefined &&
        facts.headroom &&
        facts.steepest !== undefined &&
        facts.steepest <= WALK_MAX_SLOPE;
      if (walkable || canClimb(facts)) found.push(edge);
    }
    this.exits.set(location, found);
    return found;
  }
}
