import { create } from 'zustand';

import type { Route } from '../systems/navigation/road-graph.ts';

/**
 * The navigation of the maps (the HUD minimap and the full map): the waypoint the player set,
 * and the route the guide follows to it, or to the destination of the trip under way. The
 * waypoint is the player's own mark, kept in memory for this visit only; it is navigation and
 * nothing else: travel still goes through the map's `travel` transaction and the contract's
 * rules. Public world layout only, never a confidential value.
 *
 * Draw loops read it with `getState()`; the controls subscribe to `waypoint`.
 */

/** A mark the player set on the full map. */
export interface Waypoint {
  readonly x: number;
  readonly z: number;
  /** The marked place it sits on, by its name, if any. */
  readonly label?: string | undefined;
}

/** Where the guide leads: the waypoint, or the destination of the trip under way. */
export interface GuideTarget {
  readonly kind: 'waypoint' | 'trip';
  readonly x: number;
  readonly z: number;
  readonly label: string;
}

export interface NavigationState {
  readonly waypoint: Waypoint | undefined;
  /** What the guide leads to now and the route it follows; undefined without either. */
  readonly target: GuideTarget | undefined;
  readonly route: Route | undefined;
  readonly setWaypoint: (waypoint: Waypoint) => void;
  readonly clearWaypoint: () => void;
  /** Called by the guide only. */
  readonly setGuide: (target: GuideTarget | undefined, route: Route | undefined) => void;
}

export const useNavigationStore = create<NavigationState>()((set) => ({
  waypoint: undefined,
  target: undefined,
  route: undefined,
  setWaypoint(waypoint) {
    set({ waypoint });
  },
  clearWaypoint() {
    set({ waypoint: undefined });
  },
  setGuide(target, route) {
    set({ target, route });
  },
}));

/** True when two targets lead to the same place for the same reason. */
export function sameTarget(a: GuideTarget | undefined, b: GuideTarget | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  return a.kind === b.kind && a.x === b.x && a.z === b.z;
}
