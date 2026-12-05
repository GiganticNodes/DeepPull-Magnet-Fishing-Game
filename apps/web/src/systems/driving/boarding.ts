import type { ToolClass } from '@deeppull/game-data';

import { CAPSULE_RADIUS } from '../../entities/player/on-foot.ts';
import type { PlayerClip } from '../player/player-clips.ts';
import { forwardOf, type Pose } from '../world-layout.ts';
import { HULL_INSET_METERS } from './vehicle-hull.ts';

/**
 * Getting in and out of the vehicle the way the player sees it, built on the rules GTA San
 * Andreas and GTA V follow: the figure walks (or runs, from farther away) to the driver's door
 * on a natural path that ends already facing along the vehicle, so it never turns on the spot;
 * at the door one short clip opens the door, puts the figure in the seat, and pulls the door
 * shut; getting out, one short clip opens the door, steps out, and pushes it shut behind the
 * figure, and a movement key cuts that push short so control comes back at once. Each clip is
 * authored for its vehicle with the figure's root standing still on the ground at the door: the
 * clip's own hip motion carries the body into the seat and back, so the feet stay planted until
 * the hip is in the seat and nothing ever floats. When the driver's side is closed, the figure
 * slides over to the passenger seat and gets out of the passenger door (the exit clip mirrored),
 * never walking around the vehicle.
 *
 * Pure: `boardingFrame` says, for a moment of the sequence, where the figure's root stands in
 * the vehicle's own frame, which clip it plays at which time, whether it is mirrored, and how far
 * the doors are open. Presentation only: the chain never sees any of it, and driving input is
 * ignored while a sequence runs (`isBoarding`).
 *
 * The vehicle's own frame: x to its left, y up, z forward, meters, the ground at y = 0 (the
 * models stand on their tires at y = 0).
 */

/** The clips the sequence plays, by the names of the player model. */
export type BoardingClip = Extract<
  PlayerClip,
  | 'walk'
  | 'idle'
  | 'drive'
  | 'shuffle_seat'
  | 'enter_vehicle'
  | 'exit_vehicle'
  | 'enter_pickup'
  | 'exit_pickup'
  | 'enter_truck'
  | 'exit_truck'
>;

/** A point in the vehicle's own frame. */
export interface CabPoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** A point on the ground in the vehicle's own frame. */
export interface FloorPoint {
  readonly x: number;
  readonly z: number;
}

/** Where the driver sits and gets in, per vehicle, measured on the models. */
export interface CabLayout {
  /**
   * The driver's hip joint seated at the wheel, or undefined for a cab without a seat to show
   * (the crane truck's cab is closed): the figure is then hidden once it reaches the door.
   */
  readonly seat: CabPoint | undefined;
  /**
   * Where the figure's root stands while it gets in or out, facing forward: beside the door's back
   * edge, clear of its swing, about 0.28 m off the body side. Each vehicle's clips are authored
   * for its own offset from here to the seat (`CLIP_SEAT_FROM_STAND`).
   */
  readonly stand: FloorPoint;
  /** Half the width and half the length of the body, for the walk around it. */
  readonly halfWidth: number;
  readonly halfLength: number;
  /** The clips of this vehicle's seat height, or undefined for a closed cab. */
  readonly clips: { readonly enter: DoorClip; readonly exit: DoorClip } | undefined;
}

/**
 * The hip of the `drive` clip stands this high above the soles, in meters: the figure's root
 * goes this far under the seat's hip point (player-character report, `drive`).
 */
export const SEATED_HIP_HEIGHT = 0.32;

/**
 * The steering wheel of every drivable model stands this far from the seated hip (forward and
 * up), where the hands of the `drive` clip hold its rim at ten to two.
 */
export const WHEEL_FROM_HIP = { forward: 0.36, up: 0.34 } as const;

/** The getting in and out clips, one pair per seat height. */
export type DoorClip = Extract<
  BoardingClip,
  'enter_vehicle' | 'exit_vehicle' | 'enter_pickup' | 'exit_pickup' | 'enter_truck' | 'exit_truck'
>;

/**
 * Where each clip carries the seated root from the stand point (in toward the seat, forward,
 * and up: the seat's hip point less `SEATED_HIP_HEIGHT`), in meters. The root itself stays at
 * the stand point on the ground the whole clip; the clip's hips do the moving
 * (player-character script, `CABS`). A layout plays the clips of its own seat, so they end
 * exactly in it.
 */
export const CLIP_SEAT_FROM_STAND: Readonly<
  Record<DoorClip, { readonly across: number; readonly forward: number; readonly up: number }>
> = {
  enter_vehicle: { across: 0.765, forward: 0.311, up: 0.34 },
  exit_vehicle: { across: 0.765, forward: 0.311, up: 0.34 },
  enter_pickup: { across: 0.815, forward: 0.588, up: 0.62 },
  exit_pickup: { across: 0.815, forward: 0.588, up: 0.62 },
  enter_truck: { across: 0.942, forward: 0.255, up: 1.127 },
  exit_truck: { across: 0.942, forward: 0.255, up: 1.127 },
};

/**
 * Lengths of the clips, in seconds, at 30 frames per second: in 42 frames and out 27, the
 * truck's high cab 48 and 30.
 */
export const CLIP_SECONDS: Readonly<Record<DoorClip, number>> = {
  enter_vehicle: 1.4,
  exit_vehicle: 0.9,
  enter_pickup: 1.4,
  exit_pickup: 0.9,
  enter_truck: 1.6,
  exit_truck: 1.0,
};

/** The seat slide of `shuffle_seat`, from the driver's seat to the passenger's, in meters. */
export const SHUFFLE_ACROSS = 0.758;

function cab(
  seat: CabPoint,
  stand: FloorPoint,
  halfWidth: number,
  halfLength: number,
  clips: CabLayout['clips'],
): CabLayout {
  return { seat, stand, halfWidth, halfLength, clips };
}

/** The models' driver seats and doors (left hand drive: the driver sits on the left, +x). */
export const CAB_LAYOUTS: Readonly<Record<ToolClass, CabLayout>> = {
  // Starter car: the low front seat of a hatchback, the door from 0.61 m forward to 0.29 m back,
  // its side at 0.86 m.
  1: cab({ x: 0.372, y: 0.66, z: -0.1 }, { x: 1.137, z: -0.411 }, 0.85, 1.95, {
    enter: 'enter_vehicle',
    exit: 'exit_vehicle',
  }),
  // Pickup: the bench of the single cab, the door from 0.81 m forward to 0.09 m back, its side
  // at 0.91 m.
  2: cab({ x: 0.379, y: 0.94, z: 0.378 }, { x: 1.194, z: -0.21 }, 0.95, 2.65, {
    enter: 'enter_pickup',
    exit: 'exit_pickup',
  }),
  // Heavy truck: the cab over the front axle, the door from 3.01 m forward to 2.10 m, its side
  // at 1.04 m, the step under it reaching out to 1.17 m.
  3: cab({ x: 0.538, y: 1.447, z: 2.235 }, { x: 1.48, z: 1.98 }, 1.25, 3.8, {
    enter: 'enter_truck',
    exit: 'exit_truck',
  }),
  // Crane truck: a closed cab (no interior to show), its door from 3.71 m forward to 2.78 m; the
  // figure walks to the door and is gone.
  4: {
    seat: undefined,
    stand: { x: 1.61, z: 2.65 },
    halfWidth: 1.28,
    halfLength: 4.8,
    clips: undefined,
  },
};

/** The pace of the walk to the door, in meters per second (a brisk walk). */
export const BOARD_WALK_SPEED = 1.6;
/** The pace of the run to the door from farther away, in meters per second (a jog). */
export const BOARD_RUN_SPEED = 3.2;
/** A walk to the door longer than this is run, in meters. */
export const BOARD_RUN_FROM_METERS = 3;
/**
 * The walk ends with a short straight step forward into the stand point, this long, so the
 * figure arrives facing along the vehicle; the heading turns smoothly onto it on the way.
 */
export const APPROACH_METERS = 0.5;
/** The figure faces this far ahead along its path, so it turns smoothly at every corner. */
const LOOK_AHEAD_METERS = 0.45;
/** The car's and the pickup's clip lengths, in seconds (`CLIP_SECONDS`). */
export const ENTER_CLIP_SECONDS = CLIP_SECONDS.enter_vehicle;
export const EXIT_CLIP_SECONDS = CLIP_SECONDS.exit_vehicle;
/** The length of `shuffle_seat` (18 frames), in seconds. */
export const SHUFFLE_SECONDS = 0.6;
/** Getting in, a fresh movement key calls it off until this long into the clip (bail out). */
export const ENTER_BAIL_SECONDS = 0.3;
/** How long a closed cab (no seat to show) holds at the door before the drive starts. */
export const CLOSED_CAB_SECONDS = 0.5;
/** Getting out where no door is free (on its roof, out the back): hidden this long, then out. */
export const CLIMB_OUT_SECONDS = 0.6;
/** The walk keeps this far from the body as it goes around a corner, in meters. */
export const WALK_CLEARANCE = 0.6;
/** A door let go of (a cut short exit, a called off entry) swings shut in this long, seconds. */
export const DOOR_SWING_SECONDS = 0.35;

/**
 * The moments of the clips, as shares of their length. The clips are authored to the same keys.
 * Getting in: the right hand pulls the door open, the right foot steps in, the hip goes into the
 * seat (`seated`: only then does the left foot leave the ground), the left hand pulls the door
 * shut. Getting out: the left hand pushes the door open, the left foot goes down outside, the
 * figure stands (`standing`), the left hand pushes the door shut.
 */
export const ENTER_KEYS = {
  doorOpen: [0.05, 0.25],
  seated: 0.6,
  doorClose: [0.66, 0.84],
} as const;
export const EXIT_KEYS = {
  doorOpen: [0.02, 0.3],
  footDown: 0.34,
  standing: 0.69,
  doorClose: [0.72, 0.94],
} as const;

/**
 * Getting out, a movement key ends the sequence this long into an exit clip of `clipSeconds`:
 * both feet are on the ground and the figure stands; the push that shuts the door is the part it
 * cuts (the car's and the pickup's 0.62 s, the truck's 0.69 s).
 */
export function exitControlSeconds(clipSeconds: number): number {
  return EXIT_KEYS.standing * clipSeconds;
}

/** Which door the figure gets out of, or `climb` where no door is free. */
export type ExitRoute = 'driver' | 'passenger' | 'climb';

/** A planned sequence: in or out of one vehicle. */
export interface BoardingPlan {
  readonly kind: 'enter' | 'exit';
  readonly layout: CabLayout;
  /** Getting in: the walk to the stand point at the door, in the vehicle's frame. */
  readonly path: readonly FloorPoint[];
  /** The figure's heading at the start of the walk, in the vehicle's frame. */
  readonly startHeading: number;
  /** Height of the figure's feet above the vehicle's ground where the walk starts, meters. */
  readonly startRise: number;
  /** The pace of the walk, meters per second. */
  readonly walkSpeed: number;
  /** Getting out: which way, and where the player stands up (the stand point or the spot). */
  readonly route: ExitRoute;
  readonly end: FloorPoint;
  /** Height of the ground at `end` above the vehicle's ground, meters (a kerb, a slope). */
  readonly endRise: number;
  /** Seconds of each part. */
  readonly walkSeconds: number;
  readonly shuffleSeconds: number;
  readonly clipSeconds: number;
  /** The whole sequence, in seconds. */
  readonly seconds: number;
  /**
   * Getting out: from this second a movement key ends the sequence. Getting in: until this
   * second a fresh movement key calls it off.
   */
  readonly inputSeconds: number;
}

/** What the figure and the doors do at one moment of a sequence. */
export interface BoardingFrame {
  /** The figure's root in the vehicle's frame, and its heading (0: the vehicle's forward). */
  x: number;
  y: number;
  z: number;
  heading: number;
  /** True while the figure is drawn mirrored left to right (getting out on the passenger side). */
  mirrored: boolean;
  /** False while the figure is out of sight (inside a closed cab, climbing out). */
  visible: boolean;
  clip: BoardingClip;
  /** The ground speed of the walk, for the gait. */
  groundSpeed: number;
  /**
   * Seconds into the clip while a getting in or out clip plays, else -1: the figure poses the
   * clip at this time, so its body and the doors keep in step at any frame rate.
   */
  clipTime: number;
  /** Seconds the switch to this frame's clip fades over (0: at once, as the mirror flips). */
  fade: number;
  /** How far the driver's door and the passenger's door are open, 0 (shut) to 1. */
  door: number;
  passengerDoor: number;
  /** True once the sequence is over. */
  done: boolean;
}

/** The usual cross-fade from one clip to the next, seconds (`CROSS_FADE_SECONDS`). */
const CLIP_FADE_SECONDS = 0.25;

export function createBoardingFrame(): BoardingFrame {
  return {
    x: 0,
    y: 0,
    z: 0,
    heading: 0,
    mirrored: false,
    visible: true,
    clip: 'drive',
    groundSpeed: 0,
    clipTime: -1,
    fade: CLIP_FADE_SECONDS,
    door: 0,
    passengerDoor: 0,
    done: true,
  };
}

/** A point given in the world, in the frame of a vehicle that stands at `vehicle`. */
export function toVehicleFrame(vehicle: Pose, x: number, z: number): FloorPoint {
  const forward = forwardOf(vehicle.heading);
  const dx = x - vehicle.x;
  const dz = z - vehicle.z;
  // The vehicle's left is its forward turned a quarter to the left: (forward.z, -forward.x).
  return { x: dx * forward.z - dz * forward.x, z: dx * forward.x + dz * forward.z };
}

/** A point of the vehicle's frame, in the world (the inverse of `toVehicleFrame`). */
export function toWorld(vehicle: Pose, x: number, z: number): FloorPoint {
  const forward = forwardOf(vehicle.heading);
  return {
    x: vehicle.x + x * forward.z + z * forward.x,
    z: vehicle.z - x * forward.x + z * forward.z,
  };
}

/** The angle a heading has to turn to reach another, in (-PI, PI]. */
function turnBetween(from: number, to: number): number {
  let turn = (to - from) % (2 * Math.PI);
  if (turn > Math.PI) turn -= 2 * Math.PI;
  if (turn <= -Math.PI) turn += 2 * Math.PI;
  return turn;
}

/** 0 at `from`, 1 at `to`, a smooth step in between. */
function smooth(value: number, from: number, to: number): number {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

/** The last stretch of the walk may meet the forward heading at most this steeply, radians. */
const ARRIVAL_TURN = 1;
/** Over this last stretch of the walk the heading settles exactly forward, meters. */
const SETTLE_METERS = 0.3;

/**
 * The walk from where the player stands (`from`, facing `heading`) to the stand point at the
 * door, in the vehicle's frame: around the nearer end of the body from the other side, so the
 * figure never walks through it. Where the last stretch would come in from the side or from
 * ahead (or the player already stands at the door facing elsewhere), the walk goes to a point
 * `APPROACH_METERS` behind the stand point first and steps forward into it, so the figure
 * arrives facing along the vehicle instead of turning on the spot.
 */
export function walkPath(layout: CabLayout, from: FloorPoint, heading = 0): FloorPoint[] {
  const path = [{ x: from.x, z: from.z }];
  const side = Math.max(layout.halfWidth + WALK_CLEARANCE, layout.stand.x);
  const stand = { x: layout.stand.x, z: layout.stand.z };
  if (from.x < layout.halfWidth) {
    const end = layout.halfLength + WALK_CLEARANCE;
    const z = from.z >= 0 ? Math.max(from.z, end) : Math.min(from.z, -end);
    if (from.x < -layout.halfWidth) path.push({ x: Math.min(from.x, -side), z });
    path.push({ x: side, z });
  }
  const last = path.at(-1) ?? from;
  const dx = stand.x - last.x;
  const dz = stand.z - last.z;
  const arrival = Math.hypot(dx, dz) > 0.3 ? Math.atan2(dx, dz) : heading;
  if (Math.abs(turnBetween(arrival, 0)) > ARRIVAL_TURN) {
    path.push({ x: stand.x, z: stand.z - APPROACH_METERS });
  }
  path.push(stand);
  return path;
}

function pathLength(path: readonly FloorPoint[]): number {
  let length = 0;
  for (let index = 1; index < path.length; index += 1) {
    const a = path[index - 1];
    const b = path[index];
    if (a === undefined || b === undefined) continue;
    length += Math.hypot(b.x - a.x, b.z - a.z);
  }
  return length;
}

/** The point `distance` meters along `path` (clamped to its ends). */
function pointAlong(path: readonly FloorPoint[], distance: number): FloorPoint {
  let left = Math.max(0, distance);
  for (let index = 1; index < path.length; index += 1) {
    const a = path[index - 1];
    const b = path[index];
    if (a === undefined || b === undefined) continue;
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    if (left <= length) {
      const share = length > 0 ? left / length : 1;
      return { x: a.x + (b.x - a.x) * share, z: a.z + (b.z - a.z) * share };
    }
    left -= length;
  }
  return path.at(-1) ?? { x: 0, z: 0 };
}

const NO_END: FloorPoint = { x: 0, z: 0 };

/**
 * The sequence of getting in, from where the player stands (`from`, in the vehicle's frame, its
 * feet `rise` meters above the vehicle's ground, with the player's heading in that frame);
 * `doorRise` is the ground's height at the door above the vehicle's ground.
 */
export function planEnter(
  layout: CabLayout,
  from: FloorPoint,
  heading: number,
  rise = 0,
  doorRise = 0,
): BoardingPlan {
  const path = walkPath(layout, from, heading);
  const length = pathLength(path);
  const walkSpeed = length > BOARD_RUN_FROM_METERS ? BOARD_RUN_SPEED : BOARD_WALK_SPEED;
  const walkSeconds = length / walkSpeed;
  const clipSeconds =
    layout.clips === undefined ? CLOSED_CAB_SECONDS : CLIP_SECONDS[layout.clips.enter];
  return {
    kind: 'enter',
    layout,
    path,
    startHeading: heading,
    startRise: Number.isFinite(rise) ? rise : 0,
    walkSpeed,
    route: 'driver',
    end: layout.stand,
    endRise: Number.isFinite(doorRise) ? doorRise : 0,
    walkSeconds,
    shuffleSeconds: 0,
    clipSeconds,
    seconds: walkSeconds + clipSeconds,
    inputSeconds: walkSeconds + (layout.clips === undefined ? 0 : ENTER_BAIL_SECONDS),
  };
}

/**
 * The sequence of getting out by `route`: out of the driver's door; slid over to the passenger
 * seat and out of the passenger's door; or, where no door is free, unseen out to `to` (behind,
 * in front, onto the roof). `rise` is the ground's height where the player stands up above the
 * vehicle's ground.
 */
export function planExit(
  layout: CabLayout,
  route: ExitRoute = 'driver',
  to?: FloorPoint,
  rise = 0,
): BoardingPlan {
  const closed = layout.clips === undefined;
  const climb = route === 'climb' || closed;
  const shuffleSeconds = route === 'passenger' && !closed ? SHUFFLE_SECONDS : 0;
  const clipSeconds =
    layout.clips === undefined
      ? CLOSED_CAB_SECONDS
      : climb
        ? CLIMB_OUT_SECONDS
        : CLIP_SECONDS[layout.clips.exit];
  const seconds = shuffleSeconds + clipSeconds;
  const door =
    route === 'passenger'
      ? { x: -layout.stand.x, z: layout.stand.z }
      : { x: layout.stand.x, z: layout.stand.z };
  const end = route === 'climb' ? (to ?? NO_END) : door;
  return {
    kind: 'exit',
    layout,
    path: [],
    startHeading: 0,
    startRise: 0,
    walkSpeed: 0,
    route: climb && route !== 'passenger' ? 'climb' : route,
    end,
    endRise: Number.isFinite(rise) ? rise : 0,
    walkSeconds: 0,
    shuffleSeconds,
    clipSeconds,
    seconds,
    inputSeconds: climb ? seconds : shuffleSeconds + exitControlSeconds(clipSeconds),
  };
}

/**
 * The player's walking capsule stands at least this far off the vehicle's collision box once
 * out, in meters: more than the character controller's offset, so the walk starts free.
 */
export const EXIT_HULL_GAP_METERS = 0.05;

/**
 * `point` (in the vehicle's frame) moved straight out of the vehicle's side, front, or back, by
 * the nearest way, until the player's capsule there clears the collision box by
 * `EXIT_HULL_GAP_METERS`; a point already clear is returned as it is. The stand points of the
 * door clips lie a few centimeters inside that (the pickup's and the truck's capsule overlapped
 * their hulls), and a walk that starts inside a solid is stuck (bug 39).
 */
export function clearOfBody(layout: CabLayout, point: FloorPoint): FloorPoint {
  const clear = CAPSULE_RADIUS + EXIT_HULL_GAP_METERS;
  const sideX = layout.halfWidth - HULL_INSET_METERS + clear;
  const endZ = layout.halfLength - HULL_INSET_METERS + clear;
  const outX = sideX - Math.abs(point.x);
  const outZ = endZ - Math.abs(point.z);
  if (outX <= 0 || outZ <= 0) return point;
  if (outX <= outZ) return { x: (point.x < 0 ? -1 : 1) * sideX, z: point.z };
  return { x: point.x, z: (point.z < 0 ? -1 : 1) * endZ };
}

/**
 * Where the player stands once out, in the vehicle's frame, and its heading there: where the
 * figure's clip ends, a door's stand point moved clear of the vehicle's body (`clearOfBody`).
 */
export function exitEnd(plan: BoardingPlan): {
  readonly x: number;
  readonly z: number;
  readonly heading: number;
} {
  // Climbing out unseen the player stands where the way out found room (behind, in front, on
  // the roof): only a door's stand point is moved.
  const at = plan.route === 'climb' ? plan.end : clearOfBody(plan.layout, plan.end);
  return { x: at.x, z: at.z, heading: 0 };
}

/**
 * Where the player stands once out of the driver's door: at the door, clear of the body, facing
 * forward.
 */
export function exitPose(layout: CabLayout, vehicle: Pose): Pose {
  const stand = clearOfBody(layout, layout.stand);
  const at = toWorld(vehicle, stand.x, stand.z);
  return { x: at.x, z: at.z, heading: vehicle.heading };
}

/** A door between two key ranges: opening over the first, closing over the second. */
function doorAt(
  share: number,
  open: readonly [number, number],
  close: readonly [number, number],
): number {
  return smooth(share, open[0], open[1]) * (1 - smooth(share, close[0], close[1]));
}

/** The figure's root seated: the seat's hip point less the hip height of the `drive` clip. */
export function seatedRoot(seat: CabPoint): CabPoint {
  return { x: seat.x, y: seat.y - SEATED_HIP_HEIGHT, z: seat.z };
}

/** The figure seated at the wheel, the doors shut: the frame of the whole drive. */
export function seatedFrame(layout: CabLayout, out: BoardingFrame): BoardingFrame {
  const seat = layout.seat;
  if (seat === undefined) {
    out.x = layout.stand.x;
    out.y = 0;
    out.z = layout.stand.z;
  } else {
    const root = seatedRoot(seat);
    out.x = root.x;
    out.y = root.y;
    out.z = root.z;
  }
  out.heading = 0;
  out.mirrored = false;
  out.visible = seat !== undefined;
  out.clip = 'drive';
  out.groundSpeed = 0;
  out.clipTime = -1;
  out.fade = CLIP_FADE_SECONDS;
  out.door = 0;
  out.passengerDoor = 0;
  return out;
}

/** The walk to the door, `time` seconds in: along the path, turning smoothly, onto the ground. */
function walkFrame(plan: BoardingPlan, time: number, out: BoardingFrame): BoardingFrame {
  const length = plan.walkSpeed * plan.walkSeconds;
  const distance = time * plan.walkSpeed;
  const at = pointAlong(plan.path, distance);
  out.x = at.x;
  out.z = at.z;
  // The feet step from the ground the player stood on onto the ground at the door.
  const onto = smooth(distance, 0, Math.max(length, 1e-6));
  out.y = plan.startRise + (plan.endRise - plan.startRise) * onto;
  // Facing a point a little ahead on the path: the turn at a corner starts before it.
  const ahead = pointAlong(plan.path, Math.min(length, distance + LOOK_AHEAD_METERS));
  const dx = ahead.x - at.x;
  const dz = ahead.z - at.z;
  const along = Math.hypot(dx, dz) > 1e-4 ? Math.atan2(dx, dz) : 0;
  // From the way the player faced, onto the path over the first steps.
  const start = smooth(distance, 0, 0.8);
  const walking = plan.startHeading + turnBetween(plan.startHeading, along) * start;
  // The last steps settle exactly forward, where the clip begins.
  const settle = smooth(distance, length - SETTLE_METERS, length);
  out.heading = turnBetween(0, walking + turnBetween(walking, 0) * settle);
  out.clip = 'walk';
  out.groundSpeed = plan.walkSpeed;
  return out;
}

/**
 * Where the figure is and what it plays `elapsed` seconds into a sequence, written into `out`.
 * Past the end the frame is the end state (seated after getting in, standing at the door after
 * getting out) and `done` is true.
 */
export function boardingFrame(
  plan: BoardingPlan,
  elapsed: number,
  out: BoardingFrame,
): BoardingFrame {
  const { layout } = plan;
  const time = Math.max(0, elapsed);
  out.done = time >= plan.seconds;
  out.visible = true;
  out.mirrored = false;
  out.groundSpeed = 0;
  out.clipTime = -1;
  out.fade = CLIP_FADE_SECONDS;
  out.door = 0;
  out.passengerDoor = 0;
  out.heading = 0;
  if (plan.kind === 'enter') {
    if (time < plan.walkSeconds) return walkFrame(plan, time, out);
    if (out.done) return seatedFrame(layout, out);
    const clipTime = time - plan.walkSeconds;
    // The root stands still on the ground at the door: the clip seats the body. Once the hip is
    // in the seat and the feet leave the ground, the root settles onto the vehicle's ground.
    const seated = smooth(clipTime / plan.clipSeconds, ENTER_KEYS.seated - 0.08, ENTER_KEYS.seated);
    out.x = layout.stand.x;
    out.y = plan.endRise * (1 - seated);
    out.z = layout.stand.z;
    if (layout.clips === undefined) {
      out.visible = clipTime < plan.clipSeconds * 0.5;
      out.clip = 'idle';
      return out;
    }
    const share = clipTime / plan.clipSeconds;
    out.clip = layout.clips.enter;
    out.clipTime = clipTime;
    out.door = doorAt(share, ENTER_KEYS.doorOpen, ENTER_KEYS.doorClose);
    return out;
  }
  // Getting out.
  const seat = layout.seat;
  if (plan.route === 'climb' || seat === undefined || layout.clips === undefined) {
    // Out of sight in the cab, then standing at the spot.
    if (out.done) {
      out.x = plan.end.x;
      out.y = plan.endRise;
      out.z = plan.end.z;
      out.clip = 'idle';
      return out;
    }
    seatedFrame(layout, out);
    out.visible = false;
    return out;
  }
  if (time < plan.shuffleSeconds) {
    // Sliding across the bench to the passenger seat; the clip slides the hip `SHUFFLE_ACROSS`,
    // the root makes up the rest of a wider cab while the figure sits.
    const root = seatedRoot(seat);
    const extra = 2 * seat.x - SHUFFLE_ACROSS;
    out.x = root.x - extra * smooth(time, 0, plan.shuffleSeconds);
    out.y = root.y;
    out.z = root.z;
    out.clip = 'shuffle_seat';
    out.clipTime = time;
    return out;
  }
  const clipTime = Math.min(time - plan.shuffleSeconds, plan.clipSeconds);
  const share = clipTime / plan.clipSeconds;
  const passenger = plan.route === 'passenger';
  out.x = passenger ? -layout.stand.x : layout.stand.x;
  // The feet come down onto the ground where the player stands up (a kerb, a slope) as they
  // leave the cab, so they land on it instead of above or under it.
  out.y = plan.endRise * smooth(share, EXIT_KEYS.doorOpen[0], EXIT_KEYS.footDown);
  out.z = layout.stand.z;
  out.mirrored = passenger;
  const door = out.done ? 0 : doorAt(share, EXIT_KEYS.doorOpen, EXIT_KEYS.doorClose);
  if (passenger) out.passengerDoor = door;
  else out.door = door;
  if (out.done) {
    out.clip = 'idle';
    return out;
  }
  out.clip = layout.clips.exit;
  out.clipTime = clipTime;
  // The mirror flips as the slide hands over to the exit: no blend across it.
  if (passenger) out.fade = 0;
  return out;
}

/**
 * The sequence running now, if any, and when it started (seconds, on the clock the vehicle's
 * frame loop passes). One player, one sequence: a module value the vehicle rig writes and the
 * vehicle's step and camera read.
 */
export const boarding: { plan: BoardingPlan | undefined; startedAt: number } = {
  plan: undefined,
  startedAt: 0,
};

/** True while the player is getting in or out: driving input is ignored. */
export function isBoarding(): boolean {
  return boarding.plan !== undefined;
}

/**
 * True when `move` (the movement axes) ends or calls off the sequence `elapsed` seconds in:
 * getting out, any movement once the figure stands (`inputSeconds`); getting in, a movement
 * that is new (`fresh`: the keys were let go since the sequence began) before the hip goes in.
 */
export function inputEnds(
  plan: BoardingPlan,
  elapsed: number,
  move: { readonly x: number; readonly y: number },
  fresh: boolean,
): boolean {
  const moving = Math.hypot(move.x, move.y) > 0.2;
  if (!moving) return false;
  if (plan.kind === 'exit') return plan.route !== 'climb' && elapsed >= plan.inputSeconds;
  return fresh && elapsed < plan.inputSeconds;
}

/**
 * The doors let go of: a cut short exit or a called off entry leaves a door open, and it swings
 * shut on its own (`DOOR_SWING_SECONDS`). Seconds on the clock of `boarding.startedAt`.
 */
export const doorRelease = { driver: 0, passenger: 0, at: -Infinity };

/** Lets go of the doors, open as far as `frame` says, at `now`. */
export function releaseDoors(frame: BoardingFrame, now: number): void {
  doorRelease.driver = frame.door;
  doorRelease.passenger = frame.passengerDoor;
  doorRelease.at = now;
}

/** How far a let go door is open at `now`: `open` swinging shut. */
export function releasedDoor(open: number, now: number): number {
  const share = (now - doorRelease.at) / DOOR_SWING_SECONDS;
  if (!(share < 1)) return 0;
  return open * (1 - smooth(share, 0, 1));
}

/**
 * The pose the figure held when the sequence ended early or on time: the on foot figure starts
 * from it and blends into its own clip, so control comes back without a jump in the body.
 */
export const figureHandoff: { clip: BoardingClip | undefined; time: number } = {
  clip: undefined,
  time: 0,
};

/** Takes the handed over pose, once. */
export function takeFigureHandoff():
  { readonly clip: BoardingClip; readonly time: number } | undefined {
  const clip = figureHandoff.clip;
  figureHandoff.clip = undefined;
  return clip === undefined ? undefined : { clip, time: figureHandoff.time };
}

/** A view handed from the on foot camera to the chase camera this soon after it was seen, s. */
export const CAMERA_HANDOFF_SECONDS = 0.5;

/**
 * The last view of the on foot camera: where it stood and a point it looked at, and when (the
 * clock of `boarding.startedAt`). The chase camera that takes over when the player gets in
 * starts from it and eases to its own place, so the view glides instead of cutting.
 */
export const cameraHandoff = {
  at: -Infinity,
  x: 0,
  y: 0,
  z: 0,
  lookX: 0,
  lookY: 0,
  lookZ: 0,
};

/** A view handed from one camera to the next: the shape of `cameraHandoff`. */
export type CameraHandoff = typeof cameraHandoff;

/**
 * The last view of the chase camera while the player gets out: the on foot camera that takes
 * over starts from it and eases to its own place (`exit-camera.ts`).
 */
export const exitCameraHandoff: CameraHandoff = { ...cameraHandoff };

interface Writable3 {
  x: number;
  y: number;
  z: number;
}

/**
 * Writes the handed over view (`handoff`, by default the on foot camera's) into `position` and
 * `look` and forgets it, when it is fresh at `now`; false otherwise (the camera that takes over
 * then starts at its own place).
 */
export function takeCameraHandoff(
  now: number,
  position: Writable3,
  look: Writable3,
  handoff: CameraHandoff = cameraHandoff,
): boolean {
  const fresh = now - handoff.at <= CAMERA_HANDOFF_SECONDS;
  handoff.at = -Infinity;
  if (!fresh) return false;
  position.x = handoff.x;
  position.y = handoff.y;
  position.z = handoff.z;
  look.x = handoff.lookX;
  look.y = handoff.lookY;
  look.z = handoff.lookZ;
  return true;
}
