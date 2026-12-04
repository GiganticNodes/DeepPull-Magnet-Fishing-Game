import type { LakeId } from '@deeppull/game-data';

/**
 * The settlements along the roads of the open world (presentation only, off chain): Town's own
 * streets, the roadside hamlets and suburbs, the farms, the forest cabins, the fuel stop on the
 * long road to Quarry Lake, and the outskirts of the city by the river. Each is a stretch of one
 * road, in meters from the town junction, whose roadside is graded flat (`terrainHeight` in
 * `world-layout.ts`) and lined with lots (`roadside-lots.ts`). Open countryside lies between
 * them, so a drive keeps its rhythm: town, fields, a hamlet, forest, a fuel stop, farmland.
 *
 * Pure data without imports of the layout, so the layout can grade the ground from it.
 */

/** How a settlement fills its roadside: density, setback, and what stands on its lots. */
export type SettlementStyle =
  /** Town's streets: the densest rows, lamps, fences, parked cars. */
  | 'town'
  /** A roadside hamlet or suburb past the edge of Town: houses with gardens and driveways. */
  | 'suburb'
  /** The outskirts of the city by the river: tight rows, lit by the road's lamps. */
  | 'urban'
  /** Farms: houses far apart, a stall at the roadside, muddy yards. */
  | 'farm'
  /** Cabins in the woods along the forest track. */
  | 'forest'
  /** The fuel stop: a filling station and a repair garage, then a few houses. */
  | 'fuelStop';

export interface Settlement {
  readonly id: string;
  readonly lakeId: LakeId;
  /** The stretch of the road, in meters from the town junction. */
  readonly from: number;
  readonly to: number;
  readonly style: SettlementStyle;
  /** The sides of the road that hold lots: 1 is the right when driving toward the lake. */
  readonly sides: readonly (1 | -1)[];
  /** Seed of the settlement's random choices. */
  readonly seed: number;
}

const BOTH: readonly (1 | -1)[] = [1, -1];

export const SETTLEMENTS: readonly Settlement[] = [
  // Town's four streets, between the square and the edge of Town.
  { id: 'town-north', lakeId: 1, from: 26, to: 118, style: 'town', sides: BOTH, seed: 0x7a11 },
  { id: 'town-east', lakeId: 2, from: 26, to: 118, style: 'town', sides: BOTH, seed: 0x7a12 },
  { id: 'town-south', lakeId: 3, from: 26, to: 118, style: 'town', sides: BOTH, seed: 0x7a13 },
  { id: 'town-west', lakeId: 4, from: 26, to: 118, style: 'town', sides: BOTH, seed: 0x7a14 },
  // Village Pond road: a hamlet past the edge of Town, then farms beyond the old bridge.
  { id: 'north-hamlet', lakeId: 1, from: 124, to: 300, style: 'suburb', sides: BOTH, seed: 0x31 },
  { id: 'pond-farms', lakeId: 1, from: 450, to: 700, style: 'farm', sides: BOTH, seed: 0x32 },
  // Forest Lake road: cabins where the track enters the woods, and a camp halfway.
  { id: 'forest-cabins', lakeId: 2, from: 170, to: 330, style: 'forest', sides: BOTH, seed: 0x41 },
  { id: 'forest-camp', lakeId: 2, from: 820, to: 935, style: 'forest', sides: BOTH, seed: 0x42 },
  // City River road: a suburb south of Town, and the city's outskirts before the river.
  { id: 'south-suburb', lakeId: 3, from: 124, to: 300, style: 'suburb', sides: BOTH, seed: 0x51 },
  {
    id: 'river-outskirts',
    lakeId: 3,
    from: 660,
    to: 1110,
    style: 'urban',
    sides: BOTH,
    seed: 0x52,
  },
  // Quarry Lake road, the longest: a hamlet, the fuel stop halfway, a farm, the quarry houses.
  { id: 'west-hamlet', lakeId: 4, from: 124, to: 280, style: 'suburb', sides: BOTH, seed: 0x61 },
  { id: 'fuel-stop', lakeId: 4, from: 780, to: 980, style: 'fuelStop', sides: BOTH, seed: 0x62 },
  { id: 'quarry-farm', lakeId: 4, from: 1250, to: 1430, style: 'farm', sides: BOTH, seed: 0x63 },
  {
    id: 'quarry-hamlet',
    lakeId: 4,
    from: 1490,
    to: 1660,
    style: 'suburb',
    sides: BOTH,
    seed: 0x64,
  },
];

/** The roadside of a settlement is flat up to this far from the edge of the road surface. */
export const GRADED_DEPTH_METERS = 36;
/** Past the flat roadside the land blends back into the hills over this distance. */
export const GRADED_BLEND_METERS = 30;
