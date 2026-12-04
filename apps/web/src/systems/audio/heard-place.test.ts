import { describe, expect, it } from 'vitest';

import { placeOf, pointAlong } from '../world-layout.ts';
import { heardArea } from './heard-place.ts';

const AWAY = { present: false, x: 0, z: 0 };

describe('the place whose sounds play', () => {
  it('follows the walking player out of Town onto the road and into a lake area', () => {
    const road = pointAlong(1, 300);
    expect(heardArea(0, 'onFoot', { present: true, x: 5, z: 5 }, AWAY)).toBe(0);
    expect(heardArea(0, 'onFoot', { present: true, ...road }, AWAY)).toBe('road');
    expect(heardArea(0, 'onFoot', { present: true, ...placeOf(2) }, AWAY)).toBe(2);
  });

  it('follows the vehicle at the wheel, whatever the chain says', () => {
    const vehicle = { present: true, ...placeOf(3) };
    expect(heardArea('road', 'driving', { present: true, x: 0, z: 0 }, vehicle)).toBe(3);
    expect(heardArea(0, 'driving', AWAY, { present: true, ...pointAlong(4, 500) })).toBe('road');
  });

  it("keeps the chain's place while nothing is in the world", () => {
    expect(heardArea(4, 'onFoot', AWAY, AWAY)).toBe(4);
    expect(heardArea('road', 'driving', AWAY, AWAY)).toBe('road');
  });
});
