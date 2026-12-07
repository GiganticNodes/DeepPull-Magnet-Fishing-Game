import {
  MAGNET_LEVELS,
  TOOL_CLASSES,
  ZONES,
  getLakeZoneTable,
  isLevel,
  isToolAllowed,
  lakebedEntryByCode,
  magnetCapacityGrams,
  reachableZones,
  vehicleByClass,
  type LakeId,
  type MagnetLevel,
  type ToolClass,
} from '@deeppull/game-data';

/**
 * Every lake is open from the start (ADR 0014): only the equipment decides what a player lifts
 * there. This module tells, from public data only, when much of what a lake holds within the
 * cable's reach is too heavy for the magnet in hand, and names the next tool that lifts more.
 * It reads the published odds tables and the player's public profile; it never reads a cell, a
 * cast record, or any decrypted value, so it says the same thing to everyone with the same kit.
 */

/** Share of finds too heavy for the magnet from which the hint shows. */
export const HEAVY_HINT_SHARE = 0.5;

/** The public profile fields the hint depends on. */
export interface LiftKit {
  /** Magnet level per class, 0 when the vehicle of that class is not owned. */
  readonly magnetLevel: readonly number[];
  readonly cableLevel: number;
}

/** The next tool that lifts more at a lake. */
export type LiftUpgrade =
  /** A higher level of the magnet in hand, bought at the workshop. */
  | { readonly kind: 'level'; readonly toolClass: ToolClass; readonly level: MagnetLevel }
  /** A vehicle the player owns whose magnet the lake allows: come back with it. */
  | { readonly kind: 'owned'; readonly toolClass: ToolClass }
  /** A vehicle not owned yet whose magnet the lake allows, bought at the workshop. */
  | { readonly kind: 'vehicle'; readonly toolClass: ToolClass };

export interface LiftHint {
  /** Share of the finds within the cable's reach that the magnet in hand cannot lift. */
  readonly heavyShare: number;
  readonly upgrade: LiftUpgrade;
}

function levelOf(kit: LiftKit, toolClass: ToolClass): number {
  return kit.magnetLevel[toolClass - 1] ?? 0;
}

/**
 * Share of the non-empty rolls in the zones the cable reaches whose object outweighs
 * `capacityGrams`: what would come back Stuck. Every reachable cell is equally likely to be
 * cast, so each zone counts by its number of cells.
 */
export function heavyShare(lakeId: LakeId, capacityGrams: number, cableLevel: number): number {
  let heavy = 0;
  let found = 0;
  // The player walks the bank, so a zone counts once any shore cell reaches it (ADR 0016).
  const reached = reachableZones(isLevel(cableLevel) ? cableLevel : 1);
  for (const zone of ZONES) {
    if (!reached.includes(zone.id)) continue;
    const table = getLakeZoneTable(lakeId, zone.id);
    for (const entry of table.entries) {
      if (entry.kind === 'empty') continue;
      const weight = entry.slots * zone.cellCount;
      found += weight;
      if (lakebedEntryByCode(entry.code).grams > capacityGrams) heavy += weight;
    }
  }
  return found === 0 ? 0 : heavy / found;
}

/** The upgrades after the magnet in hand, in the order of the progression, with what they lift. */
function upgradesAfter(
  lakeId: LakeId,
  kit: LiftKit,
  toolClass: ToolClass,
  level: number,
): { readonly upgrade: LiftUpgrade; readonly capacityGrams: number }[] {
  const levels = MAGNET_LEVELS.filter((candidate) => candidate > level).map((next) => ({
    upgrade: { kind: 'level', toolClass, level: next } as const,
    capacityGrams: magnetCapacityGrams(toolClass, next),
  }));
  const larger = TOOL_CLASSES.filter(
    (candidate) => candidate > toolClass && isToolAllowed(lakeId, candidate),
  );
  const owned = larger.flatMap((candidate) => {
    const ownedLevel = MAGNET_LEVELS.find((value) => value === levelOf(kit, candidate));
    return ownedLevel === undefined
      ? []
      : [
          {
            upgrade: { kind: 'owned', toolClass: candidate } as const,
            capacityGrams: magnetCapacityGrams(candidate, ownedLevel),
          },
        ];
  });
  const bought = larger
    .filter((candidate) => levelOf(kit, candidate) === 0)
    .map((candidate) => ({
      upgrade: { kind: 'vehicle', toolClass: candidate } as const,
      capacityGrams: magnetCapacityGrams(candidate, 1),
    }));
  return [...levels, ...owned, ...bought];
}

/**
 * The first tool after the one in hand that lifts most of what the lake holds within reach
 * (the share too heavy for it falls under `HEAVY_HINT_SHARE`), or undefined when none does.
 */
export function nextLiftUpgrade(
  lakeId: LakeId,
  kit: LiftKit,
  toolClass: ToolClass,
): LiftUpgrade | undefined {
  return upgradesAfter(lakeId, kit, toolClass, levelOf(kit, toolClass)).find(
    (candidate) => heavyShare(lakeId, candidate.capacityGrams, kit.cableLevel) < HEAVY_HINT_SHARE,
  )?.upgrade;
}

/**
 * The hint for fishing at `lakeId` with `toolClass`: shown when at least `HEAVY_HINT_SHARE` of
 * the finds within reach are too heavy for it and a tool that lifts most of them exists here.
 */
export function liftHint(lakeId: LakeId, kit: LiftKit, toolClass: ToolClass): LiftHint | undefined {
  const level = levelOf(kit, toolClass);
  const magnetLevel = MAGNET_LEVELS.find((candidate) => candidate === level);
  if (magnetLevel === undefined) return undefined;
  const share = heavyShare(lakeId, magnetCapacityGrams(toolClass, magnetLevel), kit.cableLevel);
  if (share < HEAVY_HINT_SHARE) return undefined;
  const upgrade = nextLiftUpgrade(lakeId, kit, toolClass);
  return upgrade === undefined ? undefined : { heavyShare: share, upgrade };
}

/** One short line for the fishing HUD. */
export function liftHintLine(hint: LiftHint, toolClass: ToolClass): string {
  const tool = vehicleByClass(toolClass).toolName;
  const { upgrade } = hint;
  switch (upgrade.kind) {
    case 'level':
      return `Most finds here are too heavy for this ${tool}: level ${upgrade.level} lifts more`;
    case 'owned':
      return `Most finds here are too heavy: your ${vehicleByClass(upgrade.toolClass).name} lifts more`;
    case 'vehicle':
      return `Most finds here are too heavy: the ${vehicleByClass(upgrade.toolClass).name} lifts more`;
  }
}
