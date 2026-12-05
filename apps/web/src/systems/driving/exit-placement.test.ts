import { describe, expect, it } from 'vitest';

import { CAB_LAYOUTS, clearOfBody, toVehicleFrame, toWorld } from './boarding.ts';
import {
  MAX_SAMPLE_RISE,
  exitCandidates,
  placeExit,
  type ExitGround,
  type ExitProbe,
  type ExitVehicle,
} from './exit-placement.ts';

/** A box of the test world, axis aligned, with its top and bottom heights. */
interface Box {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly bottom: number;
  readonly top: number;
  readonly wet?: boolean;
  /** True for the vehicle's own body: the ground rays and the overlap test leave it out. */
  readonly vehicle?: boolean;
}

const CAPSULE_RADIUS = 0.3;
const CAPSULE_HEIGHT = 1.8;

/**
 * A test world: a ground height function (with its wet parts) and boxes standing on it. A ray
 * from `top` down meets the highest surface at or under `top`; one that starts inside a box
 * meets it at once, as Rapier's solid rays do.
 */
function world(
  groundAt: (x: number, z: number) => ExitGround | undefined,
  boxes: readonly Box[] = [],
): ExitProbe {
  const inside = (box: Box, x: number, z: number): boolean =>
    x >= box.minX && x <= box.maxX && z >= box.minZ && z <= box.maxZ;
  const highest = (
    x: number,
    z: number,
    top: number,
    pick: (box: Box) => boolean,
  ): ExitGround | undefined => {
    let best: ExitGround | undefined;
    for (const box of boxes) {
      if (!pick(box) || !inside(box, x, z) || box.bottom > top) continue;
      const y = Math.min(top, box.top);
      if (best === undefined || y > best.y) best = { y, wet: box.wet ?? false };
    }
    return best;
  };
  return {
    ground(x, z, top) {
      const box = highest(x, z, top, (candidate) => candidate.vehicle !== true);
      const ground = groundAt(x, z);
      const under = ground !== undefined && ground.y <= top ? ground : undefined;
      if (box === undefined) return under;
      if (under === undefined) return box;
      return box.y >= under.y ? box : under;
    },
    vehicleTop(x, z, top) {
      return highest(x, z, top, (candidate) => candidate.vehicle === true)?.y;
    },
    crosses(from, to) {
      const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.z - from.z) / 0.02));
      for (let index = 0; index <= steps; index += 1) {
        const share = index / steps;
        const x = from.x + (to.x - from.x) * share;
        const y = from.y + (to.y - from.y) * share;
        const z = from.z + (to.z - from.z) * share;
        const hit = boxes.some(
          (box) => box.vehicle !== true && inside(box, x, z) && y >= box.bottom && y <= box.top,
        );
        if (hit) return true;
      }
      return false;
    },
    blocked(x, y, z) {
      return boxes.some(
        (box) =>
          box.vehicle !== true &&
          x + CAPSULE_RADIUS > box.minX &&
          x - CAPSULE_RADIUS < box.maxX &&
          z + CAPSULE_RADIUS > box.minZ &&
          z - CAPSULE_RADIUS < box.maxZ &&
          y + 0.2 < box.top &&
          y + CAPSULE_HEIGHT > box.bottom,
      );
    },
  };
}

const CAR = CAB_LAYOUTS[1];
/** The car's driver door spot: its clip's stand point, clear of the hull (bug 39). */
const DOOR = clearOfBody(CAR, CAR.stand);
const flat = (): ExitGround => ({ y: 0, wet: false });

function car(x: number, z: number, heading = 0, y = 0, upright = 1): ExitVehicle {
  return { x, y, z, heading, upright };
}

/** The car's own body on a ground at `ground`, as a box (heading 0 only). */
function carBody(vehicle: ExitVehicle, ground: number): Box {
  return {
    minX: vehicle.x - CAR.halfWidth,
    maxX: vehicle.x + CAR.halfWidth,
    minZ: vehicle.z - CAR.halfLength,
    maxZ: vehicle.z + CAR.halfLength,
    bottom: ground + 0.2,
    top: ground + 1.5,
    vehicle: true,
  };
}

describe('the way out of the vehicle', () => {
  it('stands beside the driver door of the vehicle as it stands now, on flat road', () => {
    const vehicle = car(70.9, -376.2, 0.7);
    const spot = placeExit(CAR, vehicle, world(flat));
    const door = toWorld(vehicle, DOOR.x, DOOR.z);
    expect(spot.side).toBe('driver');
    expect(spot.x).toBeCloseTo(door.x, 9);
    expect(spot.z).toBeCloseTo(door.z, 9);
    expect(spot.y).toBe(0);
    expect(spot.heading).toBe(0.7);
    // Beside the door: never farther from the car than its own length.
    expect(Math.hypot(spot.x - vehicle.x, spot.z - vehicle.z)).toBeLessThan(2);
  });

  describe('on a bridge deck over a creek', () => {
    // The deck runs along z, 7 m wide, 1.27 m over banks at 0 and a creek bed under water,
    // with a railing 1 m high along each edge.
    const DECK = 1.27;
    const creek = (_x: number, z: number): ExitGround =>
      Math.abs(z) < 3 ? { y: -0.9, wet: true } : { y: 0, wet: false };
    const deck: Box = { minX: -3.5, maxX: 3.5, minZ: -20, maxZ: 20, bottom: 0.9, top: DECK };
    const railLeft: Box = { minX: 3.5, maxX: 3.7, minZ: -20, maxZ: 20, bottom: DECK, top: 2.27 };
    const railRight: Box = {
      minX: -3.7,
      maxX: -3.5,
      minZ: -20,
      maxZ: 20,
      bottom: DECK,
      top: 2.27,
    };
    const bridge = (vehicle: ExitVehicle): ExitProbe =>
      world(creek, [deck, railLeft, railRight, carBody(vehicle, DECK)]);

    it('stands on the deck beside the driver door, not under the bridge', () => {
      const vehicle = car(1.5, 0, 0, DECK);
      const spot = placeExit(CAR, vehicle, bridge(vehicle));
      expect(spot.side).toBe('driver');
      expect(spot.y).toBeCloseTo(DECK, 9);
      expect(spot.x).toBeCloseTo(1.5 + DOOR.x, 9);
    });

    it('gets out on the passenger side when the car stands against the railing', () => {
      // The driver door is 0.3 m from the railing: no room for the player there.
      const vehicle = car(2.2, 0, 0, DECK);
      const spot = placeExit(CAR, vehicle, bridge(vehicle));
      expect(spot.side).toBe('passenger');
      expect(spot.y).toBeCloseTo(DECK, 9);
      expect(spot.x).toBeCloseTo(2.2 - DOOR.x, 9);
    });

    it('gets out behind on a narrow truss bridge, under its beams, never onto the roof', () => {
      // The old bridge of Bridge Creek: a deck 2.1 m wide between trusses 3 m high, with cross
      // beams overhead. The car just fits: its sides are closed, the deck runs on behind it.
      const narrow: Box = { minX: -1.05, maxX: 1.05, minZ: -20, maxZ: 20, bottom: 0.9, top: DECK };
      const trusses: Box[] = [1, -1].map((side) => ({
        minX: side > 0 ? 1.05 : -1.25,
        maxX: side > 0 ? 1.25 : -1.05,
        minZ: -20,
        maxZ: 20,
        bottom: DECK,
        top: DECK + 3,
      }));
      const beams: Box[] = [-1.3, 0, 1.3].map((z) => ({
        minX: -1.25,
        maxX: 1.25,
        minZ: z - 0.1,
        maxZ: z + 0.1,
        bottom: DECK + 2.4,
        top: DECK + 2.5,
      }));
      const vehicle = car(0, 0, 0, DECK);
      const probe = world(creek, [narrow, ...trusses, ...beams, carBody(vehicle, DECK)]);
      const spot = placeExit(CAR, vehicle, probe);
      expect(spot.side).toBe('behind');
      expect(spot.y).toBeCloseTo(DECK, 9);
      expect(spot.z).toBeCloseTo(-(CAR.halfLength + 0.6), 9);
    });

    it('never steps off the edge of a deck without a railing', () => {
      const vehicle = car(2.6, 0, 0, DECK);
      const spot = placeExit(CAR, vehicle, world(creek, [deck, carBody(vehicle, DECK)]));
      expect(spot.side).toBe('passenger');
      expect(spot.y).toBeCloseTo(DECK, 9);
    });
  });

  it('stands on a slope at the height of the slope beside the door', () => {
    // A 22 degree side slope, rising to the car's left.
    const slope = (x: number): ExitGround => ({ y: 0.4 * x, wet: false });
    const vehicle = car(0, 0, 0, 0);
    const spot = placeExit(
      CAR,
      vehicle,
      world((x) => slope(x)),
    );
    expect(spot.side).toBe('driver');
    expect(spot.y).toBeCloseTo(0.4 * DOOR.x, 9);
  });

  it('refuses a slope too steep to stand on and takes the other side', () => {
    // Flat to the right, a cliff face rising to the left of the car.
    const cliff = (x: number): ExitGround => ({ y: x > 0.9 ? (x - 0.9) * 4 : 0, wet: false });
    const spot = placeExit(
      CAR,
      car(0, 0),
      world((x) => cliff(x)),
    );
    expect(spot.side).toBe('passenger');
    expect(spot.y).toBe(0);
  });

  it('refuses a drop beside the door and takes the other side', () => {
    const ledge = (x: number): ExitGround => ({ y: x > 1 ? -3 : 0, wet: false });
    const spot = placeExit(
      CAR,
      car(0, 0),
      world((x) => ledge(x)),
    );
    expect(spot.side).toBe('passenger');
    expect(spot.y).toBe(0);
  });

  it('gets out on the passenger side when a tree or a wall closes the driver side', () => {
    const trunk: Box = { minX: 1.1, maxX: 1.5, minZ: -0.7, maxZ: -0.3, bottom: 0, top: 6 };
    const spot = placeExit(CAR, car(0, 0), world(flat, [trunk]));
    expect(spot.side).toBe('passenger');
    expect(spot.x).toBeCloseTo(-DOOR.x, 9);
  });

  it('never gets out into the water beside a shore', () => {
    const shore = (x: number): ExitGround => (x > 0.9 ? { y: -0.8, wet: true } : flat());
    const spot = placeExit(
      CAR,
      car(0, 0),
      world((x) => shore(x)),
    );
    expect(spot.side).toBe('passenger');
    expect(spot.y).toBe(0);
  });

  it('gets out into the water beside the driver door when the car stands in a lake', () => {
    const lake = (): ExitGround => ({ y: -1.2, wet: true });
    const spot = placeExit(CAR, car(0, 0, 0, -1.2), world(lake));
    expect(spot.side).toBe('driver');
    expect(spot.inWater).toBe(true);
    expect(spot.y).toBeCloseTo(-1.2, 9);
    expect(spot.x).toBeCloseTo(DOOR.x, 9);
  });

  it('gets out into the water down a drop off a shelf, never onto the roof', () => {
    const shelf = (x: number): ExitGround => ({ y: x > 0.9 ? -2.5 : -0.6, wet: true });
    const spot = placeExit(CAR, car(0, 0, 0, -0.6), world(shelf));
    expect(spot.side).toBe('driver');
    expect(spot.inWater).toBe(true);
    expect(spot.y).toBeCloseTo(-2.5, 9);
  });

  it('never marks a dry way out as in the water', () => {
    expect(placeExit(CAR, car(0, 0), world(flat)).inWater).toBeUndefined();
  });

  it('gets out behind, then in front, when both sides are closed', () => {
    const walls: Box[] = [
      { minX: 0.95, maxX: 2, minZ: -10, maxZ: 10, bottom: 0, top: 3 },
      { minX: -2, maxX: -0.95, minZ: -10, maxZ: 10, bottom: 0, top: 3 },
    ];
    const behind = placeExit(CAR, car(0, 0), world(flat, walls));
    expect(behind.side).toBe('behind');
    expect(behind.z).toBeCloseTo(-(CAR.halfLength + 0.6), 9);
    const back: Box = { minX: -1, maxX: 1, minZ: -4, maxZ: -2.2, bottom: 0, top: 3 };
    const front = placeExit(CAR, car(0, 0), world(flat, [...walls, back]));
    expect(front.side).toBe('front');
  });

  it('climbs out onto the roof when every side is closed, never somewhere far', () => {
    const vehicle = car(10, 20, 0, 0);
    const box: Box[] = [
      { minX: 10.95, maxX: 12, minZ: 10, maxZ: 30, bottom: 0, top: 3 },
      { minX: 8, maxX: 9.05, minZ: 10, maxZ: 30, bottom: 0, top: 3 },
      { minX: 8, maxX: 12, minZ: 10, maxZ: 17.8, bottom: 0, top: 3 },
      { minX: 8, maxX: 12, minZ: 22.2, maxZ: 30, bottom: 0, top: 3 },
      carBody(vehicle, 0),
    ];
    const spot = placeExit(CAR, vehicle, world(flat, box));
    expect(spot.side).toBe('roof');
    expect(spot.x).toBe(10);
    expect(spot.z).toBe(20);
    expect(spot.y).toBeCloseTo(1.5, 9);
  });

  it('finds the driver door of a car on its roof on the other side of its heading', () => {
    expect(exitCandidates(CAR, -1)[0]).toMatchObject({ side: 'driver', x: -DOOR.x });
    const spot = placeExit(CAR, car(0, 0, 0, 0, -0.98), world(flat));
    expect(spot.side).toBe('driver');
    expect(spot.x).toBeCloseTo(-DOOR.x, 9);
  });

  it('places a stuck or tipped car the same way, from its pose now', () => {
    const vehicle = car(-40, 12, Math.PI / 2, 0.3, 0.1);
    const spot = placeExit(CAR, vehicle, world(flat));
    const door = toWorld(vehicle, DOOR.x, DOOR.z);
    expect(spot.x).toBeCloseTo(door.x, 9);
    expect(spot.z).toBeCloseTo(door.z, 9);
  });

  it('lets a kerb pass but not a railing', () => {
    expect(MAX_SAMPLE_RISE).toBeGreaterThan(0.2);
    expect(MAX_SAMPLE_RISE).toBeLessThan(1);
  });
});

describe('a roadside verge (developer report: the door on the road side, a fence on the other)', () => {
  /**
   * The car parked on the grass verge along a road, in its own frame: the road ribbon 4 cm over
   * the grass from 0.95 m to the left of the car's middle (the driver's side), a wooden fence
   * 0.9 m to the right of its body (the passenger's side), and the house's paved drive under the
   * fence. Heading not along an axis, so a mix up of left and right in the world shows.
   */
  const ROAD_FROM = 0.95;
  const FENCE_AT = -(CAR.halfWidth + 0.9);
  function verge(vehicle: ExitVehicle): ExitProbe {
    return world((x, z) => {
      const local = toVehicleFrame(vehicle, x, z);
      if (local.x >= ROAD_FROM) return { y: 0.04, wet: false };
      // The fence as a wall of rails the walk cannot step onto.
      if (local.x <= FENCE_AT && local.x >= FENCE_AT - 0.12) return { y: 1.1, wet: false };
      return { y: 0, wet: false };
    });
  }

  for (const heading of [0, 0.7, 2.3, -1.11, Math.PI]) {
    it(`gets out on the driver's side, onto the road, at heading ${heading.toFixed(2)}`, () => {
      const vehicle = car(-244.3, 33.6, heading, 0.01);
      const spot = placeExit(CAR, vehicle, verge(vehicle));
      expect(spot.side).toBe('driver');
      const local = toVehicleFrame(vehicle, spot.x, spot.z);
      expect(local.x).toBeCloseTo(DOOR.x, 6);
      expect(local.z).toBeCloseTo(DOOR.z, 6);
      expect(spot.y).toBeCloseTo(0.04, 6);
    });
  }

  it('still gets out on the driver side with a street lamp a step ahead of the door', () => {
    const vehicle = car(10, 20);
    const door = toWorld(vehicle, DOOR.x, DOOR.z);
    // A lamp post beside the road, 1.2 m ahead of the door (heading 0: left is +x).
    const lamp: Box = {
      minX: door.x - 0.1,
      maxX: door.x + 0.1,
      minZ: door.z + 1.1,
      maxZ: door.z + 1.3,
      bottom: 0,
      top: 6,
    };
    const fence: Box = {
      minX: vehicle.x + FENCE_AT - 0.12,
      maxX: vehicle.x + FENCE_AT,
      minZ: vehicle.z - 10,
      maxZ: vehicle.z + 10,
      bottom: 0,
      top: 1.1,
    };
    const probe = world(
      (x) => ({ y: x - vehicle.x >= ROAD_FROM ? 0.04 : 0, wet: false }),
      [lamp, fence, carBody(vehicle, 0)],
    );
    expect(placeExit(CAR, vehicle, probe).side).toBe('driver');
  });

  it('takes the passenger side only when the fence stands on the driver side', () => {
    const vehicle = car(10, 20);
    // Heading 0: the driver's side is +x. The fence rails 0.2 m off the body on that side.
    const fence: Box = {
      minX: vehicle.x + CAR.halfWidth + 0.2,
      maxX: vehicle.x + CAR.halfWidth + 0.32,
      minZ: vehicle.z - 10,
      maxZ: vehicle.z + 10,
      bottom: 0,
      top: 1.1,
    };
    const probe = world(flat, [fence, carBody(vehicle, 0)]);
    expect(placeExit(CAR, vehicle, probe).side).toBe('passenger');
  });
});
