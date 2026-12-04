import { LOCATIONS } from '@deeppull/game-data';
import { useEffect } from 'react';

import {
  sameTarget,
  useNavigationStore,
  type GuideTarget,
  type Waypoint,
} from '../../state/navigation-store.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { areaAt, lakeSite, placeOf } from '../world-layout.ts';
import type { Trip } from '../world-sync.ts';
import {
  REROUTE_SECONDS,
  createProgress,
  hasArrived,
  isOffRoute,
  routeProgress,
} from './guidance.ts';
import { createFix, readFix } from './navigator.ts';
import { findRoute, worldRoadGraph } from './road-graph.ts';

/**
 * The guide: keeps a route from the player to where the player wants to go, like a satnav. It
 * leads to the waypoint of the full map, or, without one, to the destination of the trip under
 * way. It finds a new route when the player leaves this one and drops the waypoint on arrival.
 */

/** What the minimap's distance reads, written by the guide. NaN without a route. */
export const guideFeed = { remaining: Number.NaN };

/** Town and the lake areas are flat and open: a route crosses them straight. */
const WORLD_ROUTES = { areaOf: areaAt } as const;

/** How often the guide looks where the player is, in milliseconds. */
const GUIDE_TICK_MS = 250;

/**
 * Where the guide leads: the player's waypoint first, else the end of the road of the trip
 * under way (Town's junction for a trip home), until the vehicle reaches the destination. A
 * tow needs no guidance: the tow truck drives.
 */
export function guideTargetOf(
  waypoint: Waypoint | undefined,
  trip: Trip | undefined,
): GuideTarget | undefined {
  if (waypoint !== undefined) {
    return { kind: 'waypoint', x: waypoint.x, z: waypoint.z, label: waypoint.label ?? 'Waypoint' };
  }
  if (trip === undefined || trip.tow || trip.reached) return undefined;
  const label = LOCATIONS.find((location) => location.id === trip.to)?.name ?? 'Destination';
  const end = trip.to === 0 ? placeOf(0) : lakeSite(trip.to).landing;
  return { kind: 'trip', x: end.x, z: end.z, label };
}

/** Runs the guide while the game board shows. Mount it once. */
export function useGuide(): void {
  useEffect(() => {
    const fix = createFix();
    const progress = createProgress();
    let routedAt = Number.NEGATIVE_INFINITY;

    const tick = (): void => {
      readFix(fix);
      const navigation = useNavigationStore.getState();
      const { trip } = useWorldStore.getState();
      const target = guideTargetOf(navigation.waypoint, trip);
      if (target === undefined) {
        if (navigation.target !== undefined) navigation.setGuide(undefined, undefined);
        guideFeed.remaining = Number.NaN;
        return;
      }
      if (target.kind === 'waypoint' && fix.live && hasArrived(target, fix.x, fix.z, fix.driving)) {
        navigation.clearWaypoint();
        navigation.setGuide(undefined, undefined);
        guideFeed.remaining = Number.NaN;
        return;
      }
      const now = performance.now() / 1_000;
      let route = navigation.route;
      if (route === undefined || !sameTarget(target, navigation.target)) {
        route = findRoute(worldRoadGraph(), fix, target, WORLD_ROUTES);
        navigation.setGuide(target, route);
        routedAt = now;
      }
      routeProgress(route, fix.x, fix.z, progress);
      if (isOffRoute(progress, fix.driving) && now - routedAt >= REROUTE_SECONDS) {
        route = findRoute(worldRoadGraph(), fix, target, WORLD_ROUTES);
        navigation.setGuide(target, route);
        routedAt = now;
        routeProgress(route, fix.x, fix.z, progress);
      }
      guideFeed.remaining = progress.remaining;
    };

    tick();
    const timer = setInterval(tick, GUIDE_TICK_MS);
    // A new waypoint shows its route at once, not at the next tick.
    const unsubscribe = useNavigationStore.subscribe((state, previous) => {
      if (state.waypoint !== previous.waypoint) tick();
    });
    return () => {
      clearInterval(timer);
      unsubscribe();
      guideFeed.remaining = Number.NaN;
      useNavigationStore.getState().setGuide(undefined, undefined);
    };
  }, []);
}
