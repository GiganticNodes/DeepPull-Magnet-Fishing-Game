import { LAKE_IDS, LOCATION_SLUGS, type LocationSlug } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { lakeLocation } from '../../assets/manifest.ts';
import { QUALITIES, QUALITY_PRESETS } from '../quality.ts';
import { lakeSite, type Place } from '../world-layout.ts';
import { frameOfSlug } from './location-data.ts';
import {
  DRAW_MARGIN_METERS,
  locationVisible,
  shouldStreamIn,
  streamInDistance,
} from './location-streaming.ts';

const TOWN: Place = { x: 0, z: 0 };

function inReach(camera: Place, loadRadius: number): LocationSlug[] {
  return LOCATION_SLUGS.filter((slug) =>
    shouldStreamIn(camera, frameOfSlug(slug).origin, loadRadius),
  );
}

describe('location streaming', () => {
  it('loads a location once the camera comes within the load radius of its area', () => {
    const { loadRadius } = QUALITY_PRESETS.medium;
    expect(streamInDistance(loadRadius)).toBe(loadRadius + 75 + 60);
    const center = frameOfSlug('forest-lake').origin;
    const near = { x: center.x + streamInDistance(loadRadius) - 1, z: center.z };
    const far = { x: center.x + streamInDistance(loadRadius) + 1, z: center.z };
    expect(shouldStreamIn(near, center, loadRadius)).toBe(true);
    expect(shouldStreamIn(far, center, loadRadius)).toBe(false);
  });

  it('keeps the lakes out of Town: there only the creek under the near bridge loads', () => {
    expect(inReach(TOWN, QUALITY_PRESETS.low.loadRadius)).toEqual(['bridge-creek']);
    expect(inReach(TOWN, QUALITY_PRESETS.medium.loadRadius)).toEqual(['bridge-creek']);
    // On high the wider view reaches Village Pond, 773 m away; never the far lakes.
    expect(inReach(TOWN, QUALITY_PRESETS.high.loadRadius)).toEqual([
      'village-pond',
      'bridge-creek',
    ]);
  });

  it('loads every lake by the time the player stands at its landing, on every preset', () => {
    for (const quality of QUALITIES) {
      const { loadRadius } = QUALITY_PRESETS[quality];
      for (const lakeId of LAKE_IDS) {
        const reach = inReach(lakeSite(lakeId).landing, loadRadius);
        expect(reach, `${quality} lake ${lakeId}`).toContain(lakeLocation(lakeId));
        // At most one other location rides along: never the whole map at once.
        expect(reach.length, `${quality} lake ${lakeId}`).toBeLessThanOrEqual(2);
      }
    }
  });

  it('draws a loaded location only within the load radius of its area and a margin', () => {
    const { loadRadius } = QUALITY_PRESETS.medium;
    const pond = frameOfSlug('village-pond').origin;
    expect(locationVisible(lakeSite(1).landing, pond, loadRadius)).toBe(true);
    // From Quarry Lake, 2.4 km away, the loaded pond stays in memory but is not drawn.
    expect(locationVisible(lakeSite(4).landing, pond, loadRadius)).toBe(false);
    const edge = loadRadius + 75 + DRAW_MARGIN_METERS;
    expect(locationVisible({ x: pond.x + edge - 1, z: pond.z }, pond, loadRadius)).toBe(true);
    expect(locationVisible({ x: pond.x + edge + 1, z: pond.z }, pond, loadRadius)).toBe(false);
    // Drawn from farther than it loads, so a location never pops in at the fog.
    expect(edge).toBeGreaterThan(streamInDistance(loadRadius));
  });
});
