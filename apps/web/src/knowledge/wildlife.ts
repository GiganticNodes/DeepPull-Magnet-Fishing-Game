/**
 * The wildlife journal (PRD 8.16): the 12 species of the living world (PRD 15.3 group 11), each
 * marked as seen once the player comes close to one. Animals never depend on game state
 * (CLAUDE.md section 9) and a sighting says nothing about the lakebed, so the seen species are
 * a convenience of this browser: kept in `localStorage` per player like the tutorial's progress,
 * never sent anywhere.
 */

/** Every species of the wildlife journal, in the order of PRD 15.3 group 11. */
export const WILDLIFE_SPECIES = [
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
  'fireflies',
] as const;

export type SpeciesId = (typeof WILDLIFE_SPECIES)[number];

export function isSpecies(value: unknown): value is SpeciesId {
  return (WILDLIFE_SPECIES as readonly unknown[]).includes(value);
}

/** The name of a species in the journal. */
export const SPECIES_NAMES: Readonly<Record<SpeciesId, string>> = {
  duck: 'Duck',
  chicken: 'Chicken',
  'water-buffalo': 'Water buffalo',
  deer: 'Deer',
  dog: 'Dog',
  cat: 'Cat',
  eagle: 'Eagle',
  'mouse-deer': 'Mouse deer',
  'monitor-lizard': 'Monitor lizard',
  macaque: 'Macaque',
  kingfisher: 'Kingfisher',
  fireflies: 'Fireflies',
};

/** Where a species is found, one short hint for an entry not seen yet. */
export const SPECIES_HINTS: Readonly<Record<SpeciesId, string>> = {
  duck: 'Village Pond',
  chicken: 'Village Pond, by day',
  'water-buffalo': 'Village Pond',
  deer: 'Forest Lake',
  dog: 'Town and City River',
  cat: 'Town and City River',
  eagle: 'Quarry Lake, by day',
  'mouse-deer': 'Forest Lake',
  'monitor-lizard': 'Quarry Lake, by day',
  macaque: 'Forest Lake, by day',
  kingfisher: 'Lake shores, by day',
  fireflies: 'Village Pond and Forest Lake, on dry nights',
};

/** A species counts as seen when the player comes this close, in meters. */
export const SIGHTING_METERS = 14;

/** Species seen from farther away: the big and the high up. */
export const SIGHTING_METERS_OF: Readonly<Partial<Record<SpeciesId, number>>> = {
  'water-buffalo': 20,
  eagle: 30,
  fireflies: 30,
};

/** How close the player must come to see a species. */
export function sightingMeters(species: SpeciesId): number {
  return SIGHTING_METERS_OF[species] ?? SIGHTING_METERS;
}

/** One entry of the wildlife journal. */
export interface WildlifeEntry {
  readonly species: SpeciesId;
  readonly name: string;
  readonly hint: string;
  readonly seen: boolean;
}

/** The wildlife journal of a player who has seen `seen`, in journal order. */
export function wildlifeJournal(seen: ReadonlySet<SpeciesId>): WildlifeEntry[] {
  return WILDLIFE_SPECIES.map((species) => ({
    species,
    name: SPECIES_NAMES[species],
    hint: SPECIES_HINTS[species],
    seen: seen.has(species),
  }));
}

/** Seen species from stored JSON: a list of species ids. Anything else is nothing seen. */
export function parseSeen(raw: unknown): Set<SpeciesId> {
  if (!Array.isArray(raw)) return new Set();
  return new Set(raw.filter(isSpecies));
}

/** The stored form of seen species: their ids in journal order. */
export function serializeSeen(seen: ReadonlySet<SpeciesId>): SpeciesId[] {
  return WILDLIFE_SPECIES.filter((species) => seen.has(species));
}

/** A change of shape gets a new version, and old values are dropped. */
export const WILDLIFE_STORAGE_PREFIX = 'deeppull:wildlife:v1:';

/** The key of a player, from `playerScope` (`chainId:game:wallet`, lower case). */
export function wildlifeStorageKey(scope: string): string {
  return `${WILDLIFE_STORAGE_PREFIX}${scope}`;
}
