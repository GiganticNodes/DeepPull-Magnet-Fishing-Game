import type { ToolClass } from '@deeppull/game-data';

import { castBlocker, type Angler, type CastBlocker } from '../fishing-flow.ts';

/**
 * Whether a throw at the aimed cell can be sent (PRD 8.4, public checks 3 to 5). The client shows
 * the reason on the aim marker before the throw, so that a cast the contract would reject is
 * never sent; the contract still checks every rule itself.
 */

/** Why the aimed throw cannot go now. */
export type ThrowBlocker =
  /** No owned magnet can be used at this lake from where the vehicle stands. */
  | { readonly kind: 'noTool' }
  /** The landing point is off the fishing grid: the bank, the reeds, or past the grid. */
  | { readonly kind: 'offGrid' }
  /** A cast, a scan, or a map use of the player is still under way. */
  | { readonly kind: 'busy' }
  | CastBlocker;

/** What the throw check reads. */
export interface ThrowFacts {
  readonly angler: Angler;
  /** The aimed cell, undefined off the grid. */
  readonly cell: number | undefined;
  /** The shore cell the angler casts from (ADR 0016); undefined until the rig knows it. */
  readonly anchor: number | undefined;
  /** The chosen magnet, undefined when none is usable here. */
  readonly tool: ToolClass | undefined;
  /** The chain time now, in seconds. */
  readonly now: number;
  /** True while another action of the player runs. */
  readonly busy: boolean;
}

/**
 * The first reason the aimed throw cannot go, or undefined when it can. The tool comes first, then
 * the grid, then the rules in the order the contract checks them (`castBlocker`), and a running
 * action last: a blocked cell stays blocked whether or not something else runs.
 */
export function throwBlocker(facts: ThrowFacts): ThrowBlocker | undefined {
  if (facts.tool === undefined) return { kind: 'noTool' };
  // Without the shore cell the angler stands at, no throw can be named: wait for the rig.
  if (facts.cell === undefined || facts.anchor === undefined) return { kind: 'offGrid' };
  const rule = castBlocker(facts.angler, facts.cell, facts.tool, facts.now, facts.anchor);
  if (rule !== undefined) return rule;
  return facts.busy ? { kind: 'busy' } : undefined;
}

/** How the aim marker looks: clear to throw, a wait that will pass, or a throw that cannot go. */
export type MarkerTone = 'clear' | 'wait' | 'blocked';

/** The tone of the aim marker for a blocker. */
export function markerTone(blocker: ThrowBlocker | undefined): MarkerTone {
  if (blocker === undefined) return 'clear';
  switch (blocker.kind) {
    case 'interval':
    case 'busy':
      return 'wait';
    case 'reach':
    case 'offGrid':
    case 'noTool':
      return 'blocked';
  }
}
