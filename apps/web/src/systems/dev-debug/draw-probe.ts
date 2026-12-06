import type { AppBase, GraphNode, MeshInstance } from 'playcanvas';

import { trianglesOfDraw } from '../../screens/debug/triangle-counter.ts';

/**
 * Where the draw calls and triangles of one frame go, for the development debug API
 * (`__deepPullDebug.draws()`): every draw of the next whole frame is put down to the mesh
 * instance the renderer drew (the renderer sets its matrices right before each draw, in the
 * forward and the shadow passes alike) and grouped by the names of its node path. The F3
 * overlay gives the totals; this says which part of the scene they come from. Public
 * presentation state only; nothing here is left hooked after the frame.
 */

export interface DrawGroup {
  readonly key: string;
  readonly calls: number;
  readonly tris: number;
  readonly shadowCalls: number;
  readonly shadowTris: number;
  /** Where the first node of the group stands, rounded to decimeters. */
  readonly at: readonly number[];
}

export interface DrawBreakdown {
  readonly calls: number;
  readonly tris: number;
  readonly shadowCalls: number;
  readonly shadowTris: number;
  /** The enabled cameras, by entity name: each renders its own pass of the frame. */
  readonly cameras: readonly string[];
  readonly groups: readonly DrawGroup[];
}

/** Names that say nothing about where a node belongs. */
const BLANK = new Set(['', 'Untitled', 'Root', 'root']);

/** The names of a node's path from the scene root, blank names left out. */
export function namePath(node: GraphNode | null): string[] {
  const names: string[] = [];
  for (let at = node; at !== null; at = at.parent) {
    if (!BLANK.has(at.name)) names.unshift(at.name);
  }
  return names;
}

/** The group key of a path: its first `depth` names. */
export function groupKey(path: readonly string[], depth: number): string {
  return path.length === 0 ? '(unnamed)' : path.slice(0, depth).join(' / ');
}

interface Tally {
  calls: number;
  tris: number;
  shadowCalls: number;
  shadowTris: number;
}

/**
 * Counts the draws of the next whole frame by group. `depth` is how many names of the node
 * path make a group; `top` keeps the largest groups by triangles.
 */
export async function drawBreakdown(app: AppBase, depth = 2, top = 40): Promise<DrawBreakdown> {
  const frameEnd = () =>
    new Promise<void>((resolve) => {
      app.once('frameend', () => {
        resolve();
      });
    });
  await frameEnd();

  const device = app.graphicsDevice;
  const renderer = (app as unknown as { renderer: { setMeshInstanceMatrices: Matrices } }).renderer;
  type Matrices = (meshInstance: MeshInstance, setNormalMatrix?: boolean) => void;
  type Draw = typeof device.draw;
  const ownMatrices = Object.getOwnPropertyDescriptor(renderer, 'setMeshInstanceMatrices');
  const ownDraw = Object.getOwnPropertyDescriptor(device, 'draw');
  const matrices = renderer.setMeshInstanceMatrices.bind(renderer);
  const draw = device.draw.bind(device);

  let current: MeshInstance | undefined;
  let shadow = false;
  const tallies = new Map<string, Tally>();
  const keys = new WeakMap<MeshInstance, string>();
  const places = new Map<string, readonly number[]>();
  const total: Tally = { calls: 0, tris: 0, shadowCalls: 0, shadowTris: 0 };

  renderer.setMeshInstanceMatrices = (meshInstance, setNormalMatrix) => {
    current = meshInstance;
    // The forward passes ask for the normal matrix, the shadow passes never do.
    shadow = setNormalMatrix !== true;
    matrices(meshInstance, setNormalMatrix);
  };
  device.draw = (...args: Parameters<Draw>) => {
    const [primitive, , instances, commands] = args;
    const tris =
      commands === undefined ? trianglesOfDraw(primitive.type, primitive.count, instances) : 0;
    let key = '(no mesh instance)';
    if (current !== undefined) {
      key = keys.get(current) ?? groupKey(namePath(current.node), depth);
      keys.set(current, key);
      if (!places.has(key)) {
        const position = current.node.getPosition();
        places.set(
          key,
          [position.x, position.y, position.z].map((value) => Math.round(value * 10) / 10),
        );
      }
    }
    const tally = tallies.get(key) ?? { calls: 0, tris: 0, shadowCalls: 0, shadowTris: 0 };
    if (shadow) {
      tally.shadowCalls += 1;
      tally.shadowTris += tris;
      total.shadowCalls += 1;
      total.shadowTris += tris;
    } else {
      tally.calls += 1;
      tally.tris += tris;
    }
    total.calls += 1;
    total.tris += tris;
    tallies.set(key, tally);
    current = undefined;
    draw(...args);
  };

  try {
    await frameEnd();
  } finally {
    if (ownMatrices === undefined) Reflect.deleteProperty(renderer, 'setMeshInstanceMatrices');
    else Object.defineProperty(renderer, 'setMeshInstanceMatrices', ownMatrices);
    if (ownDraw === undefined) Reflect.deleteProperty(device, 'draw');
    else Object.defineProperty(device, 'draw', ownDraw);
  }

  const groups = [...tallies.entries()]
    .map(([key, tally]) => ({
      key,
      calls: tally.calls,
      tris: Math.round(tally.tris),
      shadowCalls: tally.shadowCalls,
      shadowTris: Math.round(tally.shadowTris),
      at: places.get(key) ?? [],
    }))
    .sort((a, b) => b.tris + b.shadowTris - (a.tris + a.shadowTris))
    .slice(0, top);
  return {
    calls: total.calls,
    tris: Math.round(total.tris),
    shadowCalls: total.shadowCalls,
    shadowTris: Math.round(total.shadowTris),
    cameras: (app.systems.camera?.cameras ?? [])
      .filter((camera) => camera.enabled && camera.entity.enabled)
      .map((camera) => camera.entity.name),
    groups,
  };
}
