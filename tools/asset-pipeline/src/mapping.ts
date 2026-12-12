import { slugify, titleCode, type SourceAsset } from './catalog.ts';
import { code3, type CatalogData, type ModelSlotRef } from './web-manifest.ts';

/**
 * The one place that decides which Blender asset fills which model slot of the game.
 *
 * - Catalog slots (`item-007`, `container-049`, `hazard-058`, `content-101`) are derived: the
 *   generation manifest title names the catalog code (`Car Rim (code 7)`), checked against the
 *   name in `@deeppull/game-data`. Wearable cosmetics (`cosmetic-001`) match their game data
 *   name. Nothing to maintain here.
 * - Named slots (`bridge-pond`, `angler`, ...) are listed in `NAMED_SLOT_ASSETS`.
 * - Assets that fill no slot are listed in `NO_SLOT_ASSETS` with the reason. Those the fishing
 *   locations place still ship, as location parts.
 * - Slots that no asset fills yet are listed in `NOT_YET_PRODUCED` with the reason: named slots,
 *   and the catalog slots of the ADR 0022 items that wait for their art.
 *
 * `test/mapping.test.ts` fails when a manifest slot is in none of these, so a new slot or a new
 * asset always gets an explicit decision.
 */
export const NAMED_SLOT_ASSETS: Readonly<Record<string, string>> = {
  // Terrain (PRD 15.3 group 1).
  'A-003': 'bridge-pond',
  'A-007': 'mud-patch',
  // Vegetation and props (group 2). The scatter draws a single stone for `rock-small` and a
  // cluster of stones for `rock-large`, and a fence of posts and two rails along the roads.
  'A-008': 'tree-broadleaf',
  'B-075': 'tree-conifer',
  'A-010': 'bush',
  'A-013': 'rock-small',
  'A-014': 'rock-large',
  'B-077': 'waterfall',
  'A-016': 'fence',
  'A-018': 'bench',
  'A-019': 'lamp-post',
  'A-020': 'sign-weight-limit',
  'A-021': 'sign-narrow-road',
  'B-080': 'canoe',
  'B-078': 'camping-tent',
  'B-079': 'campfire',
  // The scatter's coconut palm and the junction finger-post, built with the kit without a
  // reference sheet (no PRD 15.3 sheet was generated for these two slots).
  'C-205': 'tree-palm',
  'C-206': 'sign-direction',
  // The fast travel posts (ADR 0011), built with the kit without a reference sheet.
  'C-208': 'travel-post',
  // Town (group 3).
  'A-022': 'scrap-shop',
  'A-023': 'workshop-garage',
  'B-081': 'fuel-station',
  'B-082': 'fuel-pump',
  'A-024': 'museum',
  'A-025': 'market-stall',
  'A-026': 'notice-board',
  'A-027': 'house-1',
  'A-028': 'house-2',
  'A-029': 'house-3',
  'A-030': 'house-4',
  // The merchant's counter scale, placed on his counter by the town (no PRD 15.3 group entry).
  'C-204': 'counter-scale',
  // The merchant's counter, in front of the scrap shop under the counter scale.
  'C-207': 'merchant-counter',
  // Museum interior (group 4). The hall is assembled from its three modules by the game.
  'C-171': 'museum-hall-wall',
  'C-172': 'museum-doorway-arch',
  'C-173': 'museum-column',
  'C-174': 'display-pedestal',
  'C-175': 'wall-case',
  'C-176': 'plaque-frame',
  'C-177': 'leaderboard-board',
  // Landmarks (group 5). The one `crane-pad` slot takes the City River pad of batch A.
  'A-001': 'jetty-village-pond',
  'A-031': 'dock-city-river',
  'A-032': 'crane-pad',
  'B-083': 'lighthouse',
  'B-084': 'quarry-structures',
  'B-085': 'rails',
  // Vehicles (group 6).
  'A-033': 'starter-car',
  'B-087': 'pickup',
  'B-088': 'heavy-truck',
  'A-034': 'crane-truck',
  'B-089': 'tow-truck',
  'C-141': 'ambient-car-1',
  'C-142': 'ambient-car-2',
  'C-143': 'ambient-car-3',
  // Magnets and lines (group 7).
  'A-037': 'magnet-class-1-level-1',
  'A-038': 'magnet-class-1-level-2',
  'A-039': 'magnet-class-1-level-3',
  'B-091': 'magnet-class-2-level-1',
  'B-092': 'magnet-class-2-level-2',
  'B-093': 'magnet-class-2-level-3',
  'B-094': 'magnet-class-3-level-1',
  'B-095': 'magnet-class-3-level-2',
  'B-096': 'magnet-class-3-level-3',
  'A-040': 'magnet-class-4-level-1',
  'A-041': 'magnet-class-4-level-2',
  'A-042': 'magnet-class-4-level-3',
  'A-035': 'rope-hand',
  'B-090': 'cable-winch',
  'A-036': 'cable-crane',
  // Player and characters (groups 8 and 10).
  'A-043': 'player',
  'A-045': 'merchant',
  'A-046': 'mechanic',
  'C-147': 'fuel-attendant',
  'C-144': 'curator',
  'C-145': 'street-vendor',
  'C-146': 'kid',
  'A-044': 'angler',
  // Animals (group 11).
  'C-192': 'duck',
  'C-193': 'chicken',
  'C-194': 'water-buffalo',
  'C-195': 'deer',
  'C-196': 'dog',
  'C-197': 'cat',
  'C-198': 'eagle',
  'C-199': 'mouse-deer',
  'C-200': 'monitor-lizard',
  'C-201': 'macaque',
  'C-202': 'kingfisher',
  // Tools (group 16).
  'B-097': 'detector-level-1',
  'B-098': 'detector-level-2',
  'B-099': 'detector-level-3',
  'B-100': 'bomb-kit',
  'B-101': 'map-case',
};

const SHORE_MODULE =
  'Shore module: placed by the location layouts; the manifest has no slot for it.';
const ROAD_TILE = 'Road tile: the game generates its roads in code; the manifest has no road slot.';
const SHORE_DRESSING =
  'Shore dressing: placed by the location layouts; the manifest has no slot for it.';
const TREE_SPECIES =
  'Tree species without a manifest slot (the scatter uses tree-broadleaf, tree-conifer, and tree-palm); placed by the location layouts.';
const MATERIAL_COSMETIC =
  'Material cosmetic: a paint finish, sticker sheet, or magnet skin is applied to the vehicle and magnet models, not a model slot.';

/** Assets that fill no model slot, with the reason. */
export const NO_SLOT_ASSETS: Readonly<Record<string, string>> = {
  'A-002': SHORE_MODULE,
  'B-070': SHORE_MODULE,
  'B-071': SHORE_MODULE,
  'B-072': SHORE_MODULE,
  'A-004': ROAD_TILE,
  'A-005': ROAD_TILE,
  'A-006': ROAD_TILE,
  'B-073': ROAD_TILE,
  'B-074': ROAD_TILE,
  'A-009': TREE_SPECIES,
  'B-076': TREE_SPECIES,
  'A-011': SHORE_DRESSING,
  'A-012': SHORE_DRESSING,
  'A-015': SHORE_DRESSING,
  'A-017':
    'Second fence design: the one fence slot takes A-016, the road fence with posts and rails.',
  'B-086': 'Second crane pad: the one crane-pad slot takes A-032, the City River pad.',
  'C-184': MATERIAL_COSMETIC,
  'C-185': MATERIAL_COSMETIC,
  'C-186': MATERIAL_COSMETIC,
  'C-187': MATERIAL_COSMETIC,
  'C-188': MATERIAL_COSMETIC,
  'C-189': MATERIAL_COSMETIC,
  'C-190': MATERIAL_COSMETIC,
  'C-191': MATERIAL_COSMETIC,
  'C-203': 'The manifest animals group has no firefly slot.',
};

/** The direct items that ADR 0022 added to widen the catch pools: codes 62 to 100. */
const FIRST_WIDER_POOL_ITEM = 62;
const LAST_WIDER_POOL_ITEM = 100;
const WIDER_POOL_ITEM =
  'ADR 0022 direct item: its model and icon are not made yet. The client shows no model and the ' +
  'fallback icon until they ship; add the code to WIDER_POOL_SHIPPED and remove it from ' +
  'AWAITING_ART_CODES in apps/web then.';

/**
 * The codes of that block whose model and icon have shipped: all of them since 2026-12-12, so
 * `NOT_YET_PRODUCED` holds no catalog slot. A new code added to the block without art stays out
 * of this list and is reported as not yet produced.
 */
const WIDER_POOL_SHIPPED: ReadonlySet<number> = new Set([
  62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85,
  86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100,
]);

/** Named slots that no asset of the generation manifest fills, with the reason. */
export const NOT_YET_PRODUCED: Readonly<Record<string, string>> = Object.fromEntries(
  Array.from(
    { length: LAST_WIDER_POOL_ITEM - FIRST_WIDER_POOL_ITEM + 1 },
    (_, index) => FIRST_WIDER_POOL_ITEM + index,
  )
    .filter((code) => !WIDER_POOL_SHIPPED.has(code))
    .map((code) => [`item-${code3(code)}`, WIDER_POOL_ITEM]),
);

/** Source categories whose assets map to catalog slots by their game data entry. */
const CATALOG_CATEGORIES: Readonly<
  Record<string, 'item' | 'container' | 'hazard' | 'content' | 'cosmetic'>
> = {
  'direct-items': 'item',
  containers: 'container',
  hazards: 'hazard',
  'container-contents': 'content',
  cosmetics: 'cosmetic',
};

export type AssetResolution =
  | {
      readonly kind: 'slot';
      readonly slot: ModelSlotRef;
      readonly rule: 'named' | 'catalog' | 'wearable';
    }
  | { readonly kind: 'no-slot'; readonly reason: string }
  | { readonly kind: 'unmapped'; readonly reason: string };

/** A slot no asset fills, with the reason. */
export interface UnfilledSlot {
  readonly slot: ModelSlotRef;
  readonly reason: string;
}

export interface Mapping {
  readonly resolutions: ReadonlyMap<string, AssetResolution>;
  /** The asset id that fills each slot. */
  readonly sourceOfSlot: ReadonlyMap<string, string>;
  readonly unfilledSlots: readonly UnfilledSlot[];
  /** Inconsistencies of the mapping itself: two assets for one slot, unknown slot ids. */
  readonly errors: readonly string[];
}

function catalogList(catalog: CatalogData, kind: 'item' | 'container' | 'hazard' | 'content') {
  switch (kind) {
    case 'item':
      return catalog.DIRECT_ITEMS;
    case 'container':
      return catalog.CONTAINERS;
    case 'hazard':
      return catalog.HAZARDS;
    case 'content':
      return catalog.CONTAINER_CONTENTS;
  }
}

/** True when the game data name is the folder name, or the folder name plus a qualifier. */
function namesAgree(folderSlug: string, name: string): boolean {
  const nameSlug = slugify(name);
  return nameSlug === folderSlug || nameSlug.startsWith(`${folderSlug}-`);
}

/** The slot an asset fills, or why it fills none. */
export function resolveAsset(
  asset: SourceAsset,
  slotsById: ReadonlyMap<string, ModelSlotRef>,
  catalog: CatalogData,
  wearableCategories: readonly string[],
): AssetResolution {
  const named = NAMED_SLOT_ASSETS[asset.id];
  if (named !== undefined) {
    const slot = slotsById.get(named);
    return slot === undefined
      ? {
          kind: 'unmapped',
          reason: `The mapping names the slot ${named}, which the manifest does not have.`,
        }
      : { kind: 'slot', slot, rule: 'named' };
  }
  const noSlot = NO_SLOT_ASSETS[asset.id];
  if (noSlot !== undefined) return { kind: 'no-slot', reason: noSlot };

  const kind = CATALOG_CATEGORIES[asset.category];
  if (kind === 'cosmetic') {
    const wearable = new Set(wearableCategories);
    const cosmetic = catalog.COSMETICS.find(
      (entry) => wearable.has(entry.category) && slugify(entry.name) === asset.slug,
    );
    if (cosmetic === undefined) {
      return { kind: 'unmapped', reason: 'No wearable cosmetic of the game data has this name.' };
    }
    const slot = slotsById.get(`cosmetic-${code3(cosmetic.id)}`);
    return slot === undefined
      ? { kind: 'unmapped', reason: `The manifest has no slot cosmetic-${code3(cosmetic.id)}.` }
      : { kind: 'slot', slot, rule: 'wearable' };
  }
  if (kind !== undefined) {
    const catalogCode = titleCode(asset.title);
    if (catalogCode === undefined) {
      return {
        kind: 'unmapped',
        reason: 'The title names no catalog code, as in "Car Rim (code 7)".',
      };
    }
    const entry = catalogList(catalog, kind).find((candidate) => candidate.code === catalogCode);
    if (entry === undefined) {
      return { kind: 'unmapped', reason: `The game data has no ${kind} with code ${catalogCode}.` };
    }
    if (!namesAgree(asset.slug, entry.name)) {
      return {
        kind: 'unmapped',
        reason: `Code ${catalogCode} is "${entry.name}" in the game data, which does not match the folder ${asset.slug}.`,
      };
    }
    const slot = slotsById.get(`${kind}-${code3(catalogCode)}`);
    return slot === undefined
      ? { kind: 'unmapped', reason: `The manifest has no slot ${kind}-${code3(catalogCode)}.` }
      : { kind: 'slot', slot, rule: 'catalog' };
  }
  return {
    kind: 'unmapped',
    reason: 'No mapping entry: add it to NAMED_SLOT_ASSETS or NO_SLOT_ASSETS.',
  };
}

/** Resolves every asset and lists the slots that stay without a source. */
export function buildMapping(
  assets: readonly SourceAsset[],
  slots: readonly ModelSlotRef[],
  catalog: CatalogData,
  wearableCategories: readonly string[],
): Mapping {
  const slotsById = new Map(slots.map((slot) => [slot.id, slot]));
  const resolutions = new Map<string, AssetResolution>();
  const sourceOfSlot = new Map<string, string>();
  const errors: string[] = [];

  for (const asset of assets) {
    const resolution = resolveAsset(asset, slotsById, catalog, wearableCategories);
    resolutions.set(asset.id, resolution);
    if (resolution.kind !== 'slot') continue;
    const previous = sourceOfSlot.get(resolution.slot.id);
    if (previous !== undefined) {
      errors.push(`Both ${previous} and ${asset.id} map to the slot ${resolution.slot.id}.`);
      continue;
    }
    sourceOfSlot.set(resolution.slot.id, asset.id);
  }
  for (const slotId of Object.keys(NOT_YET_PRODUCED)) {
    if (!slotsById.has(slotId))
      errors.push(`NOT_YET_PRODUCED lists ${slotId}, which the manifest does not have.`);
    const source = sourceOfSlot.get(slotId);
    if (source !== undefined)
      errors.push(`NOT_YET_PRODUCED lists ${slotId}, which ${source} fills.`);
  }

  const unfilledSlots = slots
    .filter((slot) => !sourceOfSlot.has(slot.id))
    .map((slot) => ({
      slot,
      reason:
        NOT_YET_PRODUCED[slot.id] ??
        'No asset maps to this slot: add one or list it in NOT_YET_PRODUCED.',
    }));

  return { resolutions, sourceOfSlot, unfilledSlots, errors };
}
