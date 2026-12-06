/**
 * Whether a building stands between a sound and the listener (audio v2, section A 7): the
 * outlines of the world's buildings (the ones the maps draw) in a grid of cells, and a segment
 * test that visits only the cells the segment crosses. Pure: the outlines are handed in, so the
 * test needs no world.
 */

/** A point on the ground, meters. */
export interface FlatPoint {
  readonly x: number;
  readonly z: number;
}

/** The side of a grid cell, meters. */
export const OCCLUSION_CELL_METERS = 16;

/** True when the segments a-b and c-d cross. */
function crosses(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number,
  dx: number,
  dz: number,
): boolean {
  const d1 = (dx - cx) * (az - cz) - (dz - cz) * (ax - cx);
  const d2 = (dx - cx) * (bz - cz) - (dz - cz) * (bx - cx);
  const d3 = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
  const d4 = (bx - ax) * (dz - az) - (bz - az) * (dx - ax);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

export class BuildingOcclusion {
  /** Every outline's edges, flattened: ax, az, bx, bz per edge. */
  private readonly edges: Float64Array;
  /** Per cell, the edges that touch it. */
  private readonly cells = new Map<number, number[]>();
  /** Edges tested in the current query, so an edge in two cells is tested once. */
  private readonly seen: Uint32Array;
  private query = 0;

  constructor(outlines: readonly (readonly FlatPoint[])[]) {
    const edges: number[] = [];
    for (const outline of outlines) {
      for (let index = 0; index < outline.length; index += 1) {
        const a = outline[index];
        const b = outline[(index + 1) % outline.length];
        if (a === undefined || b === undefined) continue;
        edges.push(a.x, a.z, b.x, b.z);
      }
    }
    this.edges = Float64Array.from(edges);
    this.seen = new Uint32Array(edges.length / 4);
    for (let edge = 0; edge < edges.length / 4; edge += 1) {
      const ax = edges[edge * 4] ?? 0;
      const az = edges[edge * 4 + 1] ?? 0;
      const bx = edges[edge * 4 + 2] ?? 0;
      const bz = edges[edge * 4 + 3] ?? 0;
      const fromX = Math.floor(Math.min(ax, bx) / OCCLUSION_CELL_METERS);
      const toX = Math.floor(Math.max(ax, bx) / OCCLUSION_CELL_METERS);
      const fromZ = Math.floor(Math.min(az, bz) / OCCLUSION_CELL_METERS);
      const toZ = Math.floor(Math.max(az, bz) / OCCLUSION_CELL_METERS);
      for (let cx = fromX; cx <= toX; cx += 1) {
        for (let cz = fromZ; cz <= toZ; cz += 1) {
          const key = cellKey(cx, cz);
          let list = this.cells.get(key);
          if (list === undefined) {
            list = [];
            this.cells.set(key, list);
          }
          list.push(edge);
        }
      }
    }
  }

  /** True when a building's wall stands between the two points. */
  blocked(fromX: number, fromZ: number, toX: number, toZ: number): boolean {
    this.query = (this.query + 1) >>> 0;
    if (this.query === 0) {
      this.seen.fill(0);
      this.query = 1;
    }
    const length = Math.hypot(toX - fromX, toZ - fromZ);
    const steps = Math.max(1, Math.ceil(length / (OCCLUSION_CELL_METERS * 0.5)));
    let lastKey = Number.NaN;
    for (let step = 0; step <= steps; step += 1) {
      const t = step / steps;
      const cx = Math.floor((fromX + (toX - fromX) * t) / OCCLUSION_CELL_METERS);
      const cz = Math.floor((fromZ + (toZ - fromZ) * t) / OCCLUSION_CELL_METERS);
      // The cell and its neighbours along a diagonal step.
      for (let ox = -1; ox <= 1; ox += 1) {
        for (let oz = -1; oz <= 1; oz += 1) {
          const key = cellKey(cx + ox, cz + oz);
          if (key === lastKey) continue;
          const list = this.cells.get(key);
          if (list === undefined) continue;
          for (const edge of list) {
            if (this.seen[edge] === this.query) continue;
            this.seen[edge] = this.query;
            const base = edge * 4;
            if (
              crosses(
                fromX,
                fromZ,
                toX,
                toZ,
                this.edges[base] ?? 0,
                this.edges[base + 1] ?? 0,
                this.edges[base + 2] ?? 0,
                this.edges[base + 3] ?? 0,
              )
            ) {
              return true;
            }
          }
        }
      }
      lastKey = cellKey(cx, cz);
    }
    return false;
  }
}

function cellKey(cx: number, cz: number): number {
  return (cx + 4096) * 8192 + (cz + 4096);
}

/** The low-pass of a sound behind a wall, Hz, and in the open. */
export const OCCLUDED_HZ = 900;
export const OPEN_HZ = 18_000;
/** A sound behind a wall is also this much quieter. */
export const OCCLUDED_LEVEL = 0.55;
