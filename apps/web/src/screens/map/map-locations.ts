import { LAKE_IDS, type LakeId } from '@deeppull/game-data';
import { useSyncExternalStore } from 'react';

import { assetUrl, lakeLocation, locationAvailable, locationPath } from '../../assets/manifest.ts';
import {
  fishingStanceOf,
  parseLocation,
  type FramePoint,
} from '../../systems/locations/location-data.ts';
import type { Place } from '../../systems/world-layout.ts';

/**
 * The shipped layouts of the lake locations, as far as the maps need them: each lake's water
 * outline and fishing spot. Read once per visit from `/assets/locations/<slug>.json` (the same
 * files the world loads; the browser cache serves the second read). A lake whose layout is
 * missing or unreadable keeps the water square and spot of its site. Public scenery only.
 *
 * This module fetches the layouts itself rather than through `assets/loaders.ts`, which would
 * pull the engine into the bundle of the HUD.
 */

export interface MapLocations {
  /** Water outlines in each lake's frame. */
  readonly outlines: ReadonlyMap<LakeId, readonly FramePoint[]>;
  /** Where the angler stands at each lake. */
  readonly spots: ReadonlyMap<LakeId, Place>;
}

let current: MapLocations = { outlines: new Map(), spots: new Map() };
let started = false;
const listeners = new Set<() => void>();

function publish(lakeId: LakeId, outline: readonly FramePoint[], spot: Place | undefined): void {
  const outlines = new Map(current.outlines);
  outlines.set(lakeId, outline);
  const spots = new Map(current.spots);
  if (spot !== undefined) spots.set(lakeId, spot);
  current = { outlines, spots };
  for (const listener of listeners) listener();
}

function start(): void {
  if (started || typeof fetch !== 'function') return;
  started = true;
  for (const lakeId of LAKE_IDS) {
    const slug = lakeLocation(lakeId);
    if (!locationAvailable(slug)) continue;
    void fetch(assetUrl(locationPath(slug)))
      .then(async (response) => {
        if (!response.ok) return;
        const data = parseLocation(await response.json(), slug);
        const stance = fishingStanceOf(data);
        publish(
          lakeId,
          data.water.outline,
          stance === undefined ? undefined : { x: stance.x, z: stance.z },
        );
      })
      .catch(() => {
        // The map keeps the lake's square: the world shows its own fallback too.
      });
  }
}

function subscribe(listener: () => void): () => void {
  start();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function snapshot(): MapLocations {
  return current;
}

/** The lake layouts the maps know so far; loads them on first use. */
export function useMapLocations(): MapLocations {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
