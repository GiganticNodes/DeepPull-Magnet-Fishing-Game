import type { FoliageKind } from './foliage-kinds.ts';

/**
 * Where the soft plants stand, for the walk, the vehicle, and the leaf bursts (presentation
 * only): every render path that draws soft plants hands its copies in as a source (the region's
 * scatter, the roadside lots, a mounted location), and the field answers how deep a body stands
 * in the nearest plant. A grid of a few meters keeps a query to the plants around the body.
 */

/** Numbers per plant in a source: x, y (its base), z, radius, height, kind. */
export const PLANT_STRIDE = 6;

/** The kinds by the number a source stores. */
export const PLANT_KINDS: readonly FoliageKind[] = ['bush', 'reeds', 'grass'];

/** The number a source stores for a kind. */
export function plantKindCode(kind: FoliageKind): number {
  return PLANT_KINDS.indexOf(kind);
}

/** Side of a grid cell, in meters: larger than any plant's radius. */
export const FOLIAGE_CELL_METERS = 4;

/** What a query finds: the plant a body stands deepest in. */
export interface FoliageContact {
  /** How deep the body stands in it: 0 not touching, 1 wholly inside its leaves. */
  share: number;
  kind: FoliageKind | undefined;
  x: number;
  y: number;
  z: number;
  radius: number;
  height: number;
}

export function createContact(): FoliageContact {
  return { share: 0, kind: undefined, x: 0, y: 0, z: 0, radius: 0, height: 0 };
}

/**
 * How deep a body of radius `bodyRadius` stands in a plant of radius `plantRadius`, `distance`
 * meters between their centers: 1 once the whole body is inside the leaves, falling to 0 where
 * the body only touches the outer leaves.
 */
export function overlapShare(distance: number, plantRadius: number, bodyRadius: number): number {
  const reach = plantRadius + bodyRadius;
  if (distance >= reach) return 0;
  const depth = (reach - distance) / (2 * Math.max(bodyRadius, 0.05));
  return Math.min(1, Math.max(0, depth));
}

function cellKey(column: number, row: number): number {
  return (column + 32768) * 65536 + (row + 32768);
}

export class FoliageField {
  private readonly sources = new Map<string, Float32Array>();
  private plants = new Float32Array(0);
  private readonly cells = new Map<number, number[]>();

  /** Plants held now, over every source. */
  get size(): number {
    return this.plants.length / PLANT_STRIDE;
  }

  /**
   * Sets the plants of one source (`PLANT_STRIDE` numbers each), replacing what it held.
   * Returns the function that takes them out again, which does nothing once the source holds
   * other plants.
   */
  set(id: string, plants: Float32Array): () => void {
    this.sources.set(id, plants);
    this.rebuild();
    return () => {
      if (this.sources.get(id) !== plants) return;
      this.sources.delete(id);
      this.rebuild();
    };
  }

  /** Takes out the plants of a source. */
  clear(id: string): void {
    if (this.sources.delete(id)) this.rebuild();
  }

  /**
   * The plant a body of `radius` at (`x`, `z`) stands deepest in, written into `out`. Plants
   * whose base stands more than `reachUp` above `y`, or whose top is below `y` less `reachDown`,
   * are out of reach (a deck over the reeds, a bridge over a bush).
   */
  contact(
    x: number,
    y: number,
    z: number,
    radius: number,
    out: FoliageContact,
    reachUp = 1,
    reachDown = 0.5,
  ): FoliageContact {
    out.share = 0;
    out.kind = undefined;
    const { plants } = this;
    if (plants.length === 0) return out;
    const span = radius + FOLIAGE_CELL_METERS;
    const fromColumn = Math.floor((x - span) / FOLIAGE_CELL_METERS);
    const toColumn = Math.floor((x + span) / FOLIAGE_CELL_METERS);
    const fromRow = Math.floor((z - span) / FOLIAGE_CELL_METERS);
    const toRow = Math.floor((z + span) / FOLIAGE_CELL_METERS);
    for (let column = fromColumn; column <= toColumn; column += 1) {
      for (let row = fromRow; row <= toRow; row += 1) {
        const cell = this.cells.get(cellKey(column, row));
        if (cell === undefined) continue;
        for (const at of cell) {
          const px = plants[at] ?? 0;
          const py = plants[at + 1] ?? 0;
          const pz = plants[at + 2] ?? 0;
          const pr = plants[at + 3] ?? 0;
          const height = plants[at + 4] ?? 0;
          if (py > y + reachUp || py + height < y - reachDown) continue;
          const share = overlapShare(Math.hypot(px - x, pz - z), pr, radius);
          if (share <= out.share) continue;
          out.share = share;
          out.kind = PLANT_KINDS[plants[at + 5] ?? 0];
          out.x = px;
          out.y = py;
          out.z = pz;
          out.radius = pr;
          out.height = height;
        }
      }
    }
    return out;
  }

  private rebuild(): void {
    let length = 0;
    for (const source of this.sources.values()) length += source.length;
    const plants = new Float32Array(length);
    let offset = 0;
    for (const source of this.sources.values()) {
      plants.set(source, offset);
      offset += source.length;
    }
    this.plants = plants;
    this.cells.clear();
    for (let at = 0; at + PLANT_STRIDE <= plants.length; at += PLANT_STRIDE) {
      const key = cellKey(
        Math.floor((plants[at] ?? 0) / FOLIAGE_CELL_METERS),
        Math.floor((plants[at + 2] ?? 0) / FOLIAGE_CELL_METERS),
      );
      const cell = this.cells.get(key);
      if (cell === undefined) this.cells.set(key, [at]);
      else cell.push(at);
    }
  }
}

/** The plants of the world now. */
export const foliageField = new FoliageField();

/** One soft plant: its base, its radius and height in meters, and its kind. */
export interface FoliagePlant {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly radius: number;
  readonly height: number;
  readonly kind: FoliageKind;
}

/** The plants of one source, in the order the field stores them. */
export function plantsOf(plants: readonly FoliagePlant[]): Float32Array {
  const data = new Float32Array(plants.length * PLANT_STRIDE);
  for (const [index, plant] of plants.entries()) {
    data.set(
      [plant.x, plant.y, plant.z, plant.radius, plant.height, plantKindCode(plant.kind)],
      index * PLANT_STRIDE,
    );
  }
  return data;
}
