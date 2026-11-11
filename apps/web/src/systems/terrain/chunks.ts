import { TERRAIN_BOUNDS } from './ground.ts';

/**
 * The terrain is a grid of square chunks (ADR 0003): each chunk is one merged mesh and one
 * heightfield collider. Chunks within the load radius of the quality preset are shown; chunks
 * that drift just past it are hidden, not dropped, so that a camera moving back and forth does
 * not rebuild them; chunks far past it are dropped to free memory. Pure functions.
 */

/** Side of a chunk in meters. */
export const CHUNK_METERS = 128;
/** Cells per side of a chunk. */
export const CHUNK_CELLS = 32;
/** Side of a cell: the spacing of the height samples. */
export const CELL_METERS = CHUNK_METERS / CHUNK_CELLS;

/** A visible chunk stays visible until it is this far past the load radius. */
export const HIDE_MARGIN_METERS = 48;
/** A hidden chunk is dropped once it is this far past the load radius. */
export const EVICT_MARGIN_METERS = 220;

export interface ChunkCoord {
  readonly column: number;
  readonly row: number;
}

/** The chunks that exist: those that overlap `TERRAIN_BOUNDS`. */
export const CHUNK_RANGE = {
  minColumn: Math.floor(TERRAIN_BOUNDS.minX / CHUNK_METERS),
  maxColumn: Math.floor(TERRAIN_BOUNDS.maxX / CHUNK_METERS),
  minRow: Math.floor(TERRAIN_BOUNDS.minZ / CHUNK_METERS),
  maxRow: Math.floor(TERRAIN_BOUNDS.maxZ / CHUNK_METERS),
} as const;

const KEY_OFFSET = 1024;
const KEY_SPAN = 2048;

/** A number that names a chunk, for maps. */
export function chunkKey(column: number, row: number): number {
  return (column + KEY_OFFSET) * KEY_SPAN + (row + KEY_OFFSET);
}

/** The chunk a key names. */
export function chunkOfKey(key: number): ChunkCoord {
  return {
    column: Math.floor(key / KEY_SPAN) - KEY_OFFSET,
    row: (key % KEY_SPAN) - KEY_OFFSET,
  };
}

/** The chunk that holds a point. */
export function chunkAt(x: number, z: number): ChunkCoord {
  return { column: Math.floor(x / CHUNK_METERS), row: Math.floor(z / CHUNK_METERS) };
}

/** True for a chunk of `CHUNK_RANGE`. */
export function chunkExists(column: number, row: number): boolean {
  return (
    column >= CHUNK_RANGE.minColumn &&
    column <= CHUNK_RANGE.maxColumn &&
    row >= CHUNK_RANGE.minRow &&
    row <= CHUNK_RANGE.maxRow
  );
}

/** Distance from a point to the nearest point of a chunk, 0 inside it. */
export function chunkDistance(column: number, row: number, x: number, z: number): number {
  const minX = column * CHUNK_METERS;
  const minZ = row * CHUNK_METERS;
  const dx = Math.max(minX - x, 0, x - (minX + CHUNK_METERS));
  const dz = Math.max(minZ - z, 0, z - (minZ + CHUNK_METERS));
  return Math.hypot(dx, dz);
}

/** The chunks within `radius` of a point, nearest first. */
export function chunksWithin(x: number, z: number, radius: number): ChunkCoord[] {
  const found: { coord: ChunkCoord; distance: number }[] = [];
  const minColumn = Math.max(CHUNK_RANGE.minColumn, Math.floor((x - radius) / CHUNK_METERS));
  const maxColumn = Math.min(CHUNK_RANGE.maxColumn, Math.floor((x + radius) / CHUNK_METERS));
  const minRow = Math.max(CHUNK_RANGE.minRow, Math.floor((z - radius) / CHUNK_METERS));
  const maxRow = Math.min(CHUNK_RANGE.maxRow, Math.floor((z + radius) / CHUNK_METERS));
  for (let column = minColumn; column <= maxColumn; column += 1) {
    for (let row = minRow; row <= maxRow; row += 1) {
      const distance = chunkDistance(column, row, x, z);
      if (distance <= radius) found.push({ coord: { column, row }, distance });
    }
  }
  found.sort((a, b) => a.distance - b.distance);
  return found.map((entry) => entry.coord);
}

/** What the streamer knows about a chunk it holds. */
export interface HeldChunk {
  readonly column: number;
  readonly row: number;
  readonly visible: boolean;
}

/** What to do with the chunks after the camera moved. Keys are `chunkKey` values. */
export interface StreamPlan {
  /** Chunks to build and show, nearest first. */
  readonly build: readonly ChunkCoord[];
  readonly show: readonly number[];
  readonly hide: readonly number[];
  readonly evict: readonly number[];
}

/**
 * The plan for the chunks around a point: build what is missing within `radius`, show held
 * chunks that came back within it, hide visible chunks that went past `radius` plus the hide
 * margin, and drop hidden chunks past `radius` plus the evict margin.
 */
export function planStreaming(
  held: ReadonlyMap<number, HeldChunk>,
  x: number,
  z: number,
  radius: number,
): StreamPlan {
  const build: ChunkCoord[] = [];
  const show: number[] = [];
  const hide: number[] = [];
  const evict: number[] = [];
  for (const coord of chunksWithin(x, z, radius)) {
    const key = chunkKey(coord.column, coord.row);
    const chunk = held.get(key);
    if (chunk === undefined) build.push(coord);
    else if (!chunk.visible) show.push(key);
  }
  for (const [key, chunk] of held) {
    const distance = chunkDistance(chunk.column, chunk.row, x, z);
    if (chunk.visible && distance > radius + HIDE_MARGIN_METERS) hide.push(key);
    if (distance > radius + EVICT_MARGIN_METERS) evict.push(key);
  }
  return { build, show, hide, evict };
}
