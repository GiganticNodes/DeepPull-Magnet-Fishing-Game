import {
  CONTAINER_CONTENTS,
  CONTAINERS,
  COSMETICS,
  DIRECT_ITEMS,
  HAZARDS,
  lakeLocationSlug,
  type LakeId,
  type LocationSlug,
} from '@deeppull/game-data';

import type { VolumeChannel } from '../state/settings-store.ts';
import generated from './available-models.generated.json' with { type: 'json' };

/**
 * Every model and sound the world can show or play (PRD 15.3 groups 1 to 16, PRD 16.2 and
 * 16.3), with the path its file will have under `apps/web/public/assets/` (open world plan
 * ruling 6). A model slot is `available` once `tools/asset-pipeline` has written its file: the
 * pipeline lists the slots and locations it wrote in `available-models.generated.json`, which
 * this module reads. A sound slot is available once its id is added to `AVAILABLE_SOUNDS`
 * below. Until then a model slot renders the primitive placeholder of the scene that uses it, a
 * sound slot stays silent, and no request is made for the missing file. Data only: the loaders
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

/** The model slot of a lakebed entry or container content, by its catalog code. */
export function catalogModelId(catalogCode: number): CatalogModelId {
  if (catalogCode >= 101) return `content-${code(catalogCode)}`;
  if (catalogCode >= 58) return `hazard-${code(catalogCode)}`;
  if (catalogCode >= 49) return `container-${code(catalogCode)}`;
  return `item-${code(catalogCode)}`;
}

// Sounds.

/**
 * Named sound slots (PRD 16.2 and 16.3) with the channel whose volume they follow, whether
 * they loop, and how many variations exist (`name-1.mp3` and so on; one is picked at random).
 */
const NAMED_SOUNDS = {
  // Vehicles.
  'engine-starter-car': { channel: 'sfx', loop: true },
  'engine-pickup': { channel: 'sfx', loop: true },
  'engine-heavy-truck': { channel: 'sfx', loop: true },
  'engine-crane-truck': { channel: 'sfx', loop: true },
  horn: { channel: 'sfx' },
  brakes: { channel: 'sfx' },
  // A vehicle hits a tree, a wall, a post, or a rock (`systems/driving/crash.ts`).
  'vehicle-impact': { channel: 'sfx', variations: 3 },
  'tires-gravel': { channel: 'sfx', loop: true },
  'tires-mud': { channel: 'sfx', loop: true },
  refuel: { channel: 'sfx' },
  'low-fuel-chime': { channel: 'sfx' },
  'tow-truck': { channel: 'sfx', loop: true },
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
  'metal-clang': { channel: 'sfx', variations: 3 },
  // Outcomes.
  'magnet-empty': { channel: 'sfx', variations: 3 },
  'item-surface': { channel: 'sfx', variations: 3 },
  'cargo-full': { channel: 'sfx' },
  'strain-almost': { channel: 'sfx' },
  'strain-heavy': { channel: 'sfx' },
  'strain-immovable': { channel: 'sfx' },
  'cable-snap': { channel: 'sfx' },
  // Containers.
  'container-rattle': { channel: 'sfx', variations: 3 },
  'hinge-creak': { channel: 'sfx' },
  'safe-door': { channel: 'sfx' },
  'jingle-junk': { channel: 'sfx' },
  'jingle-common': { channel: 'sfx' },
  'jingle-uncommon': { channel: 'sfx' },
  'jingle-rare': { channel: 'sfx' },
  'jingle-epic': { channel: 'sfx' },
  'jingle-legendary': { channel: 'sfx' },
  'map-unfold': { channel: 'sfx' },
  // Detector.
  'detector-sweep': { channel: 'sfx', loop: true },
  'detector-metal': { channel: 'sfx' },
  'detector-valuable': { channel: 'sfx' },
  'detector-empty': { channel: 'sfx' },
  'detector-ready': { channel: 'sfx' },
  // Hazards.
  'hazard-alarm': { channel: 'sfx' },
  'hazard-explosion': { channel: 'sfx' },
  'hazard-defuse': { channel: 'sfx' },
  // Town.
  'door-bell': { channel: 'sfx' },
  scale: { channel: 'sfx' },
  sell: { channel: 'sfx' },
  buy: { channel: 'sfx' },
  'level-up': { channel: 'sfx' },
  'cosmetic-equip': { channel: 'sfx' },
  'board-pin': { channel: 'sfx' },
  // Museum.
  stamp: { channel: 'sfx' },
  'case-glass': { channel: 'sfx' },
  'plaque-fanfare': { channel: 'sfx' },
  'set-complete': { channel: 'sfx' },
  // Interface.
  'ui-click': { channel: 'sfx', variations: 3 },
  'ui-hover': { channel: 'sfx' },
  'tx-success': { channel: 'sfx' },
  'tx-failed': { channel: 'sfx' },
  'panel-open': { channel: 'sfx' },
  'panel-close': { channel: 'sfx' },
  'badge-unlocked': { channel: 'sfx' },
  'mission-complete': { channel: 'sfx' },
  // Animals.
  'animal-duck': { channel: 'sfx', variations: 3 },
  'animal-chicken': { channel: 'sfx', variations: 3 },
  'animal-buffalo': { channel: 'sfx' },
  'bird-calls': { channel: 'sfx', variations: 3 },
  'wing-flaps': { channel: 'sfx' },
  'twig-snap': { channel: 'sfx' },
  // The player in the water (`entities/player/swim-step.ts`): going in, wading, the strokes, and
  // climbing out onto a dock.
  'water-entry': { channel: 'sfx', variations: 3 },
  'water-wade': { channel: 'sfx', loop: true },
  'swim-stroke': { channel: 'sfx', variations: 3 },
  'water-climb-out': { channel: 'sfx' },
  // Leaves when the player runs or the vehicle drives through a bush or reeds
  // (`scenes/world/FoliageRig.tsx`).
  'foliage-rustle': { channel: 'sfx', variations: 3 },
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
  // Music per area (PRD 16.3).
  'music-town': { channel: 'music', loop: true },
  'music-village-pond': { channel: 'music', loop: true },
  'music-forest-lake': { channel: 'music', loop: true },
  'music-city-river': { channel: 'music', loop: true },
  'music-quarry-lake': { channel: 'music', loop: true },
  'music-interior': { channel: 'music', loop: true },
  'music-museum': { channel: 'music', loop: true },
} as const satisfies Record<
  string,
  { readonly channel: VolumeChannel; readonly loop?: boolean; readonly variations?: number }
>;

export type SoundSlotId = keyof typeof NAMED_SOUNDS;

export interface SoundSlot {
  readonly id: SoundSlotId;
  readonly channel: VolumeChannel;
  readonly loop: boolean;
  /** Paths of the MP3 variations from the site root, under `/assets/audio/`. */
  readonly files: readonly string[];
  /** False until the files exist: the slot stays silent. */
  readonly available: boolean;
}

/** Sound slots whose files the asset pipeline has written. Add an id when its files land. */
const AVAILABLE_SOUNDS: ReadonlySet<SoundSlotId> = new Set<SoundSlotId>([]);

const SOUND_FOLDERS: Readonly<Record<VolumeChannel, string>> = {
  sfx: 'sfx',
  ambience: 'ambience',
  music: 'music',
};

export const SOUND_SLOTS: readonly SoundSlot[] = Object.entries(NAMED_SOUNDS).map(
  ([id, sound]: [string, { channel: VolumeChannel; loop?: boolean; variations?: number }]) => {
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
      available: AVAILABLE_SOUNDS.has(id as SoundSlotId),
    };
  },
);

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
