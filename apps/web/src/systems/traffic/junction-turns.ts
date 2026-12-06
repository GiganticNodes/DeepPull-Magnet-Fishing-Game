import { carWheelbase, rearAxle, type TrafficCarSpec } from './car-models.ts';
import { MAX_STEER, wrapAngle } from './car-motion.ts';
import {
  createEdgePoint,
  createProjection,
  pointOnEdge,
  projectOnEdge,
  type TrafficEdge,
} from './traffic-network.ts';

/**
 * How ambient cars take the town junction's turns without touching the cars waiting at its stop
 * lines (presentation only, off chain; bug 88).
 *
 * Before, a car steered by pure pursuit everywhere: it aimed its rear axle at a point 4.5 m or
 * more ahead of its middle. On the right turns (13 m of curve tightening to a radius of about
 * 6 m) that cut in at the start and came out wide, so a van left the turn 0.9 m over the left of
 * its exit lane while still turned 15 to 20 degrees, and its front corner swept into a car
 * waiting at the stop line of the road it turned into. Three things now keep the swept path clear:
 *
 * - **Steering through the turn.** On a junction link, and a few meters either side of one, a
 *   point `TRACK_SHARE` of the wheelbase ahead of the rear axle follows the link's own curve: the
 *   wheels take the angle the curve's bend needs there, plus a correction for the heading and the
 *   offset of that point, which settles within about `FOLLOW_METERS`. The body then sweeps evenly
 *   about the curve: the front barely swings out and the rear cuts in a little, inside the
 *   junction's mouth. Elsewhere pure pursuit stays, which rides out larger errors (a pass, a
 *   rejoin) more gently.
 * - **Waiting set back.** A car waits with its front `WAIT_SETBACK_METERS` short of the end of its
 *   lane, where the links begin, so the body of the longest car coming out of a turn into that
 *   road passes in front of it with room to spare.
 * - **Swept conflicts.** Two links conflict when the bodies of the largest car on them would come
 *   close, not only their center lines (`traffic-network.ts`).
 *
 * `junction-sweep.test.ts` drives every link with every traffic model through the real brains and
 * checks the swept body against the waiting box of every other approach and against every link
 * that may be driven at the same time. Pure; no physics queries.
 */

/** A car at the junction waits with its front this far short of its lane's end, in meters. */
export const WAIT_SETBACK_METERS = 1.5;
/** The point that follows the curve, as a share of the wheelbase ahead of the rear axle. */
export const TRACK_SHARE = 0.75;
/** The turn steering settles a heading or offset error over about this many meters. */
export const FOLLOW_METERS = 2.5;
/** It steers on a lane this close to the junction end, or to the start after a link, in meters. */
export const APPROACH_FOLLOW_METERS = 8;
export const EXIT_FOLLOW_METERS = 8;
/**
 * Beyond these errors pure pursuit steers instead (radians, meters): a car well off its curve (just
 * back from a knock) eases back on rather than snapping at speed.
 */
const FOLLOW_MAX_HEADING = 0.3;
const FOLLOW_MAX_OFFSET = 0.75;

/** What the turn steering reads of a car. */
export interface TurnCar {
  readonly spec: TrafficCarSpec;
  readonly x: number;
  readonly z: number;
  readonly heading: number;
  /** The segment of its edge the car's middle lies on (a search hint). */
  readonly segment: number;
  /** Meters along its edge, of its middle. */
  readonly s: number;
  /** The edge it drives after this one, -1 until picked. */
  readonly next: number;
}

const POINT = createEdgePoint();
const PROJECTION = createProjection();

/** True when the car on `edge` is in the stretch the turn steering takes. */
export function inTurnStretch(car: TurnCar, edge: TrafficEdge): boolean {
  if (edge.kind === 'link') return true;
  if (edge.end === 'junction') return car.next >= 0 && edge.length - car.s < APPROACH_FOLLOW_METERS;
  // A lane out of the junction starts at the link's end.
  return edge.outbound && car.s < EXIT_FOLLOW_METERS;
}

/**
 * The wheel angle that keeps the car's tracked point on `edge` through a junction turn, radians,
 * positive to the left; NaN when the car is outside the turn's stretch or too far off the path
 * (then pure pursuit steers).
 */
export function turnSteer(car: TurnCar, edge: TrafficEdge): number {
  if (!inTurnStretch(car, edge)) return Number.NaN;
  const wheelbase = carWheelbase(car.spec);
  // The tracked point, `ahead` meters in front of the rear axle.
  const ahead = wheelbase * TRACK_SHARE;
  const reach = rearAxle(car.spec) + ahead;
  const px = car.x + Math.sin(car.heading) * reach;
  const pz = car.z + Math.cos(car.heading) * reach;
  projectOnEdge(edge, px, pz, PROJECTION, car.segment);
  const s = Math.min(edge.length, Math.max(0, PROJECTION.s));
  pointOnEdge(edge, s, POINT, PROJECTION.segment);
  const pathHeading = POINT.heading;
  // The bend of the path there, from the headings a meter either side.
  pointOnEdge(edge, Math.min(edge.length, s + 1), POINT, PROJECTION.segment);
  const headingAhead = POINT.heading;
  pointOnEdge(edge, Math.max(0, s - 1), POINT, PROJECTION.segment);
  const curvature = wrapAngle(headingAhead - POINT.heading) / 2;
  // A point ahead of the rear axle runs a wider circle than the axle: the car turns a little
  // tighter than the path, and faces a little inside its tangent there.
  const share = Math.min(0.95, Math.abs(ahead * curvature));
  const carCurvature = curvature / Math.sqrt(1 - share * share);
  const headingError = wrapAngle(car.heading - pathHeading + Math.atan(ahead * carCurvature));
  const offset = PROJECTION.lateral;
  if (Math.abs(headingError) > FOLLOW_MAX_HEADING || Math.abs(offset) > FOLLOW_MAX_OFFSET) {
    return Number.NaN;
  }
  // Critically damped back onto the path: heading error first, offset second.
  const wanted =
    carCurvature - (2 / FOLLOW_METERS) * headingError - offset / (FOLLOW_METERS * FOLLOW_METERS);
  return Math.max(-MAX_STEER, Math.min(MAX_STEER, Math.atan(wheelbase * wanted)));
}
