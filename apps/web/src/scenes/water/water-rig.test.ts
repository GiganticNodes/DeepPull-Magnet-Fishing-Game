import { Entity, type CameraComponent } from 'playcanvas';
import { describe, expect, it } from 'vitest';

import { holdMaps, type Held } from './WaterRig.tsx';
import { showBand, type WaterEntry } from './water-surfaces.ts';

/** A camera component as the rig uses it: request counts and what they make true. */
function fakeCamera(canGrab = true) {
  const camera = {
    color: 0,
    depth: 0,
    requestSceneColorMap(enabled: boolean) {
      camera.color += enabled ? 1 : -1;
    },
    requestSceneDepthMap(enabled: boolean) {
      camera.depth += enabled ? 1 : -1;
    },
    get renderSceneColorMap() {
      return canGrab && camera.color > 0;
    },
    get renderSceneDepthMap() {
      return canGrab && camera.depth > 0;
    },
  };
  return camera;
}

const asCamera = (camera: ReturnType<typeof fakeCamera>) => camera as unknown as CameraComponent;
const held = (): Held => ({ cameras: new Set(), maps: false, time: 0, clock: 0 });

describe('the scene maps the rig holds', () => {
  it('asks the cameras that draw the water, once, and is ready when they hold both maps', () => {
    const state = held();
    const camera = fakeCamera();
    expect(holdMaps(state, [asCamera(camera)])).toBe(true);
    expect(holdMaps(state, [asCamera(camera)])).toBe(true);
    expect([camera.color, camera.depth]).toEqual([1, 1]);
  });

  it('lets go of a camera that no longer draws the water, a swapped or destroyed one too', () => {
    const state = held();
    const before = fakeCamera();
    const after = fakeCamera();
    holdMaps(state, [asCamera(before)]);
    expect(holdMaps(state, [asCamera(after)])).toBe(true);
    expect([before.color, before.depth]).toEqual([0, 0]);
    expect([after.color, after.depth]).toEqual([1, 1]);
    expect(holdMaps(state, [])).toBe(false);
    expect([after.color, after.depth]).toEqual([0, 0]);
  });

  it('is not ready without a camera, or while any camera that draws the water lacks a map', () => {
    expect(holdMaps(held(), [])).toBe(false);
    const state = held();
    expect(holdMaps(state, [asCamera(fakeCamera()), asCamera(fakeCamera(false))])).toBe(false);
  });
});

describe('the shore band switch', () => {
  it('turns a band off under a hidden location, so it does not show again with it', () => {
    // A scene root, enabled in the hierarchy as the application's root is.
    const root = new Entity('root');
    (root as unknown as { _enabledInHierarchy: boolean })._enabledInHierarchy = true;
    const location = new Entity('location');
    root.addChild(location);
    const band = new Entity('band');
    band.enabled = false;
    location.addChild(band);
    const entry = { band, bandShown: false } as unknown as WaterEntry;
    showBand(entry, true);
    expect(band.enabled).toBe(true);
    // The location goes out of sight, then the maps go: the band must be switched off itself.
    location.enabled = false;
    showBand(entry, false);
    location.enabled = true;
    expect(band.enabled).toBe(false);
  });
});
