import { beforeEach, describe, expect, it } from 'vitest';

import type { SolidGeometry } from '../../systems/collision/solid-shapes.ts';
import {
  STAFFED_BUILDINGS,
  counterStandHeight,
  standHeightsOn,
  useTownFooting,
} from './town-footing.ts';
import { COUNTER_SPOTS } from './town-layout.ts';

/** A flat slab `height` high under a building's whole front, two triangles. */
function slab(height: number): SolidGeometry {
  return {
    positions: [-20, height, -20, 20, height, -20, 20, height, 20, -20, height, 20],
    indices: [0, 2, 1, 0, 3, 2],
  };
}

describe('the footing of the people of Town', () => {
  beforeEach(() => {
    useTownFooting.setState({ heights: {} });
  });

  it('stands a person on the surface of its building under its feet', () => {
    const attendant = COUNTER_SPOTS.find((spot) => spot.character === 'fuelAttendant');
    if (attendant === undefined) throw new Error('attendant');
    expect(counterStandHeight(attendant, slab(0.28))).toBeCloseTo(0.28);
    // A roof overhead is no footing.
    expect(counterStandHeight(attendant, slab(4.5))).toBe(0);
  });

  it('measures only the people of the building given', () => {
    expect(standHeightsOn('fuel-station', slab(0.28))).toEqual({ fuelAttendant: 0.28 });
    expect(standHeightsOn('house-1', slab(0.28))).toEqual({});
    expect(STAFFED_BUILDINGS).toHaveLength(COUNTER_SPOTS.length);
  });

  it('keeps the heights per building and puts its people back on the ground when it goes', () => {
    const { setBuilding } = useTownFooting.getState();
    setBuilding('fuel-station', { fuelAttendant: 0.28 });
    setBuilding('museum', { curator: 0 });
    expect(useTownFooting.getState().heights).toEqual({ fuelAttendant: 0.28, curator: 0 });
    setBuilding('fuel-station', undefined);
    expect(useTownFooting.getState().heights).toEqual({ curator: 0 });
  });
});
