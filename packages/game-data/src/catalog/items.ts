import { TIER } from '../tiers.ts';
import { LAKE, LAKE_IDS, type LakeId, type TierIndex, type ToolClass } from '../types.ts';

/** A ferromagnetic object that is sold as it is (PRD 10.1). */
export interface DirectItem {
  readonly kind: 'item';
  /** Stable on chain code, 1 to 48. Never renumber. */
  readonly code: number;
  readonly name: string;
  readonly toolClass: ToolClass;
  readonly grams: number;
  readonly tier: TierIndex;
  /** Lakes where this item is at home (PRD 8.5). Other lakes use it only as a fallback. */
  readonly homeLakes: readonly LakeId[];
}

const { junk, common, uncommon, rare, epic, legendary } = TIER;
const { villagePond: pond, forestLake: forest, cityRiver: river, quarryLake: quarry } = LAKE;
const all = LAKE_IDS;

function item(
  code: number,
  name: string,
  toolClass: ToolClass,
  kilograms: number,
  tier: TierIndex,
  homeLakes: readonly LakeId[],
): DirectItem {
  return {
    kind: 'item',
    code,
    name,
    toolClass,
    grams: Math.round(kilograms * 1_000),
    tier,
    homeLakes,
  };
}

/**
 * PRD section 10.1. Codes are ordered by tier, so Rare or better is codes 34 to 48. Every lake holds
 * a class 1 item of at most 2 kg in every tier, so the starting rope can lift a find of each tier at
 * any Shore (ADR 0017).
 */
export const DIRECT_ITEMS: readonly DirectItem[] = [
  item(1, 'Bottle Caps', 1, 0.05, junk, all),
  item(2, 'Rusty Nails', 1, 0.1, junk, all),
  item(3, 'Bent Cutlery', 1, 0.2, junk, [pond]),
  item(4, 'Tangled Wire', 1, 0.3, junk, all),
  item(5, 'Steel Paint Can', 1, 0.6, junk, [pond, river]),
  item(6, 'Broken Fence Panel', 2, 8, junk, [pond]),
  item(7, 'Car Rim', 2, 10, junk, [river]),
  item(8, 'Shopping Cart', 2, 15, junk, [river]),
  item(9, 'Steel Drum', 3, 26, junk, [quarry]),
  item(10, 'Old Fridge', 3, 40, junk, [river]),
  item(11, 'Scrap Metal Pile', 4, 150, junk, [quarry]),

  item(12, 'Pocket Knife', 1, 0.15, common, [forest]),
  item(13, 'Door Hinge', 1, 0.4, common, [river]),
  item(14, 'Bike Chain', 1, 0.5, common, [river]),
  item(15, 'Padlock', 1, 0.6, common, [river]),
  item(16, 'Wrench', 1, 0.8, common, all),
  item(17, 'Steel Jerry Can', 2, 5.5, common, [pond]),
  item(18, 'Kick Scooter', 2, 6, common, [river]),
  item(19, 'Toolbox', 2, 7, common, all),
  item(20, 'Rusty Bicycle', 2, 15, common, [river]),
  item(21, 'Outboard Motor', 3, 30, common, [river]),
  item(22, 'Rail Segment', 3, 60, common, [quarry]),
  item(23, 'Boat Engine Block', 4, 200, common, [river]),

  item(24, 'Skeleton Key', 1, 0.2, uncommon, [pond, forest, river]),
  item(25, 'Horseshoe', 1, 0.6, uncommon, [pond, river]),
  item(26, 'Iron Lantern', 1, 1.5, uncommon, [forest, quarry]),
  item(27, 'Charcoal Iron', 1, 3.5, uncommon, [pond]),
  item(28, 'Cast Iron Camp Stove', 2, 8, uncommon, [forest]),
  item(29, 'Bear Trap', 2, 9, uncommon, [forest]),
  item(30, 'Antique Street Lamp', 2, 12, uncommon, [river]),
  item(31, 'Antique Sewing Machine', 3, 30, uncommon, [pond]),
  item(32, 'Heavy Chain', 3, 40, uncommon, [quarry, river]),
  item(33, 'Mine Engine', 4, 400, uncommon, [quarry]),

  item(34, 'Old Dagger', 1, 0.8, rare, all),
  item(35, 'Small Cannonball', 1, 3, rare, [river]),
  item(36, 'Vintage Road Sign', 2, 6, rare, [river]),
  item(37, 'Cast Iron Cauldron', 2, 10, rare, [pond]),
  item(38, 'Mine Cart', 3, 80, rare, [quarry]),
  item(39, 'Sunken Motorbike', 3, 90, rare, [river]),
  item(40, 'Ship Anchor', 4, 300, rare, [river]),

  item(41, 'Knight Gauntlet', 1, 1.2, epic, all),
  item(42, 'Antique Typewriter', 2, 12, epic, [river]),
  item(43, 'Vintage Cash Register', 3, 35, epic, [river]),
  item(44, 'Sunken Car', 4, 900, epic, [river]),

  item(45, 'Meteorite Fragment (iron nickel)', 1, 1.8, legendary, all),
  item(46, 'Armor Chestplate', 2, 14, legendary, [forest]),
  item(47, 'Fort Cannon', 3, 95, legendary, [river]),
  item(48, 'Steam Tractor', 4, 1_200, legendary, [quarry]),
];
