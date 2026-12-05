import type { ToolClass } from '@deeppull/game-data';

/**
 * Which magnet the angler works with (PRD 8.2): the one the player chose while it can be used
 * at the lake, else the strongest usable one, which is the one the vehicle was brought for.
 */

/** The magnet in use: `chosen` when it is usable here, else the last (strongest) usable one. */
export function activeTool(
  usable: readonly ToolClass[],
  chosen: ToolClass | undefined,
): ToolClass | undefined {
  return chosen !== undefined && usable.includes(chosen) ? chosen : usable.at(-1);
}

/** The next usable magnet after `current`, round the list; undefined when none is usable. */
export function nextTool(
  usable: readonly ToolClass[],
  current: ToolClass | undefined,
): ToolClass | undefined {
  if (usable.length === 0) return undefined;
  const at = current === undefined ? -1 : usable.indexOf(current);
  return usable[(at + 1) % usable.length];
}
