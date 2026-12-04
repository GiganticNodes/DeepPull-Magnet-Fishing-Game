import { LAKE_IDS } from '@deeppull/game-data';

import { roadOf, type Place } from '../world-layout.ts';

/**
 * Route guidance on the road network, like a satnav: a graph built from the center lines of the
 * roads (`world-layout.ts`), the nearest point of the network to any point, and the shortest
 * route between two points with A*. A point off the road joins the network by a straight
 * off-road stretch, which costs more per meter than the road, so the route keeps to the roads
 * unless walking straight across is clearly shorter (in Town, or around a lake). Pure and
 * deterministic: public world layout only.
 */

/** The road network as an undirected graph with its adjacency in compressed rows. */
export interface RoadGraph {
  /** Node positions. */
  readonly xs: Float64Array;
  readonly zs: Float64Array;
  /** The neighbors of node `n` are `targets[offsets[n]]` up to `targets[offsets[n + 1]]`. */
  readonly offsets: Int32Array;
  readonly targets: Int32Array;
  /** Length of each adjacency entry in meters. */
  readonly lengths: Float64Array;
  /** Each edge once: the nodes at `edgeA[i]` and `edgeB[i]`. */
  readonly edgeA: Int32Array;
  readonly edgeB: Int32Array;
}

/** How far apart the kept points of a road's center line are, at least, in meters. */
export const GRAPH_SPACING_METERS = 12;
/** Points of two roads this close are one node: where the roads meet. */
const MERGE_METERS = 0.5;
/** Off-road meters cost this many road meters. */
export const OFF_ROAD_FACTOR = 2.5;
/** Consecutive route points this close are one. */
const SAME_POINT_METERS = 0.5;

/** Keeps the points of a line that lie at least `spacing` meters along from the last one kept. */
function thin(line: readonly Place[], spacing: number): Place[] {
  const first = line[0];
  const last = line.at(-1);
  if (first === undefined || last === undefined) return [];
  const kept: Place[] = [first];
  let since = 0;
  for (let index = 1; index < line.length - 1; index += 1) {
    const point = line[index];
    const before = line[index - 1];
    if (point === undefined || before === undefined) continue;
    since += Math.hypot(point.x - before.x, point.z - before.z);
    if (since >= spacing) {
      kept.push(point);
      since = 0;
    }
  }
  if (line.length > 1) kept.push(last);
  return kept;
}

/**
 * Builds the graph of a set of lines (each a road's center line). Points of different lines
 * that lie within half a meter of each other become one node, which is how roads meet.
 */
export function buildRoadGraph(
  lines: readonly (readonly Place[])[],
  spacing: number = GRAPH_SPACING_METERS,
): RoadGraph {
  const xs: number[] = [];
  const zs: number[] = [];
  const pairs: [number, number][] = [];
  const nodeOf = (point: Place): number => {
    for (let index = 0; index < xs.length; index += 1) {
      if (Math.hypot((xs[index] ?? 0) - point.x, (zs[index] ?? 0) - point.z) <= MERGE_METERS) {
        return index;
      }
    }
    xs.push(point.x);
    zs.push(point.z);
    return xs.length - 1;
  };
  for (const line of lines) {
    let previous: number | undefined;
    for (const point of thin(line, spacing)) {
      const node = nodeOf(point);
      if (previous !== undefined && previous !== node) pairs.push([previous, node]);
      previous = node;
    }
  }

  const count = xs.length;
  const degree = new Int32Array(count);
  for (const [a, b] of pairs) {
    degree[a] = (degree[a] ?? 0) + 1;
    degree[b] = (degree[b] ?? 0) + 1;
  }
  const offsets = new Int32Array(count + 1);
  for (let node = 0; node < count; node += 1) {
    offsets[node + 1] = (offsets[node] ?? 0) + (degree[node] ?? 0);
  }
  const targets = new Int32Array(pairs.length * 2);
  const lengths = new Float64Array(pairs.length * 2);
  const fill = Int32Array.from(offsets.subarray(0, count));
  const link = (from: number, to: number, length: number): void => {
    const slot = fill[from] ?? 0;
    targets[slot] = to;
    lengths[slot] = length;
    fill[from] = slot + 1;
  };
  const edgeA = new Int32Array(pairs.length);
  const edgeB = new Int32Array(pairs.length);
  pairs.forEach(([a, b], index) => {
    const length = Math.hypot((xs[b] ?? 0) - (xs[a] ?? 0), (zs[b] ?? 0) - (zs[a] ?? 0));
    link(a, b, length);
    link(b, a, length);
    edgeA[index] = a;
    edgeB[index] = b;
  });
  return {
    xs: Float64Array.from(xs),
    zs: Float64Array.from(zs),
    offsets,
    targets,
    lengths,
    edgeA,
    edgeB,
  };
}

let worldGraph: RoadGraph | undefined;

/** The graph of the region's roads: four roads that meet at the town junction. Built once. */
export function worldRoadGraph(): RoadGraph {
  worldGraph ??= buildRoadGraph(LAKE_IDS.map((lakeId) => roadOf(lakeId)));
  return worldGraph;
}

/** Where a point meets the network: the nearest point of the nearest edge. */
export interface GraphSnap {
  /** Index of the edge, or -1 for a graph without edges. */
  edge: number;
  /** Share of the way from the edge's first node to its second, 0 to 1. */
  t: number;
  x: number;
  z: number;
  /** Meters from the point to the network. */
  distance: number;
}

export function createSnap(): GraphSnap {
  return { edge: -1, t: 0, x: 0, z: 0, distance: Infinity };
}

/** The nearest point of the network to `(x, z)`. Written into `out` and returned. */
export function snapToGraph(graph: RoadGraph, x: number, z: number, out: GraphSnap): GraphSnap {
  out.edge = -1;
  out.distance = Infinity;
  for (let edge = 0; edge < graph.edgeA.length; edge += 1) {
    const a = graph.edgeA[edge] ?? 0;
    const b = graph.edgeB[edge] ?? 0;
    const ax = graph.xs[a] ?? 0;
    const az = graph.zs[a] ?? 0;
    const dx = (graph.xs[b] ?? 0) - ax;
    const dz = (graph.zs[b] ?? 0) - az;
    const lengthSquared = dx * dx + dz * dz;
    const t =
      lengthSquared === 0
        ? 0
        : Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / lengthSquared));
    const px = ax + dx * t;
    const pz = az + dz * t;
    const distance = Math.hypot(x - px, z - pz);
    if (distance < out.distance) {
      out.edge = edge;
      out.t = t;
      out.x = px;
      out.z = pz;
      out.distance = distance;
    }
  }
  return out;
}

/** How `findRoute` weighs going off the road. */
export interface RouteOptions {
  /** Off-road meters cost this many road meters. Default `OFF_ROAD_FACTOR`. */
  readonly offRoadFactor?: number;
  /**
   * The open area a point lies in (Town's square and streets, a lake's flat area), if any. An
   * off-road stretch inside one area costs its plain length: the ground there is flat and open,
   * so the route crosses it straight instead of detouring to the road.
   */
  readonly areaOf?: (x: number, z: number) => number | undefined;
}

/** A route to follow: a line from the start to the target. */
export interface Route {
  /** The points of the line, start first. Two at least. */
  readonly xs: Float64Array;
  readonly zs: Float64Array;
  /** Meters from the start to each point. */
  readonly along: Float64Array;
  /** Length of the route in meters. */
  readonly length: number;
  /** True when the route keeps to the roads for a part of the way. */
  readonly onRoads: boolean;
}

function routeOf(points: readonly (readonly [number, number])[], onRoads: boolean): Route {
  const kept: (readonly [number, number])[] = [];
  for (const point of points) {
    const last = kept.at(-1);
    if (
      last === undefined ||
      Math.hypot(point[0] - last[0], point[1] - last[1]) > SAME_POINT_METERS
    ) {
      kept.push(point);
    }
  }
  // A route always has two points, even to where the player already stands.
  const end = points.at(-1);
  if (kept.length === 1 && end !== undefined) kept.push(end);
  const xs = new Float64Array(kept.length);
  const zs = new Float64Array(kept.length);
  const along = new Float64Array(kept.length);
  kept.forEach(([x, z], index) => {
    xs[index] = x;
    zs[index] = z;
    if (index > 0) {
      along[index] =
        (along[index - 1] ?? 0) + Math.hypot(x - (xs[index - 1] ?? 0), z - (zs[index - 1] ?? 0));
    }
  });
  return { xs, zs, along, length: along[kept.length - 1] ?? 0, onRoads };
}

/** A binary heap of node indices by priority, smallest first. */
class NodeHeap {
  private readonly nodes: number[] = [];
  private readonly priorities: number[] = [];

  get size(): number {
    return this.nodes.length;
  }

  push(node: number, priority: number): void {
    const { nodes, priorities } = this;
    let index = nodes.length;
    nodes.push(node);
    priorities.push(priority);
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if ((priorities[parent] ?? 0) <= priority) break;
      nodes[index] = nodes[parent] ?? 0;
      priorities[index] = priorities[parent] ?? 0;
      index = parent;
    }
    nodes[index] = node;
    priorities[index] = priority;
  }

  pop(): number | undefined {
    const { nodes, priorities } = this;
    const top = nodes[0];
    const lastNode = nodes.pop();
    const lastPriority = priorities.pop();
    if (nodes.length === 0 || lastNode === undefined || lastPriority === undefined) return top;
    let index = 0;
    for (;;) {
      const left = index * 2 + 1;
      const right = left + 1;
      let smallest = index;
      let smallestPriority = lastPriority;
      if (left < nodes.length && (priorities[left] ?? 0) < smallestPriority) {
        smallest = left;
        smallestPriority = priorities[left] ?? 0;
      }
      if (right < nodes.length && (priorities[right] ?? 0) < smallestPriority) smallest = right;
      if (smallest === index) break;
      nodes[index] = nodes[smallest] ?? 0;
      priorities[index] = priorities[smallest] ?? 0;
      index = smallest;
    }
    nodes[index] = lastNode;
    priorities[index] = lastPriority;
    return top;
  }
}

/**
 * The nodes of the shortest way over the network from one snap point to another, with A*
 * (Euclidean distance is the heuristic: every edge is at least as long as the straight line).
 * Returns the road meters and the nodes passed, or undefined when no way connects them.
 */
function searchGraph(
  graph: RoadGraph,
  start: GraphSnap,
  goal: GraphSnap,
): { readonly meters: number; readonly nodes: readonly number[] } | undefined {
  const count = graph.xs.length;
  const startNode = count;
  const goalNode = count + 1;
  const startA = graph.edgeA[start.edge] ?? 0;
  const startB = graph.edgeB[start.edge] ?? 0;
  const goalA = graph.edgeA[goal.edge] ?? 0;
  const goalB = graph.edgeB[goal.edge] ?? 0;
  const edgeLength = (edge: number): number => {
    const a = graph.edgeA[edge] ?? 0;
    const b = graph.edgeB[edge] ?? 0;
    return Math.hypot(
      (graph.xs[b] ?? 0) - (graph.xs[a] ?? 0),
      (graph.zs[b] ?? 0) - (graph.zs[a] ?? 0),
    );
  };
  const startLength = edgeLength(start.edge);
  const goalLength = edgeLength(goal.edge);
  const heuristic = (node: number): number => {
    if (node === goalNode) return 0;
    const x = node === startNode ? start.x : (graph.xs[node] ?? 0);
    const z = node === startNode ? start.z : (graph.zs[node] ?? 0);
    return Math.hypot(goal.x - x, goal.z - z);
  };

  const cost = new Float64Array(count + 2).fill(Infinity);
  const cameFrom = new Int32Array(count + 2).fill(-1);
  const closed = new Uint8Array(count + 2);
  const open = new NodeHeap();
  cost[startNode] = 0;
  open.push(startNode, heuristic(startNode));

  const relax = (from: number, to: number, length: number): void => {
    const next = (cost[from] ?? Infinity) + length;
    if (next < (cost[to] ?? Infinity)) {
      cost[to] = next;
      cameFrom[to] = from;
      open.push(to, next + heuristic(to));
    }
  };

  while (open.size > 0) {
    const node = open.pop();
    if (node === undefined) break;
    if (closed[node] === 1) continue;
    closed[node] = 1;
    if (node === goalNode) break;
    if (node === startNode) {
      relax(node, startA, start.t * startLength);
      relax(node, startB, (1 - start.t) * startLength);
      // Both points on one edge: straight along it.
      if (start.edge === goal.edge) {
        relax(node, goalNode, Math.abs(goal.t - start.t) * startLength);
      }
      continue;
    }
    for (let slot = graph.offsets[node] ?? 0; slot < (graph.offsets[node + 1] ?? 0); slot += 1) {
      relax(node, graph.targets[slot] ?? 0, graph.lengths[slot] ?? 0);
    }
    if (node === goalA) relax(node, goalNode, goal.t * goalLength);
    if (node === goalB) relax(node, goalNode, (1 - goal.t) * goalLength);
  }

  const meters = cost[goalNode] ?? Infinity;
  if (!Number.isFinite(meters)) return undefined;
  const nodes: number[] = [];
  for (let node = cameFrom[goalNode] ?? -1; node >= 0 && node !== startNode;) {
    nodes.push(node);
    node = cameFrom[node] ?? -1;
  }
  nodes.reverse();
  return { meters, nodes };
}

/**
 * The route from one point to another: over the roads when that is cheaper, counting off-road
 * meters `OFF_ROAD_FACTOR` times (once inside one open area), otherwise straight across. The
 * off-road stretches at either end lead to and from the nearest point of the network.
 */
export function findRoute(
  graph: RoadGraph,
  from: Place,
  to: Place,
  options: RouteOptions = {},
): Route {
  const offRoadFactor = options.offRoadFactor ?? OFF_ROAD_FACTOR;
  const areaOf = options.areaOf;
  /** What an off-road stretch costs: its length, more unless it stays inside one open area. */
  const offRoadCost = (ax: number, az: number, bx: number, bz: number): number => {
    const meters = Math.hypot(bx - ax, bz - az);
    const area = areaOf?.(ax, az);
    return area !== undefined && area === areaOf?.(bx, bz) ? meters : meters * offRoadFactor;
  };
  const straight: readonly (readonly [number, number])[] = [
    [from.x, from.z],
    [to.x, to.z],
  ];
  const straightCost = offRoadCost(from.x, from.z, to.x, to.z);
  const start = snapToGraph(graph, from.x, from.z, createSnap());
  const goal = snapToGraph(graph, to.x, to.z, createSnap());
  if (start.edge < 0 || goal.edge < 0) return routeOf(straight, false);
  const search = searchGraph(graph, start, goal);
  if (search === undefined) return routeOf(straight, false);
  const roadCost =
    offRoadCost(from.x, from.z, start.x, start.z) +
    search.meters +
    offRoadCost(goal.x, goal.z, to.x, to.z);
  if (straightCost <= roadCost) return routeOf(straight, false);
  return routeOf(
    [
      [from.x, from.z],
      [start.x, start.z],
      ...search.nodes.map((node): readonly [number, number] => [
        graph.xs[node] ?? 0,
        graph.zs[node] ?? 0,
      ]),
      [goal.x, goal.z],
      [to.x, to.z],
    ],
    true,
  );
}
