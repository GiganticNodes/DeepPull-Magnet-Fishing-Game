import { describe, expect, it } from 'vitest';

import { takeVehiclePlacement, requestVehiclePlacement } from '../driving/placement-request.ts';
import {
  cameraPlacement,
  isCameraPreset,
  mergePin,
  parseClock,
  presetOf,
  rainLevelOfStrength,
  vehicleKindOf,
  weatherPin,
} from './commands.ts';

describe('parseClock', () => {
  it('reads hh:mm, a bare hour, and a number of hours', () => {
    expect(parseClock('21:00')).toBe(21);
    expect(parseClock('6:30')).toBe(6.5);
    expect(parseClock(' 7 ')).toBe(7);
    expect(parseClock(13.25)).toBe(13.25);
    expect(parseClock('24:00')).toBe(24);
  });

  it('refuses anything else', () => {
    for (const bad of ['25:00', '12:60', 'noon', '', '-1', '24:30']) {
      expect(parseClock(bad)).toBeUndefined();
    }
    expect(parseClock(Number.NaN)).toBeUndefined();
    expect(parseClock(-2)).toBeUndefined();
  });
});

describe('weatherPin', () => {
  it('pins a weather, and rain at a level', () => {
    expect(weatherPin('clear')).toEqual({ weather: 'clear' });
    expect(weatherPin('overcast', 'heavy')).toEqual({ weather: 'overcast' });
    expect(weatherPin('rain')).toEqual({ weather: 'rain', rain: 'rain' });
    expect(weatherPin('rain', 'heavy')).toEqual({ weather: 'rain', rain: 'heavy' });
    expect(weatherPin('drizzle')).toEqual({ weather: 'rain', rain: 'drizzle' });
    expect(weatherPin('heavy')).toEqual({ weather: 'rain', rain: 'heavy' });
  });

  it('takes a strength from 0 to 1 as the nearest level', () => {
    expect(weatherPin('rain', 1)).toEqual({ weather: 'rain', rain: rainLevelOfStrength(1) });
    expect(rainLevelOfStrength(1)).toBe('heavy');
    expect(rainLevelOfStrength(0)).toBe('drizzle');
    expect(weatherPin('rain', 7)).toEqual({ weather: 'rain', rain: 'heavy' });
  });

  it('gives the weather back to the clock with auto or nothing', () => {
    expect(weatherPin('auto')).toEqual({});
    expect(weatherPin()).toEqual({});
  });

  it('refuses unknown kinds and levels', () => {
    expect(() => weatherPin('snow')).toThrow(RangeError);
    expect(() => weatherPin('rain', 'monsoon')).toThrow(RangeError);
  });
});

describe('mergePin', () => {
  it('keeps the parts a change leaves out and drops the parts it clears', () => {
    const night = mergePin({}, { hour: 21 });
    const wet = mergePin(night, { weather: 'rain', rain: 'heavy' });
    expect(wet).toEqual({ hour: 21, weather: 'rain', rain: 'heavy' });
    expect(mergePin(wet, { hour: undefined })).toEqual({ weather: 'rain', rain: 'heavy' });
    expect(mergePin(wet, { weather: 'clear' })).toEqual({ hour: 21, weather: 'clear' });
    expect(mergePin(wet, { weather: undefined, rain: undefined })).toEqual({ hour: 21 });
  });
});

describe('presets and vehicles', () => {
  it('reads the render presets', () => {
    expect(presetOf('high')).toBe('high');
    expect(presetOf('ultra')).toBeUndefined();
  });

  it('reads vehicle kinds and class numbers', () => {
    expect(vehicleKindOf(undefined)).toBe('own');
    expect(vehicleKindOf('Pickup')).toBe(2);
    expect(vehicleKindOf('crane')).toBe(4);
    expect(vehicleKindOf(3)).toBe(3);
    expect(() => vehicleKindOf('boat')).toThrow(RangeError);
    expect(() => vehicleKindOf(5)).toThrow(RangeError);
  });

  it('hands a vehicle placement to the next step once', () => {
    const pose = { x: 1, y: 2, z: 3, heading: 0, pitch: 0 };
    requestVehiclePlacement(pose);
    expect(takeVehiclePlacement()).toBe(pose);
    expect(takeVehiclePlacement()).toBeUndefined();
  });
});

describe('cameraPlacement', () => {
  const subject = { x: 10, y: 2, z: 20, heading: 0 };

  it('leaves the view to the game for the game preset', () => {
    expect(cameraPlacement('game', subject)).toBeUndefined();
    expect(isCameraPreset('front')).toBe(true);
    expect(isCameraPreset('drone')).toBe(false);
  });

  it('puts the camera behind, in front, beside, and above the subject', () => {
    // Heading 0 faces +Z; the right hand is -X.
    expect(cameraPlacement('behind', subject)?.position).toEqual({ x: 10, y: 4.4, z: 14 });
    expect(cameraPlacement('front', subject)?.position.z).toBeCloseTo(25.5);
    expect(cameraPlacement('side', subject)?.position.x).toBeCloseTo(4.5);
    const overhead = cameraPlacement('overhead', subject);
    expect(overhead?.position.y).toBe(37);
    expect(overhead?.look).toEqual({ x: 10, y: 2, z: 20 });
  });

  it('turns with the subject', () => {
    const turned = cameraPlacement('front', { ...subject, heading: Math.PI / 2 });
    expect(turned?.position.x).toBeCloseTo(15.5);
    expect(turned?.position.z).toBeCloseTo(20);
  });
});
