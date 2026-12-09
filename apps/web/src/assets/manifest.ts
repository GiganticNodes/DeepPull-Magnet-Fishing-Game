import {
  CONTAINER_CONTENTS,
  CONTAINERS,
  COSMETICS,
  DIRECT_ITEMS,
  HAZARDS,
  isContainerCode,
  isContentCode,
  isHazardCode,
  lakeLocationSlug,
  type LakeId,
  type LocationSlug,
} from '@deeppull/game-data';

import type { VolumeChannel } from '../state/settings-store.ts';
import generated from './available-models.generated.json' with { type: 'json' };
import availableAudio from './available-sounds.generated.json' with { type: 'json' };

/**
 * Every model and sound the world can show or play (PRD 15.3 groups 1 to 16, PRD 16.2 and
 * 16.3), with the path its file will have under `apps/web/public/assets/` (open world plan
 * ruling 6). A model slot is `available` once `tools/asset-pipeline` has written its file: the
 * pipeline lists the slots and locations it wrote in `available-models.generated.json`, which
 * this module reads. A sound slot or spoken line is available once `audio:build` of the
 * pipeline lists it in `available-sounds.generated.json`. Until then a model slot renders the
 * primitive placeholder of the scene that uses it, a sound slot stays silent, and no request is
 * made for the missing file. Data only: the loaders
 * live in `loaders.ts`, inside the lazily loaded world.
 */

export type ModelGroup =
  | 'terrain'
  | 'props'
  | 'town'
  | 'museum'
  | 'landmarks'
  | 'vehicles'
  | 'magnets'
  | 'player'
  | 'cosmetics'
  | 'characters'
  | 'animals'
  | 'items'
  | 'containers'
  | 'hazards'
  | 'contents'
  | 'tools';

/**
 * Named model slots per group. Effects, the sky, water, and terrain chunks are drawn by code
 * (PRD 15.3 groups 18 and 19); paint finishes, stickers, and magnet skins are materials and
 * decals on the vehicle and magnet models, not models of their own.
 */
const NAMED_MODELS = {
  terrain: ['bridge-pond', 'mud-patch'],
  props: [
    'tree-broadleaf',
    'tree-conifer',
    'tree-palm',
    'bush',
    'rock-small',
    'rock-large',
    'waterfall',
    'fence',
    'bench',
    'lamp-post',
    'sign-weight-limit',
    'sign-narrow-road',
    'sign-direction',
    // The fast travel posts (ADR 0011, `scenes/world/TravelPosts.tsx`).
    'travel-post',
    'canoe',
    'camping-tent',
    'campfire',
  ],
  town: [
    'scrap-shop',
    'workshop-garage',
    'fuel-station',
    'fuel-pump',
    'museum',
    'market-stall',
    'notice-board',
    'house-1',
    'house-2',
    'house-3',
    'house-4',
    // The merchant's counter scale, on the counter of the scrap shop.
    'counter-scale',
    // The merchant's counter, in front of the scrap shop (`scenes/town/MerchantCounter.tsx`).
    'merchant-counter',
  ],
  // The hall is assembled from its modules (`systems/museum/hall-layout.ts`).
  museum: [
    'museum-hall-wall',
    'museum-doorway-arch',
    'museum-column',
    'display-pedestal',
    'wall-case',
    'plaque-frame',
    'leaderboard-board',
  ],
  landmarks: [
    'jetty-village-pond',
    'dock-city-river',
    'crane-pad',
    'lighthouse',
    'quarry-structures',
    'rails',
  ],
  vehicles: [
    'starter-car',
    'pickup',
    'heavy-truck',
    'crane-truck',
    'tow-truck',
    'ambient-car-1',
    'ambient-car-2',
    'ambient-car-3',
  ],
  magnets: [
    'magnet-class-1-level-1',
    'magnet-class-1-level-2',
    'magnet-class-1-level-3',
    'magnet-class-2-level-1',
    'magnet-class-2-level-2',
    'magnet-class-2-level-3',
    'magnet-class-3-level-1',
    'magnet-class-3-level-2',
    'magnet-class-3-level-3',
    'magnet-class-4-level-1',
    'magnet-class-4-level-2',
    'magnet-class-4-level-3',
    'rope-hand',
    'cable-winch',
    'cable-crane',
  ],
  player: ['player'],
  characters: [
    'merchant',
    'mechanic',
    'fuel-attendant',
    'curator',
    'street-vendor',
    'kid',
    'angler',
  ],
  animals: [
    'duck',
    'chicken',
    'water-buffalo',
    'deer',
    'dog',
    'cat',
    'eagle',
    'mouse-deer',
    'monitor-lizard',
    'macaque',
    'kingfisher',
  ],
  tools: ['detector-level-1', 'detector-level-2', 'detector-level-3', 'bomb-kit', 'map-case'],
} as const satisfies Partial<Record<ModelGroup, readonly string[]>>;

type NamedModelId = (typeof NAMED_MODELS)[keyof typeof NAMED_MODELS][number];

/**
 * Catalog models are named by their stable code (PRD 10, never renumbered): `item-007`,
 * `container-049`, `hazard-058` (armed and defused states in one file), `content-101`. Wearable
 * cosmetics are named by their stable id: `cosmetic-001`.
 */
export type CatalogModelId =
  | `item-${string}`
  | `container-${string}`
  | `hazard-${string}`
  | `content-${string}`
  | `cosmetic-${string}`;

export type ModelSlotId = NamedModelId | CatalogModelId;

export interface ModelSlot {
  readonly id: ModelSlotId;
  readonly group: ModelGroup;
  /** Path of the GLB from the site root, under `/assets/models/`. */
  readonly path: string;
  /** False until the file exists: the scene shows its placeholder instead. */
  readonly available: boolean;
}

/** Model slots whose file the asset pipeline has written, from its generated list. */
const AVAILABLE_MODELS: ReadonlySet<string> = new Set(generated.models);

function code(value: number): string {
  return String(value).padStart(3, '0');
}

function modelSlot(group: ModelGroup, id: ModelSlotId): ModelSlot {
  return {
    id,
    group,
    path: `/assets/models/${group}/${id}.glb`,
    available: AVAILABLE_MODELS.has(id),
  };
}

const WEARABLE_CATEGORIES: ReadonlySet<string> = new Set(['hat', 'vest', 'boots']);

export const MODEL_SLOTS: readonly ModelSlot[] = [
  ...Object.entries(NAMED_MODELS).flatMap(([group, ids]) =>
    ids.map((id: NamedModelId) => modelSlot(group as ModelGroup, id)),
  ),
  ...COSMETICS.filter((cosmetic) => WEARABLE_CATEGORIES.has(cosmetic.category)).map((cosmetic) =>
    modelSlot('cosmetics', `cosmetic-${code(cosmetic.id)}`),
  ),
  ...DIRECT_ITEMS.map((item) => modelSlot('items', `item-${code(item.code)}`)),
  ...CONTAINERS.map((container) => modelSlot('containers', `container-${code(container.code)}`)),
  ...HAZARDS.map((hazard) => modelSlot('hazards', `hazard-${code(hazard.code)}`)),
  ...CONTAINER_CONTENTS.map((content) => modelSlot('contents', `content-${code(content.code)}`)),
];

const MODEL_BY_ID: ReadonlyMap<string, ModelSlot> = new Map(
  MODEL_SLOTS.map((slot) => [slot.id, slot]),
);

/** The slot of a model. Throws for an id that is not in the manifest. */
export function modelSlotOf(id: ModelSlotId): ModelSlot {
  const slot = MODEL_BY_ID.get(id);
  if (slot === undefined) throw new RangeError(`No model slot ${id}.`);
  return slot;
}

// Impostors.

/**
 * The models the world draws far away as impostors (`scenes/world/impostor/`): pictures of the
 * model from a ring of views, baked by the asset pipeline from the same Blender export as the
 * model (`tools/asset-pipeline/src/impostor/`, which reads this list). The trees of the region
 * scatter use the tree views; the buildings (Town's, the lots' houses and garages, and the lake
 * landmarks) use the building views of the `town` and `landmarks` groups. The pipeline writes
 * `/assets/impostors/<slot>.json` with the view layout and the names of its KTX2 atlases, and
 * lists the slots it baked in `available-models.generated.json`.
 */
const IMPOSTOR_MODELS = [
  'tree-broadleaf',
  'tree-conifer',
  'tree-palm',
  'house-1',
  'house-2',
  'house-3',
  'house-4',
  'workshop-garage',
  'fuel-station',
  'scrap-shop',
  'museum',
  'lighthouse',
  'quarry-structures',
] as const satisfies readonly NamedModelId[];

export type ImpostorModelId = (typeof IMPOSTOR_MODELS)[number];

export interface ImpostorSlot {
  readonly id: ImpostorModelId;
  /** Path of the impostor's JSON from the site root; its atlases lie next to it. */
  readonly path: string;
  /** False until the pipeline has baked it: the far band then draws nothing. */
  readonly available: boolean;
}

const AVAILABLE_IMPOSTORS: ReadonlySet<string> = new Set(generated.impostors);

export const IMPOSTOR_SLOTS: readonly ImpostorSlot[] = IMPOSTOR_MODELS.map((id) => ({
  id,
  path: `/assets/impostors/${id}.json`,
  available: AVAILABLE_IMPOSTORS.has(id),
}));

/** The impostor of a model slot, or undefined for a slot the region never draws as one. */
export function impostorSlotOf(id: ModelSlotId): ImpostorSlot | undefined {
  return IMPOSTOR_SLOTS.find((slot) => slot.id === id);
}

// Locations.

/**
 * The five fishing locations built in Blender (`assets-src/asset for game/water-scenes/`): the
 * four lakes and the decorative creek under the Village Pond bridge, as `@deeppull/game-data`
 * names them for the game and the asset pipeline. The pipeline writes each one's layout to
 * `/assets/locations/<slug>.json` and its ground to `/assets/models/locations/<slug>.glb`.
 */
export { BRIDGE_CREEK, LOCATION_SLUGS, type LocationSlug } from '@deeppull/game-data';

const AVAILABLE_LOCATIONS: ReadonlySet<string> = new Set(generated.locations);

/** The location of a lake. */
export function lakeLocation(lakeId: LakeId): LocationSlug {
  return lakeLocationSlug(lakeId);
}

/** True once the pipeline wrote the layout and the ground of a location. */
export function locationAvailable(slug: LocationSlug): boolean {
  return AVAILABLE_LOCATIONS.has(slug);
}

/** Path of a location's layout from the site root. */
export function locationPath(slug: LocationSlug): string {
  return `/assets/locations/${slug}.json`;
}

/**
 * The model slot of a lakebed entry or container content, by its catalog code. Direct items use
 * two code blocks, 1 to 48 and 62 to 100 after the hazards (ADR 0022), so the kind comes from the
 * code ranges, not from one threshold.
 */
export function catalogModelId(catalogCode: number): CatalogModelId {
  if (isContentCode(catalogCode)) return `content-${code(catalogCode)}`;
  if (isHazardCode(catalogCode)) return `hazard-${code(catalogCode)}`;
  if (isContainerCode(catalogCode)) return `container-${code(catalogCode)}`;
  return `item-${code(catalogCode)}`;
}

// Sounds.

/**
 * Named sound slots (PRD 16.2 and 16.3) with the channel whose volume they follow, whether
 * they loop, and how many variations exist (`name-1.mp3` and so on; one is picked at random).
 * One-shots may also set `voices` (how many copies of the slot sound at once, default
 * `DEFAULT_SLOT_VOICES`) and `cooldown` (the least seconds between two starts, default 0): a
 * burst of the same sound (a herd bumped, a hail of clicks) never piles up. The ids match the
 * rows of `tools/asset-pipeline/src/elevenlabs/sfx-inventory.ts` one to one (music aside).
 */
const NAMED_SOUNDS = {
  // Character barks, on the voice channel (walking up to a character).
  'bark-merchant': { channel: 'voice', variations: 3, voices: 1, cooldown: 12 },
  'bark-mechanic': { channel: 'voice', variations: 3, voices: 1, cooldown: 12 },
  'bark-fuel-attendant': { channel: 'voice', variations: 3, voices: 1, cooldown: 12 },
  'bark-curator': { channel: 'voice', variations: 3, voices: 1, cooldown: 12 },
  'bark-street-vendor': { channel: 'voice', variations: 3, voices: 1, cooldown: 12 },
  'bark-kid': { channel: 'voice', variations: 3, voices: 1, cooldown: 12 },
  'bark-angler': { channel: 'voice', variations: 3, voices: 1, cooldown: 12 },
  // The player: footsteps by ground, and the player's own voice.
  'footstep-asphalt': { channel: 'sfx', variations: 4, voices: 2, cooldown: 0.15 },
  'footstep-gravel': { channel: 'sfx', variations: 4, voices: 2, cooldown: 0.15 },
  'footstep-grass': { channel: 'sfx', variations: 4, voices: 2, cooldown: 0.15 },
  'footstep-wood': { channel: 'sfx', variations: 4, voices: 2, cooldown: 0.15 },
  'footstep-interior': { channel: 'sfx', variations: 4, voices: 2, cooldown: 0.15 },
  'player-effort': { channel: 'sfx', variations: 3, voices: 1, cooldown: 1.5 },
  'player-cheer': { channel: 'sfx', variations: 3, voices: 1, cooldown: 1.5 },
  'player-sigh': { channel: 'sfx', variations: 2, voices: 1, cooldown: 1.5 },
  'player-startled': { channel: 'sfx', variations: 2, voices: 1, cooldown: 1.5 },
  // Vehicles.
  'engine-starter-car': { channel: 'sfx', loop: true },
  'engine-pickup': { channel: 'sfx', loop: true },
  'engine-heavy-truck': { channel: 'sfx', loop: true },
  'engine-crane-truck': { channel: 'sfx', loop: true },
  'engine-start': { channel: 'sfx', variations: 2, voices: 1, cooldown: 1 },
  'engine-stop': { channel: 'sfx', voices: 1, cooldown: 1 },
  'vehicle-door-open': { channel: 'sfx', variations: 2, voices: 1, cooldown: 0.3 },
  'vehicle-door-close': { channel: 'sfx', variations: 2, voices: 1, cooldown: 0.3 },
  'gear-shift': { channel: 'sfx', variations: 2, voices: 1, cooldown: 0.4 },
  handbrake: { channel: 'sfx', voices: 1, cooldown: 0.4 },
  horn: { channel: 'sfx', voices: 2, cooldown: 0.8 },
  brakes: { channel: 'sfx', voices: 1, cooldown: 2 },
  'tire-skid': { channel: 'sfx', variations: 2, voices: 1, cooldown: 1 },
  'tires-asphalt': { channel: 'sfx', loop: true },
  'tires-gravel': { channel: 'sfx', loop: true },
  'tires-mud': { channel: 'sfx', loop: true },
  // A vehicle hits a tree, a wall, a post, or a rock (`systems/driving/crash.ts`).
  'vehicle-impact': { channel: 'sfx', variations: 3, voices: 2, cooldown: 0.25 },
  'vehicle-hit-car': { channel: 'sfx', variations: 3, voices: 1, cooldown: 0.3 },
  'vehicle-hit-fence': { channel: 'sfx', variations: 2, voices: 1, cooldown: 0.3 },
  'vehicle-hit-post': { channel: 'sfx', variations: 2, voices: 1, cooldown: 0.3 },
  'vehicle-hit-animal': { channel: 'sfx', variations: 2, voices: 1, cooldown: 0.5 },
  'vehicle-hit-person': { channel: 'sfx', variations: 2, voices: 1, cooldown: 0.5 },
  'vehicle-scrape': { channel: 'sfx', loop: true },
  'vehicle-water-splash': { channel: 'sfx', variations: 2, voices: 1, cooldown: 1.5 },
  'traffic-pass': { channel: 'sfx', variations: 3, voices: 1, cooldown: 2.5 },
  refuel: { channel: 'sfx', voices: 1, cooldown: 1 },
  'low-fuel-chime': { channel: 'sfx', voices: 1, cooldown: 5 },
  'tow-truck': { channel: 'sfx', loop: true },
  // Fishing: the magnet changed. (`throw-charge`, the held throw's wind-up, is retired: bug 158.)
  'magnet-switch': { channel: 'sfx', voices: 1, cooldown: 0.2 },
  // Class 1 fishing.
  'rope-swing': { channel: 'sfx', variations: 3 },
  splash: { channel: 'sfx', variations: 4 },
  bubbles: { channel: 'sfx', loop: true },
  'reel-hand': { channel: 'sfx', loop: true },
  // Class 2 and 3 fishing.
  'winch-motor': { channel: 'sfx', loop: true },
  'hydraulic-pump': { channel: 'sfx', loop: true },
  'cable-strain': { channel: 'sfx', variations: 3 },
  // Class 4 fishing.
  'crane-creak': { channel: 'sfx', variations: 3 },
  'electromagnet-hum': { channel: 'sfx', loop: true },
  'metal-clang': { channel: 'sfx', variations: 3, voices: 1, cooldown: 0.3 },
  // Outcomes.
  'magnet-latch': { channel: 'sfx', variations: 3, voices: 1, cooldown: 0.3 },
  'magnet-empty': { channel: 'sfx', variations: 3 },
  'item-surface': { channel: 'sfx', variations: 3 },
  'item-drip': { channel: 'sfx', variations: 2, voices: 1, cooldown: 0.5 },
  'cargo-drop': { channel: 'sfx', variations: 3, voices: 1, cooldown: 0.3 },
  'cargo-full': { channel: 'sfx', voices: 1, cooldown: 0.5 },
  'strain-almost': { channel: 'sfx' },
  'strain-heavy': { channel: 'sfx' },
  'strain-immovable': { channel: 'sfx' },
  'cable-snap': { channel: 'sfx' },
  // Containers.
  'container-rattle': { channel: 'sfx', variations: 3 },
  'hinge-creak': { channel: 'sfx' },
  'safe-door': { channel: 'sfx' },
  'jingle-junk': { channel: 'sfx', voices: 1, cooldown: 0.5 },
  'jingle-common': { channel: 'sfx', voices: 1, cooldown: 0.5 },
  'jingle-uncommon': { channel: 'sfx', voices: 1, cooldown: 0.5 },
  'jingle-rare': { channel: 'sfx', voices: 1, cooldown: 0.5 },
  'jingle-epic': { channel: 'sfx', voices: 1, cooldown: 0.5 },
  'jingle-legendary': { channel: 'sfx', voices: 1, cooldown: 0.5 },
  'map-unfold': { channel: 'sfx' },
  // Detector.
  'detector-sweep': { channel: 'sfx', loop: true },
  'detector-metal': { channel: 'sfx' },
  'detector-valuable': { channel: 'sfx' },
  'detector-empty': { channel: 'sfx' },
  'detector-ready': { channel: 'sfx', voices: 1, cooldown: 1 },
  // Hazards.
  'hazard-alarm': { channel: 'sfx' },
  'hazard-explosion': { channel: 'sfx' },
  'hazard-defuse': { channel: 'sfx' },
  // Town.
  'building-door': { channel: 'sfx', variations: 2, voices: 1, cooldown: 0.5 },
  'door-bell': { channel: 'sfx' },
  scale: { channel: 'sfx' },
  sell: { channel: 'sfx' },
  buy: { channel: 'sfx' },
  'level-up': { channel: 'sfx', voices: 1, cooldown: 0.5 },
  'cosmetic-equip': { channel: 'sfx' },
  'board-pin': { channel: 'sfx', voices: 1, cooldown: 0.5 },
  // Museum.
  stamp: { channel: 'sfx' },
  'case-glass': { channel: 'sfx' },
  'plaque-fanfare': { channel: 'sfx', voices: 1, cooldown: 1 },
  'set-complete': { channel: 'sfx', voices: 1, cooldown: 1 },
  // Interface.
  'ui-click': { channel: 'sfx', variations: 3, voices: 2, cooldown: 0.04 },
  'ui-hover': { channel: 'sfx', voices: 1, cooldown: 0.06 },
  'ui-denied': { channel: 'sfx', voices: 1, cooldown: 0.35 },
  toast: { channel: 'sfx', voices: 1, cooldown: 0.5 },
  'waypoint-set': { channel: 'sfx', voices: 1, cooldown: 0.2 },
  'tx-success': { channel: 'sfx' },
  'tx-failed': { channel: 'sfx' },
  'panel-open': { channel: 'sfx' },
  'panel-close': { channel: 'sfx' },
  'badge-unlocked': { channel: 'sfx', voices: 1, cooldown: 1 },
  'mission-complete': { channel: 'sfx' },
  // Animals (`systems/audio/animal-sounds.ts`).
  'animal-duck': { channel: 'sfx', variations: 3, voices: 1, cooldown: 1.5 },
  'animal-chicken': { channel: 'sfx', variations: 3, voices: 1, cooldown: 1.5 },
  'animal-chicken-squawk': { channel: 'sfx', variations: 2, voices: 1, cooldown: 1 },
  'animal-buffalo': { channel: 'sfx', voices: 1, cooldown: 2 },
  'animal-dog': { channel: 'sfx', variations: 3, voices: 1, cooldown: 2 },
  'animal-dog-yelp': { channel: 'sfx', variations: 2, voices: 1, cooldown: 0.8 },
  'animal-cat': { channel: 'sfx', variations: 3, voices: 1, cooldown: 2 },
  'animal-cat-hiss': { channel: 'sfx', voices: 1, cooldown: 1 },
  'animal-deer': { channel: 'sfx', variations: 2, voices: 1, cooldown: 1.5 },
  'animal-mouse-deer': { channel: 'sfx', variations: 2, voices: 1, cooldown: 1.5 },
  'animal-eagle': { channel: 'sfx', variations: 2, voices: 1, cooldown: 3 },
  'animal-macaque': { channel: 'sfx', variations: 2, voices: 1, cooldown: 1.5 },
  'animal-kingfisher': { channel: 'sfx', variations: 2, voices: 1, cooldown: 2 },
  // Hurt animals (`systems/wildlife/animal-hurt.ts`): one cry per hit, a quiet whimper while
  // they limp, and the startle and idle calls of the species that had none.
  'animal-dog-hurt': { channel: 'sfx', variations: 3, voices: 1, cooldown: 1.5 },
  'animal-dog-whimper': { channel: 'sfx', variations: 3, voices: 2, cooldown: 1 },
  'animal-cat-hurt': { channel: 'sfx', variations: 3, voices: 1, cooldown: 1.5 },
  'animal-cat-whimper': { channel: 'sfx', variations: 2, voices: 2, cooldown: 1 },
  'animal-chicken-hurt': { channel: 'sfx', variations: 3, voices: 1, cooldown: 1.5 },
  'animal-duck-hurt': { channel: 'sfx', variations: 2, voices: 1, cooldown: 1.5 },
  'animal-buffalo-hurt': { channel: 'sfx', variations: 2, voices: 1, cooldown: 2 },
  'animal-buffalo-whimper': { channel: 'sfx', variations: 2, voices: 1, cooldown: 2 },
  'animal-buffalo-idle': { channel: 'sfx', variations: 2, voices: 1, cooldown: 3 },
  'animal-buffalo-startle': { channel: 'sfx', variations: 2, voices: 1, cooldown: 1.5 },
  'animal-deer-hurt': { channel: 'sfx', variations: 3, voices: 1, cooldown: 1.5 },
  'animal-deer-whimper': { channel: 'sfx', variations: 2, voices: 2, cooldown: 1 },
  'animal-deer-idle': { channel: 'sfx', variations: 2, voices: 1, cooldown: 3 },
  'animal-mouse-deer-hurt': { channel: 'sfx', variations: 2, voices: 1, cooldown: 1.5 },
  'animal-mouse-deer-whimper': { channel: 'sfx', variations: 2, voices: 2, cooldown: 1 },
  'animal-mouse-deer-idle': { channel: 'sfx', variations: 2, voices: 1, cooldown: 3 },
  'animal-eagle-hurt': { channel: 'sfx', variations: 2, voices: 1, cooldown: 1.5 },
  'animal-macaque-hurt': { channel: 'sfx', variations: 3, voices: 1, cooldown: 1.5 },
  'animal-macaque-whimper': { channel: 'sfx', variations: 2, voices: 2, cooldown: 1 },
  'animal-monitor-lizard-startle': { channel: 'sfx', variations: 2, voices: 1, cooldown: 1.5 },
  'animal-monitor-lizard-hurt': { channel: 'sfx', variations: 2, voices: 1, cooldown: 1.5 },
  'animal-monitor-lizard-idle': { channel: 'sfx', variations: 2, voices: 1, cooldown: 3 },
  'animal-kingfisher-hurt': { channel: 'sfx', variations: 2, voices: 1, cooldown: 1.5 },
  'animal-chicken-whimper': { channel: 'sfx', variations: 2, voices: 2, cooldown: 1 },
  'animal-duck-whimper': { channel: 'sfx', variations: 2, voices: 2, cooldown: 1 },
  'animal-eagle-whimper': { channel: 'sfx', variations: 2, voices: 1, cooldown: 1 },
  'animal-kingfisher-whimper': { channel: 'sfx', variations: 2, voices: 1, cooldown: 1 },
  'animal-monitor-lizard-whimper': { channel: 'sfx', variations: 2, voices: 2, cooldown: 1 },
  'wing-flutter-distress': { channel: 'sfx', variations: 2, voices: 2, cooldown: 0.8 },
  'bird-calls': { channel: 'sfx', variations: 3, voices: 1, cooldown: 3 },
  'wing-flaps': { channel: 'sfx', voices: 1, cooldown: 1 },
  'twig-snap': { channel: 'sfx', voices: 1, cooldown: 1 },
  // The player in the water (`entities/player/swim-step.ts`): going in, wading, the strokes, and
  // climbing out onto a dock.
  'water-entry': { channel: 'sfx', variations: 3, voices: 1, cooldown: 0.8 },
  'water-wade': { channel: 'sfx', loop: true },
  'swim-stroke': { channel: 'sfx', variations: 3, voices: 1, cooldown: 0.35 },
  'water-climb-out': { channel: 'sfx', voices: 1, cooldown: 1 },
  // Leaves when the player runs or the vehicle drives through a bush or reeds
  // (`scenes/world/FoliageRig.tsx`).
  'foliage-rustle': { channel: 'sfx', variations: 3, voices: 1, cooldown: 0.6 },
  // Weather now and then, and the vehicle's roof in the rain.
  'rain-cabin': { channel: 'ambience', loop: true },
  thunder: { channel: 'ambience', variations: 3, voices: 1, cooldown: 8 },
  'wind-gust': { channel: 'ambience', variations: 3, voices: 1, cooldown: 6 },
  // Ambience per area (PRD 16.3).
  'ambience-town': { channel: 'ambience', loop: true },
  'ambience-village-pond': { channel: 'ambience', loop: true },
  'ambience-forest-lake': { channel: 'ambience', loop: true },
  'ambience-city-river': { channel: 'ambience', loop: true },
  'ambience-quarry-lake': { channel: 'ambience', loop: true },
  'ambience-interior': { channel: 'ambience', loop: true },
  'ambience-museum': { channel: 'ambience', loop: true },
  'ambience-night': { channel: 'ambience', loop: true },
  'ambience-rain': { channel: 'ambience', loop: true },
  // Positional world sounds (PRD 16.1).
  waterfall: { channel: 'ambience', loop: true },
  'quarry-crusher': { channel: 'ambience', loop: true },
  // Audio v2 (`systems/audio/vehicle-audio.ts`): the engine of each vehicle type in layers,
  // crossfaded by its revs and load, and the tires rolling on each surface.
  'engine-car-idle': { channel: 'sfx', loop: true },
  'engine-car-low': { channel: 'sfx', loop: true },
  'engine-car-mid': { channel: 'sfx', loop: true },
  'engine-car-high': { channel: 'sfx', loop: true },
  'engine-car-offload': { channel: 'sfx', loop: true },
  'engine-pickup-idle': { channel: 'sfx', loop: true },
  'engine-pickup-low': { channel: 'sfx', loop: true },
  'engine-pickup-mid': { channel: 'sfx', loop: true },
  'engine-pickup-high': { channel: 'sfx', loop: true },
  'engine-pickup-offload': { channel: 'sfx', loop: true },
  'engine-heavy-truck-idle': { channel: 'sfx', loop: true },
  'engine-heavy-truck-low': { channel: 'sfx', loop: true },
  'engine-heavy-truck-mid': { channel: 'sfx', loop: true },
  'engine-heavy-truck-high': { channel: 'sfx', loop: true },
  'engine-heavy-truck-offload': { channel: 'sfx', loop: true },
  'engine-crane-idle': { channel: 'sfx', loop: true },
  'engine-crane-low': { channel: 'sfx', loop: true },
  'engine-crane-mid': { channel: 'sfx', loop: true },
  'engine-crane-high': { channel: 'sfx', loop: true },
  'engine-crane-offload': { channel: 'sfx', loop: true },
  'tire-roll-asphalt': { channel: 'sfx', loop: true },
  'tire-roll-gravel': { channel: 'sfx', loop: true },
  'tire-roll-grass': { channel: 'sfx', loop: true },
  'tire-roll-mud': { channel: 'sfx', loop: true },
  // The player's vehicle as it moves: revs, gears, suspension, surfaces, lights, and rattles.
  'engine-rev-up': { channel: 'sfx', variations: 2, voices: 1, cooldown: 1.5 },
  'engine-decel-pops': { channel: 'sfx', variations: 3, voices: 1, cooldown: 2 },
  'transmission-whine': { channel: 'sfx', loop: true },
  'wind-speed': { channel: 'sfx', loop: true },
  'suspension-bump': { channel: 'sfx', variations: 3, voices: 2, cooldown: 0.25 },
  'suspension-land': { channel: 'sfx', variations: 2, voices: 1, cooldown: 0.5 },
  'bottom-out': { channel: 'sfx', variations: 2, voices: 1, cooldown: 0.5 },
  'gravel-spray': { channel: 'sfx', variations: 2, voices: 1, cooldown: 0.3 },
  'mud-squelch': { channel: 'sfx', variations: 2, voices: 1, cooldown: 0.3 },
  'puddle-splash': { channel: 'sfx', variations: 3, voices: 1, cooldown: 0.6 },
  'brake-squeal-low': { channel: 'sfx', variations: 2, voices: 1, cooldown: 3 },
  'reverse-beep': { channel: 'sfx', loop: true },
  'headlight-switch': { channel: 'sfx', voices: 1, cooldown: 0.5 },
  wiper: { channel: 'sfx', variations: 2, voices: 1, cooldown: 0.5 },
  'cargo-rattle': { channel: 'sfx', loop: true },
  'roof-rack-rattle': { channel: 'sfx', loop: true },
  'engine-cooling-tick': { channel: 'sfx', voices: 1, cooldown: 5 },
  'seatbelt-and-key': { channel: 'sfx', variations: 2, voices: 1, cooldown: 1 },
  // The brakes and the grip (`systems/audio/brake-sounds.ts`): seamless loops steered by the
  // brake pressure and the grip the tires use, and the moments of a stop.
  'brake-pad-loop': { channel: 'sfx', loop: true },
  'tire-squeal-loop': { channel: 'sfx', loop: true },
  'tire-slide-gravel': { channel: 'sfx', loop: true },
  'tire-slide-grass': { channel: 'sfx', loop: true },
  'vehicle-settle-creak': { channel: 'sfx', variations: 3, voices: 1, cooldown: 1.5 },
  'reverse-engage-clunk': { channel: 'sfx', variations: 2, voices: 1, cooldown: 0.6 },
  'handbrake-release': { channel: 'sfx', variations: 2, voices: 1, cooldown: 0.4 },
  // The ambient traffic, positional per car (`systems/audio/traffic-audio.ts`).
  'traffic-engine-loop': { channel: 'sfx', loop: true, variations: 4 },
  'traffic-pass-fast': { channel: 'sfx', variations: 3, voices: 2, cooldown: 1.5 },
  'traffic-brake': { channel: 'sfx', variations: 2, voices: 2, cooldown: 2 },
  'traffic-horn-short': { channel: 'sfx', variations: 2, voices: 2, cooldown: 1.5 },
  'traffic-horn-angry': { channel: 'sfx', variations: 2, voices: 1, cooldown: 3 },
  'traffic-idle': { channel: 'sfx', loop: true },
  'traffic-door': { channel: 'sfx', variations: 2, voices: 1, cooldown: 1 },
  'distant-traffic': { channel: 'ambience', loop: true },
  // What the vehicle strikes, by material and impulse, and what it scrapes along
  // (`systems/audio/impact-sounds.ts`).
  'impact-metal-light': { channel: 'sfx', variations: 3, voices: 2, cooldown: 0.12 },
  'impact-metal-heavy': { channel: 'sfx', variations: 3, voices: 2, cooldown: 0.25 },
  'impact-wood': { channel: 'sfx', variations: 3, voices: 2, cooldown: 0.15 },
  'impact-glass': { channel: 'sfx', variations: 3, voices: 1, cooldown: 0.5 },
  'impact-stone': { channel: 'sfx', variations: 3, voices: 2, cooldown: 0.15 },
  'impact-bush': { channel: 'sfx', variations: 3, voices: 1, cooldown: 0.4 },
  'impact-tree': { channel: 'sfx', variations: 3, voices: 1, cooldown: 0.4 },
  'scrape-loop-metal': { channel: 'sfx', loop: true },
  'scrape-loop-wood': { channel: 'sfx', loop: true },
  'debris-tinkle': { channel: 'sfx', variations: 2, voices: 1, cooldown: 0.8 },
  'hubcap-roll': { channel: 'sfx', variations: 2, voices: 1, cooldown: 3 },
  // The player's feet on the walk's foot contacts, jumps, and landings
  // (`systems/audio/footstep-sounds.ts`).
  'footstep-run-asphalt': { channel: 'sfx', variations: 4, voices: 2, cooldown: 0.12 },
  'footstep-run-gravel': { channel: 'sfx', variations: 4, voices: 2, cooldown: 0.12 },
  'footstep-run-grass': { channel: 'sfx', variations: 4, voices: 2, cooldown: 0.12 },
  'footstep-run-wood': { channel: 'sfx', variations: 4, voices: 2, cooldown: 0.12 },
  'jump-grunt': { channel: 'sfx', variations: 3, voices: 1, cooldown: 0.6 },
  'land-soft': { channel: 'sfx', variations: 3, voices: 1, cooldown: 0.3 },
  'land-hard': { channel: 'sfx', variations: 3, voices: 1, cooldown: 0.5 },
  'footstep-shallow-water': { channel: 'sfx', variations: 4, voices: 2, cooldown: 0.15 },
  'clothing-rustle': { channel: 'sfx', variations: 3, voices: 1, cooldown: 0.8 },
  'breath-tired': { channel: 'sfx', variations: 2, voices: 1, cooldown: 4 },
  // The magnet's way out, down, and back up (`systems/audio/fishing-sounds.ts`).
  'line-whizz': { channel: 'sfx', variations: 3, voices: 1, cooldown: 0.8 },
  'splash-small': { channel: 'sfx', variations: 3, voices: 1, cooldown: 0.4 },
  'splash-medium': { channel: 'sfx', variations: 3, voices: 1, cooldown: 0.4 },
  'splash-large': { channel: 'sfx', variations: 3, voices: 1, cooldown: 0.4 },
  'underwater-thunk': { channel: 'sfx', variations: 3, voices: 1, cooldown: 0.6 },
  'cable-creak-strain': { channel: 'sfx', loop: true },
  'drip-loop': { channel: 'sfx', loop: true },
  'item-rattle-in-hand': { channel: 'sfx', variations: 3, voices: 1, cooldown: 1 },
  // Nature and Town life around the listener (`systems/audio/nature-sounds.ts`).
  'crickets-night': { channel: 'ambience', loop: true },
  'frogs-pond': { channel: 'ambience', loop: true },
  'water-lap-shore': { channel: 'ambience', loop: true },
  'jetty-creak': { channel: 'ambience', variations: 3, voices: 2, cooldown: 0.4 },
  'leaves-wind': { channel: 'ambience', loop: true },
  'rain-on-roof': { channel: 'ambience', loop: true },
  'rain-on-water': { channel: 'ambience', loop: true },
  'rain-on-leaves': { channel: 'ambience', loop: true },
  'thunder-distant': { channel: 'ambience', variations: 3, voices: 1, cooldown: 8 },
  'thunder-close': { channel: 'ambience', variations: 2, voices: 1, cooldown: 10 },
  'river-flow': { channel: 'ambience', loop: true },
  'insects-day': { channel: 'ambience', loop: true },
  'owl-night': { channel: 'ambience', variations: 2, voices: 1, cooldown: 12 },
  'rooster-morning': { channel: 'ambience', variations: 2, voices: 1, cooldown: 20 },
  'distant-dog': { channel: 'ambience', variations: 3, voices: 1, cooldown: 8 },
  'crowd-murmur': { channel: 'ambience', loop: true },
  'shop-door-bell': { channel: 'sfx', variations: 2, voices: 1, cooldown: 0.8 },
  'market-clatter': { channel: 'ambience', loop: true },
  'lamp-buzz': { channel: 'sfx', loop: true },
  'flag-flap': { channel: 'ambience', loop: true },
  'wind-chime': { channel: 'ambience', variations: 2, voices: 1, cooldown: 6 },
  // Music per area (PRD 16.3).
  'music-town': { channel: 'music', loop: true },
  'music-village-pond': { channel: 'music', loop: true },
  'music-forest-lake': { channel: 'music', loop: true },
  'music-city-river': { channel: 'music', loop: true },
  'music-quarry-lake': { channel: 'music', loop: true },
  'music-interior': { channel: 'music', loop: true },
  'music-museum': { channel: 'music', loop: true },
} as const satisfies Record<string, NamedSound>;

interface NamedSound {
  readonly channel: VolumeChannel;
  readonly loop?: boolean;
  readonly variations?: number;
  readonly voices?: number;
  readonly cooldown?: number;
}

export type SoundSlotId = keyof typeof NAMED_SOUNDS;

/** Copies of one one-shot slot that sound at once when the slot sets no `voices`. */
export const DEFAULT_SLOT_VOICES = 3;

export interface SoundSlot {
  readonly id: SoundSlotId;
  readonly channel: VolumeChannel;
  readonly loop: boolean;
  /** Paths of the MP3 variations from the site root, under `/assets/audio/`. */
  readonly files: readonly string[];
  /** False until the files exist: the slot stays silent. */
  readonly available: boolean;
  /** How many copies of this one-shot may sound at once. */
  readonly voices: number;
  /** The least seconds between two starts of this one-shot. */
  readonly cooldown: number;
}

/**
 * The ids whose every file the asset pipeline has written (`audio:build` of
 * `@deeppull/asset-pipeline` lists them in `available-sounds.generated.json`): sound slots under
 * `sounds`, spoken lines under `voice`. Ids the game does not know are ignored.
 */
const AVAILABLE_SOUNDS: ReadonlySet<string> = new Set(availableAudio.sounds);
const AVAILABLE_VOICE_LINES: ReadonlySet<string> = new Set(availableAudio.voice);

const SOUND_FOLDERS: Readonly<Record<VolumeChannel, string>> = {
  sfx: 'sfx',
  ambience: 'ambience',
  music: 'music',
  voice: 'voice',
};

export const SOUND_SLOTS: readonly SoundSlot[] = Object.entries(NAMED_SOUNDS).map(
  ([id, sound]: [string, NamedSound]) => {
    const variations = sound.variations ?? 1;
    const folder = `/assets/audio/${SOUND_FOLDERS[sound.channel]}`;
    return {
      id: id as SoundSlotId,
      channel: sound.channel,
      loop: sound.loop ?? false,
      files:
        variations === 1
          ? [`${folder}/${id}.mp3`]
          : Array.from({ length: variations }, (_, index) => `${folder}/${id}-${index + 1}.mp3`),
      available: AVAILABLE_SOUNDS.has(id),
      voices: sound.voices ?? DEFAULT_SLOT_VOICES,
      cooldown: sound.cooldown ?? 0,
    };
  },
);

/** Whether a string names a sound slot of the game. */
export function isSoundSlotId(id: string): id is SoundSlotId {
  return Object.hasOwn(NAMED_SOUNDS, id);
}

/**
 * The file of a spoken line (`VOICE_LINES` of `@deeppull/game-data`), or undefined while it was
 * not delivered: the subtitle then shows without a voice and nothing is requested.
 */
export function voiceLineFile(lineId: string): string | undefined {
  return AVAILABLE_VOICE_LINES.has(lineId) ? `/assets/audio/voice/${lineId}.mp3` : undefined;
}

/** Whether any spoken line was delivered. */
export const HAS_VOICE_LINES = AVAILABLE_VOICE_LINES.size > 0;

const SOUND_BY_ID: ReadonlyMap<string, SoundSlot> = new Map(
  SOUND_SLOTS.map((slot) => [slot.id, slot]),
);

export function soundSlotOf(id: SoundSlotId): SoundSlot {
  const slot = SOUND_BY_ID.get(id);
  if (slot === undefined) throw new RangeError(`No sound slot ${id}.`);
  return slot;
}

/** The files a sound may play: none while the slot is not available, so it stays silent. */
export function soundFiles(id: SoundSlotId): readonly string[] {
  const slot = soundSlotOf(id);
  return slot.available ? slot.files : [];
}

/** The URL of an asset path, below the base the site is served from. */
export function assetUrl(path: string): string {
  return `${import.meta.env.BASE_URL}${path.replace(/^\//, '')}`;
}
