import type { SoundSlotId } from '../../assets/manifest.ts';
import type { VolumeChannel } from '../../state/settings-store.ts';

/**
 * The mix of the game (audio v2): fixed bus trims under the settings sliders, the category of
 * every sound with its voice limit, priority, and small random variation, and how far the other
 * channels duck while a character speaks. Pure.
 *
 * The trims make the whole game quieter and balanced without moving the sliders: effects sit
 * about 6 dB under their slider, ambience about 8 dB, music about 6 dB, and voices stay at
 * their slider, so a spoken line is always clearly over the world. The source files are
 * normalized per category by the asset pipeline (footsteps about -32 LUFS, impacts about -20,
 * voices about -18), so these trims only set the bus balance.
 */

/** The fixed gain of each channel after its slider. */
export const BUS_TRIM: Readonly<Record<VolumeChannel, number>> = {
  music: 0.5,
  sfx: 0.5,
  ambience: 0.4,
  voice: 1,
};

/** How far each channel ducks while a character speaks (gain while speaking). */
export const DUCK_GAIN: Readonly<Record<VolumeChannel, number>> = {
  music: 0.4,
  sfx: 0.5,
  ambience: 0.6,
  voice: 1,
};

/** Seconds a duck takes to come in and to let go. */
export const DUCK_ATTACK_SECONDS = 0.12;
export const DUCK_RELEASE_SECONDS = 0.6;

/** Decibels as a linear gain. */
export function dbToGain(db: number): number {
  return 10 ** (db / 20);
}

/** A linear gain in decibels (very small gains read as -180 dB, not minus infinity). */
export function gainToDb(gain: number): number {
  return 20 * Math.log10(Math.max(gain, 1e-9));
}

/**
 * The level of the whole mix at the speakers, under the limiter, dB. The first mix ran through
 * a soft compressor whose make-up gain lifted everything by this much (measured 1.96 dB); the
 * game was balanced by ear at that level, so the true limiter that replaced it keeps it.
 */
export const OUTPUT_TRIM_DB = 2;

/**
 * A limiter: a Web Audio compressor with a hard knee (a knee of 0) and a high ratio, so the
 * browser's make-up gain is known exactly and taken back (`limiterMakeupDb`).
 */
export interface LimiterSettings {
  readonly thresholdDb: number;
  readonly ratio: number;
  /** Seconds. */
  readonly attack: number;
  /** Seconds. */
  readonly release: number;
}

/**
 * The limiter on the effects bus, before the master slider: one hard crash at the default
 * volumes stays just under it, so it only takes the peaks of hits that stack (the crunch, the
 * glass, and the body at once) or of raised sliders, and a crash can be loud without clipping.
 */
export const SFX_LIMITER: LimiterSettings = {
  thresholdDb: -6,
  ratio: 12,
  attack: 0.002,
  release: 0.2,
};

/** The last stage before the speakers: nothing the mix sums to passes about -1 dBFS. */
export const MASTER_LIMITER: LimiterSettings = {
  thresholdDb: -1,
  ratio: 20,
  attack: 0.001,
  release: 0.12,
};

/**
 * The make-up gain a Web Audio compressor adds on its own, dB. The specification's make-up is
 * (1 / curve(1))^0.6, and a hard knee maps 0 dBFS to `threshold * (1 - 1 / ratio)` dB, so the
 * make-up is `-0.6 * threshold * (1 - 1 / ratio)` dB. The limiters take it back with a gain
 * after them, so below their threshold they leave the level as it is.
 */
export function limiterMakeupDb(settings: LimiterSettings): number {
  return -0.6 * settings.thresholdDb * (1 - 1 / settings.ratio);
}

/**
 * The player's vehicle (agent 107: the engine and the crashes were too quiet). The chase camera,
 * where the ears are, rides 9 to 12 m behind the vehicle and pulls back with speed; a reference
 * distance of 5 m made the engine fade as the car went faster. From 12 m the vehicle is heard
 * at full level from the chase camera and only fades once the player walks away from it.
 */
export const VEHICLE_MIX = {
  /** Meters up to which the vehicle's own sounds play at full level. */
  refDistance: 12,
  /** The engine layers over the rest of the vehicle (tires, wind, rattles), dB. */
  engineGainDb: 8,
  /** A gentle low shelf on the engine for the body of the exhaust: corner hertz and dB. */
  lowShelfHz: 160,
  lowShelfDb: 4,
  /** The scrape of the hull along a wall, over the tires and the wind, dB. */
  scrapeGainDb: 4,
  /**
   * The brakes and the grip (the pads, the scrub and squeal of the tires, the ABS) over the tires
   * and the wind, dB: braking takes the throttle off, so the engine drops back while they sound,
   * but at 0 dB a firm stop was still about 12 dB under the engine bus and went unheard.
   */
  brakeGainDb: 6,
} as const;

/** Meters up to which getting in and out (doors, the key) plays at full level: on foot, close. */
export const BOARDING_REF_DISTANCE = 5;

/** What kind of sound a slot is, for limits, priority, and variation. */
export type SoundCategory =
  | 'voice'
  | 'jingle'
  | 'ui'
  | 'impact'
  | 'fishing'
  | 'vehicle'
  | 'player'
  | 'traffic'
  | 'animal'
  | 'nature'
  | 'town';

export interface CategoryRule {
  /** One-shots of the category sounding at once; the oldest gives way to a new one. */
  readonly voices: number;
  /** A full mix drops the lowest priority first; a sound never steals from a higher one. */
  readonly priority: number;
  /** Random pitch, a share either way (0.05 is up to 5 % higher or lower). */
  readonly pitch: number;
  /** Random loudness, a share down from the asked level (0.15 is up to 15 % quieter). */
  readonly level: number;
}

export const CATEGORY_RULES: Readonly<Record<SoundCategory, CategoryRule>> = {
  voice: { voices: 2, priority: 100, pitch: 0, level: 0 },
  // Two at once: a Legendary reveal's sparkle (`badge-unlocked`) or a mission claimed during a
  // sting no longer cuts the tier's jingle off (bug 157).
  jingle: { voices: 2, priority: 90, pitch: 0, level: 0 },
  impact: { voices: 4, priority: 80, pitch: 0.04, level: 0.1 },
  fishing: { voices: 5, priority: 75, pitch: 0.04, level: 0.1 },
  ui: { voices: 3, priority: 70, pitch: 0.02, level: 0.05 },
  vehicle: { voices: 4, priority: 60, pitch: 0.03, level: 0.1 },
  player: { voices: 4, priority: 50, pitch: 0.05, level: 0.18 },
  traffic: { voices: 4, priority: 40, pitch: 0.04, level: 0.12 },
  animal: { voices: 3, priority: 35, pitch: 0.06, level: 0.15 },
  nature: { voices: 3, priority: 30, pitch: 0.04, level: 0.15 },
  town: { voices: 3, priority: 30, pitch: 0.03, level: 0.12 },
};

/**
 * The gain of each category's one-shots over their bus, dB. Only the crashes of the player's
 * vehicle are lifted: their files peak at -3 dBTP, which held them at a quiet level, and the
 * effects limiter now keeps the loud ones from clipping.
 */
export const CATEGORY_GAIN_DB: Readonly<Record<SoundCategory, number>> = {
  voice: 0,
  jingle: 0,
  impact: 9,
  fishing: 0,
  ui: 0,
  vehicle: 0,
  player: 0,
  traffic: 0,
  animal: 0,
  nature: 0,
  town: 0,
};

/** The linear gain of a category's one-shots over their bus. */
export function categoryGain(category: SoundCategory): number {
  const db = CATEGORY_GAIN_DB[category];
  return db === 0 ? 1 : dbToGain(db);
}

/** One-shots playing or loading at once over every category. */
export const MAX_ONE_SHOTS = 16;

const EXACT: Readonly<Record<string, SoundCategory>> = {
  'player-cheer': 'voice',
  'player-sigh': 'voice',
  'player-effort': 'voice',
  'player-startled': 'voice',
  'level-up': 'jingle',
  'mission-complete': 'jingle',
  'plaque-fanfare': 'jingle',
  'set-complete': 'jingle',
  'badge-unlocked': 'jingle',
  'cargo-full': 'fishing',
  // A fishing hazard, not a crash of the vehicle: it keeps its level.
  'hazard-explosion': 'fishing',
  'debris-tinkle': 'impact',
  'hubcap-roll': 'impact',
  horn: 'traffic',
  'bird-calls': 'nature',
  'wing-flaps': 'animal',
  'twig-snap': 'nature',
  'jetty-creak': 'nature',
  'foliage-rustle': 'player',
  'clothing-rustle': 'player',
  'breath-tired': 'player',
  'jump-grunt': 'player',
  'land-soft': 'player',
  'land-hard': 'player',
  'water-entry': 'player',
  'water-climb-out': 'player',
  'swim-stroke': 'player',
  'shop-door-bell': 'town',
  'door-bell': 'town',
  'building-door': 'town',
  'wind-chime': 'town',
  refuel: 'vehicle',
  'low-fuel-chime': 'vehicle',
};

const PREFIXES: readonly (readonly [string, SoundCategory])[] = [
  ['bark-', 'voice'],
  ['jingle-', 'jingle'],
  ['ui-', 'ui'],
  ['tx-', 'ui'],
  ['panel-', 'ui'],
  ['impact-', 'impact'],
  ['vehicle-hit-', 'impact'],
  ['vehicle-impact', 'impact'],
  ['scrape-', 'impact'],
  ['traffic-', 'traffic'],
  ['distant-traffic', 'traffic'],
  ['animal-', 'animal'],
  ['footstep-', 'player'],
  ['thunder', 'nature'],
  ['wind-', 'nature'],
  ['owl-', 'nature'],
  ['rooster-', 'nature'],
  ['distant-dog', 'nature'],
  ['engine-', 'vehicle'],
  ['vehicle-', 'vehicle'],
  ['tire', 'vehicle'],
  ['gear-', 'vehicle'],
  ['brake', 'vehicle'],
  ['suspension-', 'vehicle'],
  ['bottom-out', 'vehicle'],
  ['transmission-', 'vehicle'],
  ['reverse-', 'vehicle'],
  ['headlight-', 'vehicle'],
  ['seatbelt-', 'vehicle'],
  ['handbrake', 'vehicle'],
  ['gravel-', 'vehicle'],
  ['mud-', 'vehicle'],
  ['puddle-', 'vehicle'],
  ['wiper', 'vehicle'],
  ['cargo-rattle', 'vehicle'],
  ['roof-rack', 'vehicle'],
  ['hazard-', 'fishing'],
  ['detector-', 'fishing'],
  ['magnet-', 'fishing'],
  ['item-', 'fishing'],
  ['cargo-', 'fishing'],
  ['strain-', 'fishing'],
  ['cable-', 'fishing'],
  ['splash', 'fishing'],
  ['line-', 'fishing'],
  ['underwater-', 'fishing'],
  ['rope-', 'fishing'],
  ['crane-', 'fishing'],
  ['metal-clang', 'fishing'],
  ['container-', 'fishing'],
  ['hinge-', 'fishing'],
  ['safe-', 'fishing'],
  ['map-', 'fishing'],
  ['throw-', 'fishing'],
];

/** The category of a sound slot id. */
export function categoryOf(id: string): SoundCategory {
  const exact = EXACT[id];
  if (exact !== undefined) return exact;
  for (const [prefix, category] of PREFIXES) if (id.startsWith(prefix)) return category;
  return 'town';
}

/** The rule of a slot's category. */
export function ruleOf(id: string): CategoryRule {
  return CATEGORY_RULES[categoryOf(id)];
}

/** One sounding one-shot, as the limiter weighs it. */
export interface SoundingShot {
  readonly category: SoundCategory;
  readonly priority: number;
  /** Seconds on the audio clock when it started. */
  readonly startedAt: number;
}

/**
 * What a new one-shot of `category` does in a mix of `sounding` one-shots: plays (`play`), plays
 * after the returned shot gives way (`steal`), or stays silent (`drop`). Within its category the
 * oldest gives way; over the global cap the oldest of the lowest priority gives way, never one
 * of a higher priority than the new sound.
 */
export function admit<T extends SoundingShot>(
  category: SoundCategory,
  sounding: readonly T[],
  maxShots: number = MAX_ONE_SHOTS,
):
  | { readonly kind: 'play' }
  | { readonly kind: 'steal'; readonly victim: T }
  | { readonly kind: 'drop' } {
  const rule = CATEGORY_RULES[category];
  let inCategory = 0;
  let oldestSame: T | undefined;
  for (const shot of sounding) {
    if (shot.category !== category) continue;
    inCategory += 1;
    if (oldestSame === undefined || shot.startedAt < oldestSame.startedAt) oldestSame = shot;
  }
  if (inCategory >= rule.voices && oldestSame !== undefined) {
    return { kind: 'steal', victim: oldestSame };
  }
  if (sounding.length < maxShots) return { kind: 'play' };
  let victim: T | undefined;
  for (const shot of sounding) {
    if (shot.priority > rule.priority) continue;
    if (
      victim === undefined ||
      shot.priority < victim.priority ||
      (shot.priority === victim.priority && shot.startedAt < victim.startedAt)
    ) {
      victim = shot;
    }
  }
  return victim === undefined ? { kind: 'drop' } : { kind: 'steal', victim };
}

/** The gain of each channel's duck stage: `DUCK_GAIN` while a line is spoken, else 1. */
export function duckGain(channel: VolumeChannel, speaking: boolean): number {
  return speaking ? DUCK_GAIN[channel] : 1;
}

/**
 * The older slot that stands in for a newer one while the newer one's files are missing (the
 * asset pipeline delivers them separately): a missing sound falls back to its nearest older
 * sound, or stays silent.
 */
export const FALLBACKS: Readonly<Partial<Record<SoundSlotId, SoundSlotId>>> = {
  'shop-door-bell': 'door-bell',
  'splash-small': 'splash',
  'splash-medium': 'splash',
  'splash-large': 'splash',
  'thunder-distant': 'thunder',
  'thunder-close': 'thunder',
  'traffic-pass-fast': 'traffic-pass',
  'footstep-run-asphalt': 'footstep-asphalt',
  'footstep-run-gravel': 'footstep-gravel',
  'footstep-run-grass': 'footstep-grass',
  'footstep-run-wood': 'footstep-wood',
  'impact-metal-heavy': 'vehicle-impact',
  'impact-metal-light': 'vehicle-impact',
  'impact-wood': 'vehicle-hit-fence',
  'scrape-loop-metal': 'vehicle-scrape',
  'cable-creak-strain': 'cable-strain',
  'drip-loop': 'item-drip',
  'tire-squeal-loop': 'tire-skid',
  'tire-slide-gravel': 'gravel-spray',
  'tire-slide-grass': 'mud-squelch',
  'vehicle-hit-post': 'impact-metal-light',
  // The moments of a stop, until their recordings are generated (agent 126).
  'handbrake-release': 'handbrake',
  'reverse-engage-clunk': 'gear-shift',
  'vehicle-settle-creak': 'suspension-bump',
  // The distress calls of hurt birds and the lizard's labored breath, until they are generated.
  'animal-chicken-whimper': 'animal-chicken',
  'animal-duck-whimper': 'animal-duck',
  'animal-eagle-whimper': 'animal-eagle',
  'animal-kingfisher-whimper': 'animal-kingfisher',
  'animal-monitor-lizard-whimper': 'animal-monitor-lizard-idle',
};

/** The slot to play for `id`: itself when delivered, else its fallback when that is. */
export function deliveredSlot(
  id: SoundSlotId,
  available: (id: SoundSlotId) => boolean,
): SoundSlotId {
  if (available(id)) return id;
  const fallback = FALLBACKS[id];
  return fallback !== undefined && available(fallback) ? fallback : id;
}
