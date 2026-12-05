import { describe, expect, it } from 'vitest';

import {
  APPROACH_METERS,
  BOARD_RUN_SPEED,
  BOARD_WALK_SPEED,
  CAB_LAYOUTS,
  CLIP_SEAT_FROM_STAND,
  CLIP_SECONDS,
  DOOR_SWING_SECONDS,
  ENTER_BAIL_SECONDS,
  ENTER_CLIP_SECONDS,
  ENTER_KEYS,
  EXIT_CLIP_SECONDS,
  EXIT_KEYS,
  SEATED_HIP_HEIGHT,
  boardingFrame,
  cameraHandoff,
  clearOfBody,
  createBoardingFrame,
  doorRelease,
  exitControlSeconds,
  exitPose,
  inputEnds,
  planEnter,
  planExit,
  releaseDoors,
  releasedDoor,
  seatedFrame,
  takeCameraHandoff,
  takeFigureHandoff,
  figureHandoff,
  toVehicleFrame,
  toWorld,
  walkPath,
  type BoardingPlan,
  type CabLayout,
} from './boarding.ts';

const CAR = CAB_LAYOUTS[1];
const PICKUP = CAB_LAYOUTS[2];
const TRUCK = CAB_LAYOUTS[3];
const STILL = { x: 0, y: 0 };
const FORWARD = { x: 0, y: 1 };

function seatOf(layout: CabLayout) {
  const seat = layout.seat;
  if (seat === undefined) throw new Error('This cab has a seat.');
  return seat;
}

/** Every frame of a plan, `step` seconds apart, from 0 to its end. */
function frames(plan: BoardingPlan, step = 1 / 60) {
  const out = [];
  for (let time = 0; time <= plan.seconds + 1e-9; time += step) {
    out.push({ time, ...boardingFrame(plan, time, createBoardingFrame()) });
  }
  return out;
}

describe('vehicle frame', () => {
  it('puts the left of a vehicle at +x and its front at +z', () => {
    // A vehicle facing +x (heading a quarter turn): its left is -z in the world.
    const vehicle = { x: 10, z: 5, heading: Math.PI / 2 };
    const left = toVehicleFrame(vehicle, 10, 4);
    expect(left.x).toBeCloseTo(1, 6);
    expect(left.z).toBeCloseTo(0, 6);
    const ahead = toVehicleFrame(vehicle, 12, 5);
    expect(ahead.x).toBeCloseTo(0, 6);
    expect(ahead.z).toBeCloseTo(2, 6);
  });

  it('round trips through the world', () => {
    const vehicle = { x: -3, z: 7, heading: 0.7 };
    const world = toWorld(vehicle, 1.2, -0.4);
    const back = toVehicleFrame(vehicle, world.x, world.z);
    expect(back.x).toBeCloseTo(1.2, 6);
    expect(back.z).toBeCloseTo(-0.4, 6);
  });
});

describe('cab layouts and the clips', () => {
  it('stand every door point outside the body on the left, the seat inside', () => {
    for (const layout of Object.values(CAB_LAYOUTS)) {
      expect(layout.stand.x).toBeGreaterThan(layout.halfWidth);
      if (layout.seat !== undefined) expect(layout.seat.x).toBeLessThan(layout.halfWidth);
    }
  });

  it('stand where the clips were authored: the seat this far in, ahead and up', () => {
    for (const layout of [CAR, PICKUP, TRUCK]) {
      const seat = seatOf(layout);
      const clips = layout.clips;
      if (clips === undefined) throw new Error('A seat has clips.');
      // Each vehicle plays the pair authored for its own seat.
      for (const clip of [clips.enter, clips.exit]) {
        const offset = CLIP_SEAT_FROM_STAND[clip];
        expect(layout.stand.x - seat.x).toBeCloseTo(offset.across, 9);
        expect(seat.z - layout.stand.z).toBeCloseTo(offset.forward, 9);
        expect(offset.up).toBeCloseTo(seat.y - SEATED_HIP_HEIGHT, 3);
      }
    }
  });

  it('stand clear of the body side and behind the door', () => {
    // Body sides at the doors and the doors' back edges, measured on the models.
    const doors = [
      { layout: CAR, side: 0.857, back: -0.291 },
      { layout: PICKUP, side: 0.914, back: -0.09 },
      { layout: TRUCK, side: 1.04, back: 2.097 },
    ];
    for (const { layout, side, back } of doors) {
      expect(layout.stand.x - side).toBeGreaterThan(0.25);
      expect(layout.stand.x - side).toBeLessThan(0.5);
      expect(layout.stand.z).toBeLessThan(back);
    }
  });

  it('time the clips short: in at most 1.6 s, out at most 1 s', () => {
    for (const layout of [CAR, PICKUP, TRUCK]) {
      const clips = layout.clips;
      if (clips === undefined) throw new Error('A seat has clips.');
      expect(CLIP_SECONDS[clips.enter]).toBeLessThanOrEqual(1.6);
      expect(CLIP_SECONDS[clips.exit]).toBeLessThanOrEqual(1);
      expect(planEnter(layout, layout.stand, 0).clipSeconds).toBe(CLIP_SECONDS[clips.enter]);
      expect(planExit(layout).seconds).toBe(CLIP_SECONDS[clips.exit]);
      expect(planExit(layout).inputSeconds).toBeLessThan(0.7);
    }
  });
});

describe('walk to the door', () => {
  it('goes straight from behind the door', () => {
    expect(walkPath(CAR, { x: 2, z: -1.6 })).toEqual([
      { x: 2, z: -1.6 },
      { x: CAR.stand.x, z: CAR.stand.z },
    ]);
  });

  it('steps in from behind the door when it comes from the side or from ahead', () => {
    for (const from of [
      { x: 3, z: CAR.stand.z },
      { x: 1.6, z: 1.2 },
    ]) {
      const path = walkPath(CAR, from);
      expect(path.at(-2)).toEqual({ x: CAR.stand.x, z: CAR.stand.z - APPROACH_METERS });
      expect(path.at(-1)).toEqual(CAR.stand);
    }
  });

  it('goes around the nearer end from the other side, clear of the body', () => {
    const path = walkPath(CAR, { x: -2, z: -1 });
    for (const point of path.slice(1, -1)) {
      const inside = Math.abs(point.x) < CAR.halfWidth && Math.abs(point.z) < CAR.halfLength;
      expect(inside).toBe(false);
    }
    // Behind the car: around its back.
    expect(path[1]?.z).toBeLessThan(-CAR.halfLength);
  });
});

describe('getting in', () => {
  const plan = planEnter(CAR, { x: 2.6, z: -1.4 }, Math.PI);

  it('takes at most 1.6 s once at the door', () => {
    expect(ENTER_CLIP_SECONDS).toBeLessThanOrEqual(1.6);
    expect(plan.seconds - plan.walkSeconds).toBeLessThanOrEqual(1.6);
    expect(plan.walkSpeed).toBe(BOARD_WALK_SPEED);
  });

  it('runs to the door from farther away', () => {
    const far = planEnter(CAR, { x: -3, z: 5 }, 0);
    expect(far.walkSpeed).toBe(BOARD_RUN_SPEED);
    expect(boardingFrame(far, 0.5, createBoardingFrame()).groundSpeed).toBe(BOARD_RUN_SPEED);
  });

  it('turns only while it walks, smoothly, and arrives facing forward', () => {
    const all = frames(plan);
    const walking = all.filter((frame) => frame.time < plan.walkSeconds);
    expect(walking.length).toBeGreaterThan(10);
    for (let index = 1; index < walking.length; index += 1) {
      const a = walking[index - 1];
      const b = walking[index];
      if (a === undefined || b === undefined) continue;
      let turn = Math.abs(b.heading - a.heading) % (2 * Math.PI);
      if (turn > Math.PI) turn = 2 * Math.PI - turn;
      // At most 8 radians a second (a half turn in 0.4 s, from facing away): a walking turn,
      // never a snap.
      expect(turn).toBeLessThan(8 / 60);
      expect(b.clip).toBe('walk');
    }
    const clipStart = boardingFrame(plan, plan.walkSeconds, createBoardingFrame());
    expect(clipStart.heading).toBe(0);
    const arrived = boardingFrame(plan, plan.walkSeconds - 1e-6, createBoardingFrame());
    expect(Math.abs(arrived.heading)).toBeLessThan(1e-3);
    expect(arrived.x).toBeCloseTo(CAR.stand.x, 4);
    expect(arrived.z).toBeCloseTo(CAR.stand.z, 4);
  });

  it('keeps the root planted on the ground at the door through the clip: no float', () => {
    // The clip's own hip motion carries the body into the seat; the root never moves or rises.
    for (const frame of frames(plan)) {
      if (frame.time < plan.walkSeconds || frame.done) continue;
      expect(frame.clip).toBe('enter_vehicle');
      expect(frame.x).toBe(CAR.stand.x);
      expect(frame.z).toBe(CAR.stand.z);
      expect(frame.y).toBe(0);
      expect(frame.clipTime).toBeCloseTo(frame.time - plan.walkSeconds, 9);
    }
  });

  it('steps from a kerb onto the door ground, then settles once seated', () => {
    const kerb = planEnter(PICKUP, { x: 2.2, z: -1.6 }, 0, 0.12, 0.04);
    const frame = createBoardingFrame();
    expect(boardingFrame(kerb, 0, frame).y).toBeCloseTo(0.12, 9);
    expect(boardingFrame(kerb, kerb.walkSeconds, frame).y).toBeCloseTo(0.04, 9);
    const atSeat = kerb.walkSeconds + ENTER_KEYS.seated * ENTER_CLIP_SECONDS;
    expect(boardingFrame(kerb, atSeat - 0.2, frame).y).toBeCloseTo(0.04, 9);
    expect(boardingFrame(kerb, atSeat, frame).y).toBeCloseTo(0, 9);
  });

  it('opens the door and shuts it on the clip keys', () => {
    const at = (share: number) =>
      boardingFrame(plan, plan.walkSeconds + share * plan.clipSeconds, createBoardingFrame());
    expect(at(0).door).toBe(0);
    expect(at(ENTER_KEYS.doorOpen[1]).door).toBeCloseTo(1, 6);
    expect(at(ENTER_KEYS.seated).door).toBeCloseTo(1, 6);
    expect(at(ENTER_KEYS.doorClose[1]).door).toBeCloseTo(0, 6);
  });

  it('ends seated at the wheel with the door shut, where the clip ended', () => {
    const frame = boardingFrame(plan, plan.seconds + 1, createBoardingFrame());
    expect(frame.done).toBe(true);
    expect(frame.clip).toBe('drive');
    expect(frame.door).toBe(0);
    expect(frame.visible).toBe(true);
    const seat = seatOf(CAR);
    // The clip moved the hip to the seat: the same place.
    const offset = CLIP_SEAT_FROM_STAND.enter_vehicle;
    expect(frame.x).toBeCloseTo(CAR.stand.x - offset.across, 9);
    expect(frame.z).toBeCloseTo(CAR.stand.z + offset.forward, 9);
    expect(frame.y).toBeCloseTo(seat.y - SEATED_HIP_HEIGHT, 9);
  });

  it('is called off by a fresh movement key before the hip goes in, never after', () => {
    expect(inputEnds(plan, plan.walkSeconds / 2, FORWARD, true)).toBe(true);
    expect(inputEnds(plan, plan.walkSeconds + ENTER_BAIL_SECONDS - 0.01, FORWARD, true)).toBe(true);
    expect(inputEnds(plan, plan.walkSeconds + ENTER_BAIL_SECONDS + 0.01, FORWARD, true)).toBe(
      false,
    );
    // A key held since the press of E is not a new wish.
    expect(inputEnds(plan, 0.1, FORWARD, false)).toBe(false);
    expect(inputEnds(plan, 0.1, STILL, true)).toBe(false);
  });

  it('hides the figure at the door of a closed cab', () => {
    const crane = planEnter(CAB_LAYOUTS[4], { x: 3, z: 3.05 }, 0);
    expect(boardingFrame(crane, crane.seconds + 1, createBoardingFrame()).visible).toBe(false);
  });
});

describe('getting out of the driver door', () => {
  const plan = planExit(PICKUP);

  it('gives control back within a second, and at once on a movement key once standing', () => {
    expect(plan.seconds).toBeLessThanOrEqual(1);
    expect(plan.seconds).toBe(EXIT_CLIP_SECONDS);
    const control = exitControlSeconds(EXIT_CLIP_SECONDS);
    expect(plan.inputSeconds).toBe(control);
    expect(control).toBeCloseTo(0.62, 2);
    expect(inputEnds(plan, control - 0.05, FORWARD, false)).toBe(false);
    expect(inputEnds(plan, control, FORWARD, false)).toBe(true);
    expect(inputEnds(plan, control + 0.1, STILL, true)).toBe(false);
  });

  it('plays one clip at the door: the root stands at the door, never walks anywhere', () => {
    for (const frame of frames(plan)) {
      expect(frame.x).toBe(PICKUP.stand.x);
      expect(frame.z).toBe(PICKUP.stand.z);
      expect(frame.y).toBe(0);
      expect(frame.mirrored).toBe(false);
      expect(frame.groundSpeed).toBe(0);
      if (!frame.done) expect(frame.clip).toBe('exit_pickup');
    }
    const end = boardingFrame(plan, plan.seconds, createBoardingFrame());
    expect(end.done).toBe(true);
    expect(end.clip).toBe('idle');
    expect(end.door).toBe(0);
  });

  it('opens the door, then pushes it shut behind', () => {
    const at = (share: number) =>
      boardingFrame(plan, share * EXIT_CLIP_SECONDS, createBoardingFrame());
    expect(at(0).door).toBe(0);
    expect(at(EXIT_KEYS.doorOpen[1]).door).toBeCloseTo(1, 6);
    expect(at(EXIT_KEYS.standing).door).toBeCloseTo(1, 6);
    expect(at(EXIT_KEYS.doorClose[1]).door).toBeCloseTo(0, 6);
  });

  it('starts from the seated drive pose of the same place', () => {
    // The frame before the exit (seated) and the clip's first frame put the hip in the seat.
    const seated = seatedFrame(PICKUP, createBoardingFrame());
    const first = boardingFrame(plan, 0, createBoardingFrame());
    expect(first.clipTime).toBe(0);
    const offset = CLIP_SEAT_FROM_STAND.exit_pickup;
    expect(seated.x + offset.across).toBeCloseTo(first.x, 9);
    expect(seated.z - offset.forward).toBeCloseTo(first.z, 9);
  });

  it('lands the feet on a kerb before they touch it', () => {
    const kerb = planExit(PICKUP, 'driver', undefined, 0.14);
    const frame = createBoardingFrame();
    expect(boardingFrame(kerb, 0, frame).y).toBe(0);
    expect(boardingFrame(kerb, EXIT_KEYS.footDown * EXIT_CLIP_SECONDS, frame).y).toBeCloseTo(
      0.14,
      9,
    );
  });

  it('puts the player at the door in the world, facing the way the vehicle faces', () => {
    const vehicle = { x: 4, z: -2, heading: 1.1 };
    const pose = exitPose(CAR, vehicle);
    const local = toVehicleFrame(vehicle, pose.x, pose.z);
    // The clip's stand point, moved clear of the hull (bug 39).
    const door = clearOfBody(CAR, CAR.stand);
    expect(local.x).toBeCloseTo(door.x, 6);
    expect(local.z).toBeCloseTo(door.z, 6);
    expect(door.x).toBeGreaterThan(CAR.stand.x);
    expect(pose.heading).toBe(vehicle.heading);
  });
});

describe('getting out when the driver side is blocked', () => {
  for (const layout of [CAR, PICKUP, TRUCK]) {
    const plan = planExit(layout, 'passenger');
    const seat = seatOf(layout);

    it(`slides over and gets out of the passenger door (seat ${seat.y} m)`, () => {
      expect(plan.seconds).toBeLessThanOrEqual(1.6);
      const all = frames(plan);
      const sliding = all.filter((frame) => frame.time < plan.shuffleSeconds);
      expect(sliding.length).toBeGreaterThan(5);
      for (const frame of sliding) {
        expect(frame.clip).toBe('shuffle_seat');
        expect(frame.mirrored).toBe(false);
        // Inside the cab, at seat height, never outside the body.
        expect(Math.abs(frame.x)).toBeLessThan(layout.halfWidth);
        expect(frame.y).toBeCloseTo(seat.y - SEATED_HIP_HEIGHT, 9);
      }
      const out = all.filter((frame) => frame.time >= plan.shuffleSeconds);
      for (const frame of out) {
        expect(frame.x).toBe(-layout.stand.x);
        expect(frame.z).toBe(layout.stand.z);
        expect(frame.mirrored).toBe(true);
        expect(frame.door).toBe(0);
        if (!frame.done) expect(frame.clip).toBe(layout.clips?.exit);
      }
      // The mirror flips at the hand over: no blend across it.
      expect(boardingFrame(plan, plan.shuffleSeconds, createBoardingFrame()).fade).toBe(0);
      const opened = boardingFrame(
        plan,
        plan.shuffleSeconds + EXIT_KEYS.doorOpen[1] * plan.clipSeconds,
        createBoardingFrame(),
      );
      expect(opened.passengerDoor).toBeCloseTo(1, 6);
      expect(plan.inputSeconds).toBeCloseTo(
        plan.shuffleSeconds + exitControlSeconds(plan.clipSeconds),
        9,
      );
    });
  }

  it('gets out unseen where no door leads out, standing at the spot', () => {
    const spot = { x: 0, z: -(PICKUP.halfLength + 0.6) };
    const plan = planExit(PICKUP, 'climb', spot, 0.1);
    expect(boardingFrame(plan, 0.1, createBoardingFrame()).visible).toBe(false);
    const end = boardingFrame(plan, plan.seconds, createBoardingFrame());
    expect(end.x).toBe(spot.x);
    expect(end.z).toBe(spot.z);
    expect(end.y).toBe(0.1);
    expect(inputEnds(plan, plan.seconds - 0.01, FORWARD, true)).toBe(false);
  });
});

describe('doors let go of', () => {
  it('swing shut on their own', () => {
    const frame = createBoardingFrame();
    frame.door = 0.8;
    releaseDoors(frame, 10);
    expect(doorRelease.driver).toBe(0.8);
    expect(releasedDoor(doorRelease.driver, 10)).toBeCloseTo(0.8, 9);
    const half = releasedDoor(doorRelease.driver, 10 + DOOR_SWING_SECONDS / 2);
    expect(half).toBeGreaterThan(0);
    expect(half).toBeLessThan(0.8);
    expect(releasedDoor(doorRelease.driver, 10 + DOOR_SWING_SECONDS)).toBe(0);
  });
});

describe('figure handoff', () => {
  it('hands the pose over once', () => {
    figureHandoff.clip = 'exit_vehicle';
    figureHandoff.time = 0.7;
    expect(takeFigureHandoff()).toEqual({ clip: 'exit_vehicle', time: 0.7 });
    expect(takeFigureHandoff()).toBeUndefined();
  });
});

describe('camera handoff', () => {
  it('hands a fresh view over once', () => {
    Object.assign(cameraHandoff, { at: 10, x: 1, y: 2, z: 3, lookX: 4, lookY: 5, lookZ: 6 });
    const position = { x: 0, y: 0, z: 0 };
    const look = { x: 0, y: 0, z: 0 };
    expect(takeCameraHandoff(10.2, position, look)).toBe(true);
    expect(position).toEqual({ x: 1, y: 2, z: 3 });
    expect(look).toEqual({ x: 4, y: 5, z: 6 });
    expect(takeCameraHandoff(10.2, position, look)).toBe(false);
  });

  it('ignores a stale view', () => {
    cameraHandoff.at = 1;
    expect(takeCameraHandoff(5, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 })).toBe(false);
  });
});
