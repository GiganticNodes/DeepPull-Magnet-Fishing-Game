import { buildTerrainChunk, transferablesOf, type TerrainChunk } from './terrain-chunk.ts';

/**
 * Builds terrain chunks off the main thread, so a camera that crosses into new land never
 * costs a frame (ADR 0003). The streamer sends `TerrainRequest`s and receives the finished
 * chunk with its buffers moved, not copied.
 */

export interface TerrainRequest {
  readonly key: number;
  readonly column: number;
  readonly row: number;
}

export interface TerrainReply {
  readonly key: number;
  readonly chunk: TerrainChunk;
}

/** The part of a dedicated worker's global scope used here. */
interface WorkerScope {
  onmessage: ((event: MessageEvent<TerrainRequest>) => void) | null;
  postMessage: (message: TerrainReply, transfer: Transferable[]) => void;
}

const scope = globalThis as unknown as WorkerScope;

scope.onmessage = (event) => {
  const { key, column, row } = event.data;
  const chunk = buildTerrainChunk(column, row);
  scope.postMessage({ key, chunk }, transferablesOf(chunk));
};
