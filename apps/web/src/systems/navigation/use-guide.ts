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
import { REROUTE_SECONDS, hasArrived, isOffRoute } from './guidance.ts';
import { createFix, readFix, type NavigatorFix } from './navigator.ts';
import { findRoute, worldRoadGraph, type Route } from './road-graph.ts';
import { createTracker, resetTracker, trackRoute } from './route-tracker.ts';

/**
 * The guide: keeps a route from the player to where the player wants to go, like a satnav. It
 * leads to the waypoint of the full map, or, without one, to the destination of the trip under
 * way. It finds a new route when the player leaves this one and drops the waypoint on arrival.
 */

/**
 * What the maps read: the tracker of the player along the route, with the meters left
 * (`tracker.toGo`, NaN without a route). The guide moves it a few times per second and the maps
 * move it on each frame they draw, so the line ahead starts at the player and the distance counts
 * down smoothly; progress only goes forward, whoever moves it.
 */
export const guideFeed = { tracker: createTracker() };

/** Drops the route from the feed: no line, no distance. */
function clearFeed(): void {
  resetTracker(guideFeed.tracker);
}

/**
 * Moves the feed's tracker to the player and returns true when the fix places the player for
 * real: a rig, or the trip under way. Between two rigs (getting in or out, a stand up) the fix
 * stands in with the area's center for a moment: the tracker keeps its place then, unless the
 * route is new, and the caller must not route from there.
 */
export function trackFix(route: Route, fix: NavigatorFix): boolean {
  const real = fix.live || useWorldStore.getState().trip !== undefined;
  if (real || guideFeed.tracker.route !== route) {
    trackRoute(guideFeed.tracker, route, fix.x, fix.z);
  }
  return real;
}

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
    const tracker = guideFeed.tracker;
    let routedAt = Number.NEGATIVE_INFINITY;

    const tick = (): void => {
      readFix(fix);
      const navigation = useNavigationStore.getState();
      const { trip } = useWorldStore.getState();
      const target = guideTargetOf(navigation.waypoint, trip);
      if (target === undefined) {
        if (navigation.target !== undefined) navigation.setGuide(undefined, undefined);
        clearFeed();
        return;
      }
      if (target.kind === 'waypoint' && fix.live && hasArrived(target, fix.x, fix.z, fix.driving)) {
        navigation.clearWaypoint();
        navigation.setGuide(undefined, undefined);
        clearFeed();
        return;
      }
      const now = performance.now() / 1_000;
      let route = navigation.route;
      if (route === undefined || !sameTarget(target, navigation.target)) {
        route = findRoute(worldRoadGraph(), fix, target, WORLD_ROUTES);
        navigation.setGuide(target, route);
        routedAt = now;
      }
      const real = trackFix(route, fix);
      if (real && isOffRoute(tracker, fix.driving) && now - routedAt >= REROUTE_SECONDS) {
        route = findRoute(worldRoadGraph(), fix, target, WORLD_ROUTES);
        navigation.setGuide(target, route);
        routedAt = now;
        trackRoute(tracker, route, fix.x, fix.z);
      }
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
      clearFeed();
      useNavigationStore.getState().setGuide(undefined, undefined);
    };
  }, []);
}
