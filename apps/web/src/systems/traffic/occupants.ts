import type { ModelSlotId } from '../../assets/manifest.ts';
import type { Quality } from '../quality.ts';
import type { TrafficModelId } from './car-models.ts';
import {
  CAR_SEATS,
  wheelGrips,
  type CarSeats,
  type SeatPoint as Point,
  type SeatRole,
} from './car-seats.ts';

/**
 * Who sits in each ambient car (presentation only, never game state): a driver at the wheel and
 * sometimes a front passenger, drawn from the character models (no generic resident model exists
 * yet; `systems/pedestrians/residents.ts`). The kid rides along but never drives, and the
 * player's own model never appears in traffic. Pure: the scene hands in a random source.
 */

/** The character models people the traffic. The first ones may drive; the kid only rides. */
export const OCCUPANT_MODELS = [
  'merchant',
  'mechanic',
  'fuel-attendant',
  'curator',
  'street-vendor',
  'angler',
  'kid',
] as const satisfies readonly ModelSlotId[];

export type OccupantModel = (typeof OCCUPANT_MODELS)[number];

/** The models that may drive: every adult. */
export const DRIVER_MODELS: readonly OccupantModel[] = OCCUPANT_MODELS.filter(
  (model) => model !== 'kid',
);

/** How often a car carries a front passenger, by model: the van is mostly a working driver. */
export const PASSENGER_CHANCE: Readonly<Record<TrafficModelId, number>> = {
  'ambient-car-1': 0.35,
  'ambient-car-2': 0.2,
  'ambient-car-3': 0.3,
};

export interface Occupants {
  readonly driver: OccupantModel;
  readonly passenger: OccupantModel | undefined;
}

/** The people of a car put out on the road: any adult drives, another person may ride along. */
export function pickOccupants(random: () => number, car: TrafficModelId): Occupants {
  const driver = DRIVER_MODELS[Math.floor(random() * DRIVER_MODELS.length)] ?? 'merchant';
  if (random() >= PASSENGER_CHANCE[car]) return { driver, passenger: undefined };
  const others = OCCUPANT_MODELS.filter((model) => model !== driver);
  const passenger = others[Math.floor(random() * others.length)];
  return { driver, passenger };
}

/**
 * People are drawn only this close to the camera, in meters, by quality: past it the tinted
 * glass and the distance hide them anyway, and every person drawn costs triangles.
 */
export const OCCUPANT_RADIUS: Readonly<Record<Quality, number>> = {
  low: 30,
  medium: 45,
  high: 60,
};

/** Closer than this the finer of the two levels is drawn, in meters (at 1x scale). */
export const OCCUPANT_NEAR_METERS = 10;

/** A car this far behind the camera's plane is out of view, in meters (its half length). */
export const BEHIND_CAMERA_METERS = 3;

/** Which level of the person to draw: 0 the finer, 1 the coarser, undefined none. */
export type OccupantLevel = 0 | 1 | undefined;

/**
 * The level of the people of a car at `distance` from the camera, or undefined past the radius
 * of the quality or behind the camera (`ahead` is the distance along the camera's forward).
 */
export function occupantLevel(distance: number, ahead: number, quality: Quality): OccupantLevel {
  if (distance > OCCUPANT_RADIUS[quality]) return undefined;
  if (ahead < -BEHIND_CAMERA_METERS) return undefined;
  return distance < OCCUPANT_NEAR_METERS ? 0 : 1;
}

/**
 * The gap a seated head keeps under the roof, in meters: the top of a hat included, so the
 * angler's brim stays clear of the sedan's roof liner (it was 3 cm, and the brim read as
 * touching the roof's edge through the side windows).
 */
export const HEAD_CLEARANCE = 0.05;
/** The smallest scale a person is drawn at to fit under a low roof. */
export const MIN_FIT_SCALE = 0.85;

/**
 * The scale a seated person is drawn at so the top of the head (`crown`, above the hip) stays
 * under a roof `headroom` above the hip: 1 when it fits, smaller (down to `MIN_FIT_SCALE`) when
 * not, so nobody pokes through a low roof.
 */
export function fitScale(crown: number, headroom: number): number {
  if (crown <= 0) return 1;
  const room = headroom - HEAD_CLEARANCE;
  return Math.max(MIN_FIT_SCALE, Math.min(1, room / crown));
}

/**
 * How far a seated hip may rise over the seat's resting hip, in meters: a short person sits up
 * (a raised seat, a cushion) to see over the wheel. The door and the dashboard hide the gap.
 */
export const MAX_HIP_LIFT = 0.3;
/** A driver's hands hold the rim this far under the shoulders, in meters. */
export const HANDS_UNDER_SHOULDERS = 0.03;

/**
 * How far a driver's seat slides forward at most, in meters at scale 1: a short armed driver
 * sits closer to the wheel, as people do, instead of reaching for it with the hands in the air.
 */
export const MAX_SEAT_SLIDE = 0.08;
/** Shortfalls under this, in meters, leave the seat where it is. */
export const SEAT_SLIDE_SLACK = 0.005;

/**
 * How far forward a driver's seat slides for hands that end `shortfall` meters short of the
 * rim once the arms are stretched (the most of either hand): 0 within the slack, else the
 * shortfall up to `MAX_SEAT_SLIDE`.
 */
export function seatSlide(shortfall: number): number {
  if (!(shortfall > SEAT_SLIDE_SLACK)) return 0;
  return Math.min(MAX_SEAT_SLIDE, shortfall);
}

/** The body of one seated person: what the seat fitting reads of the posed figure. */
export interface SeatedBody {
  /** The top of the head over the hip, in meters at scale 1. */
  readonly crown: number;
  /** The shoulder joints over the hip, in meters at scale 1. */
  readonly shoulder: number;
}

/** How a person sits in a car: the hip raised over the seat's, and the scale drawn at. */
export interface SeatFit {
  readonly lift: number;
  readonly scale: number;
}

/**
 * How a person sits in a car's front seat: raised until the shoulders stand just over the
 * wheel's grips, as far as the roof leaves room for the head, then drawn smaller only if the
 * head still meets the roof. Driver and passenger of one size sit alike.
 */
export function seatFit(seats: CarSeats, body: SeatedBody): SeatFit {
  const [grip] = wheelGrips(seats.wheel);
  const hip = seats.driver.y;
  const wanted = grip.y + HANDS_UNDER_SHOULDERS - body.shoulder - hip;
  const room = seats.roof - HEAD_CLEARANCE - hip - body.crown;
  const lift = Math.max(0, Math.min(MAX_HIP_LIFT, wanted, room));
  return { lift, scale: fitScale(body.crown, seats.roof - hip - lift) };
}

/**
 * Where a front passenger's wrists rest, on the thighs, from the hip in the body's own frame
 * (meters at scale 1, +X the person's left, +Z forward).
 */
export const LAP_WRISTS: readonly [Point, Point] = [
  { x: 0.14, y: 0.06, z: 0.27 },
  { x: -0.14, y: 0.06, z: 0.27 },
];

/** What the hands of a seated person reach for, from the hip in the body's own frame. */
export interface SeatReach {
  /** The left hand's target, then the right's. */
  readonly targets: readonly [Point, Point];
  /** True when the targets are points of a rim the hands hold (not the wrists themselves). */
  readonly grip: boolean;
}

/**
 * The reach of a driver of `car` (the hands on the wheel's rim, in the frame of a body seated
 * by `seatFit`), or of a passenger (wrists on the lap).
 */
export function seatReach(car: TrafficModelId, role: SeatRole, body: SeatedBody): SeatReach {
  if (role === 'passenger') return { targets: LAP_WRISTS, grip: false };
  const seats = CAR_SEATS[car];
  const { lift, scale } = seatFit(seats, body);
  const { driver } = seats;
  const inBody = (point: Point): Point => ({
    x: (point.x - driver.x) / scale,
    y: (point.y - driver.y - lift) / scale,
    z: (point.z - driver.z) / scale,
  });
  const [left, right] = wheelGrips(seats.wheel);
  return { targets: [inBody(left), inBody(right)], grip: true };
}
