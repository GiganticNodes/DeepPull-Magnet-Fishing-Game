import { describe, expect, it } from 'vitest';

import { seededRandom } from '../../entities/animals/habitats.ts';
import { modelSlotOf } from '../../assets/manifest.ts';
import { TRAFFIC_MODELS } from './car-models.ts';
import { CAR_SEATS, wheelGrips } from './car-seats.ts';
import {
  DRIVER_MODELS,
  HANDS_UNDER_SHOULDERS,
  HEAD_CLEARANCE,
  LAP_WRISTS,
  MAX_HIP_LIFT,
  MAX_SEAT_SLIDE,
  MIN_FIT_SCALE,
  OCCUPANT_MODELS,
  OCCUPANT_NEAR_METERS,
  OCCUPANT_RADIUS,
  PASSENGER_CHANCE,
  fitScale,
  occupantLevel,
  pickOccupants,
  seatFit,
  seatReach,
  seatSlide,
} from './occupants.ts';

describe('who rides in the traffic', () => {
  it('uses character models only, never the player', () => {
    for (const model of OCCUPANT_MODELS) {
      expect(modelSlotOf(model).group).toBe('characters');
    }
    expect(OCCUPANT_MODELS).not.toContain('player');
  });

  it('lets every adult drive and never the kid', () => {
    expect(DRIVER_MODELS).not.toContain('kid');
    const random = seededRandom(7);
    const drivers = new Set<string>();
    for (let draw = 0; draw < 2_000; draw += 1) {
      const { driver } = pickOccupants(random, 'ambient-car-1');
      expect(driver).not.toBe('kid');
      drivers.add(driver);
    }
    expect([...drivers].sort()).toEqual([...DRIVER_MODELS].sort());
  });

  it.each(TRAFFIC_MODELS)('carries a passenger in %s as often as its chance', (car) => {
    const random = seededRandom(11);
    let passengers = 0;
    let kids = 0;
    const draws = 4_000;
    for (let draw = 0; draw < draws; draw += 1) {
      const { driver, passenger } = pickOccupants(random, car);
      if (passenger === undefined) continue;
      passengers += 1;
      if (passenger === 'kid') kids += 1;
      expect(passenger).not.toBe(driver);
    }
    expect(passengers / draws).toBeCloseTo(PASSENGER_CHANCE[car], 1);
    // The kid rides along now and then.
    expect(kids).toBeGreaterThan(0);
  });

  it('picks the same people from the same seed', () => {
    const a = seededRandom(3);
    const b = seededRandom(3);
    for (let draw = 0; draw < 50; draw += 1) {
      expect(pickOccupants(a, 'ambient-car-3')).toEqual(pickOccupants(b, 'ambient-car-3'));
    }
  });
});

describe('distance culling', () => {
  it('draws people only within the radius of the quality', () => {
    for (const quality of ['low', 'medium', 'high'] as const) {
      const radius = OCCUPANT_RADIUS[quality];
      expect(occupantLevel(radius - 0.5, radius - 0.5, quality)).toBe(1);
      expect(occupantLevel(radius + 0.5, radius + 0.5, quality)).toBeUndefined();
    }
    expect(OCCUPANT_RADIUS.low).toBeLessThan(OCCUPANT_RADIUS.medium);
    expect(OCCUPANT_RADIUS.medium).toBeLessThan(OCCUPANT_RADIUS.high);
  });

  it('draws the finer level up close and the coarser one past it', () => {
    expect(occupantLevel(OCCUPANT_NEAR_METERS - 1, 5, 'medium')).toBe(0);
    expect(occupantLevel(OCCUPANT_NEAR_METERS + 1, 5, 'medium')).toBe(1);
  });

  it('skips cars behind the camera, but not one beside it', () => {
    expect(occupantLevel(8, -6, 'high')).toBeUndefined();
    expect(occupantLevel(4, -2, 'high')).toBe(0);
  });
});

describe('fitting people into a seat', () => {
  it('keeps a head that fits at full size and shrinks one that does not, within limits', () => {
    expect(fitScale(0.7, 0.9)).toBe(1);
    expect(fitScale(0.8, 0.7 + HEAD_CLEARANCE)).toBeCloseTo(0.7 / 0.8, 9);
    expect(fitScale(1.2, 0.5)).toBe(MIN_FIT_SCALE);
  });

  it.each(TRAFFIC_MODELS)('keeps every head under the roof of %s', (car) => {
    const seats = CAR_SEATS[car];
    for (const crown of [0.62, 0.7, 0.78]) {
      for (const shoulder of [0.3, 0.38, 0.46]) {
        const { lift, scale } = seatFit(seats, { crown, shoulder });
        expect(lift).toBeGreaterThanOrEqual(0);
        expect(lift).toBeLessThanOrEqual(MAX_HIP_LIFT);
        const head = seats.driver.y + lift + crown * scale;
        if (scale > MIN_FIT_SCALE) {
          expect(head).toBeLessThanOrEqual(seats.roof - HEAD_CLEARANCE + 1e-9);
        }
      }
    }
  });

  it('sits a short driver up toward the wheel, as far as the roof allows', () => {
    // The van's high cab leaves room: the shoulders come up level with the grips.
    const van = CAR_SEATS['ambient-car-2'];
    const body = { crown: 0.72, shoulder: 0.39 };
    const { lift } = seatFit(van, body);
    expect(lift).toBeGreaterThan(0);
    const [grip] = wheelGrips(van.wheel);
    expect(van.driver.y + lift + body.shoulder).toBeCloseTo(grip.y + HANDS_UNDER_SHOULDERS, 9);
    // The sedan's roof keeps a tall one down.
    expect(seatFit(CAR_SEATS['ambient-car-1'], { crown: 0.74, shoulder: 0.44 }).lift).toBe(0);
  });

  it('reaches a driver for the grips and a passenger for the lap', () => {
    const body = { crown: 0.7, shoulder: 0.4 };
    for (const car of TRAFFIC_MODELS) {
      const seats = CAR_SEATS[car];
      const { lift, scale } = seatFit(seats, body);
      const reach = seatReach(car, 'driver', body);
      expect(reach.grip).toBe(true);
      const grips = wheelGrips(seats.wheel);
      for (const [index, target] of reach.targets.entries()) {
        const grip = grips[index];
        if (grip === undefined) throw new Error('No grip.');
        // Back in the car's frame, the target is the grip.
        expect(seats.driver.x + target.x * scale).toBeCloseTo(grip.x, 9);
        expect(seats.driver.y + lift + target.y * scale).toBeCloseTo(grip.y, 9);
        expect(seats.driver.z + target.z * scale).toBeCloseTo(grip.z, 9);
      }
      expect(seatReach(car, 'passenger', body)).toEqual({ targets: LAP_WRISTS, grip: false });
    }
  });
});

describe('the seat of a short armed driver', () => {
  it('slides forward by the shortfall of the hands, within its travel', () => {
    expect(seatSlide(0)).toBe(0);
    expect(seatSlide(0.004)).toBe(0);
    expect(seatSlide(Number.NaN)).toBe(0);
    expect(seatSlide(0.03)).toBeCloseTo(0.03, 6);
    expect(seatSlide(0.5)).toBe(MAX_SEAT_SLIDE);
  });
});
