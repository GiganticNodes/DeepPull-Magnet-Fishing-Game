import type { LakeId } from '@deeppull/game-data';

import type { FramePoint } from '../../systems/locations/location-data.ts';
import type { MapView } from '../../systems/navigation/map-view.ts';
import type { RouteLine } from '../../systems/navigation/route-tracker.ts';
import type { Place } from '../../systems/world-layout.ts';
import { MAP_BOUNDS, mapGeometry, type MapGeometry } from './map-geometry.ts';
import { POI_ICON_PATHS, VEHICLE_ICON_PATH, WAYPOINT_ICON_PATH } from './map-icons.ts';
import { createTerrainJob, type TerrainRaster } from './map-terrain.ts';
import type { PoiKind } from './points-of-interest.ts';

/**
 * How the maps draw on a 2D canvas: the colors, the land image, the paths of the roads, water,
 * and buildings (built once), and the marks drawn on top. Both the HUD minimap and the full map
 * draw with these, so they look the same. Nothing here allocates per frame once the paths are
 * built: draw loops pass a view and a matrix they keep.
 */

export const MAP_COLORS = {
  /** Past the edge of the land image: the dark stone of the frame. */
  rim: '#2f2924',
  /** The lake color of the palette (DESIGN.md: water, minimap lake) and its dark edge. */
  water: '#2fa7a8',
  waterEdge: '#1d7a80',
  roadCasing: 'rgb(43 33 28 / 75%)',
  road: '#f3e6c6',
  narrowRoad: '#e3c78f',
  bridge: '#b8642c',
  square: '#d8d5ca',
  building: '#6a6158',
  buildingEdge: '#2b211c',
  /** The route in gold with the ink line, as every bar fill of the interface. */
  route: '#ffcf4a',
  routeCasing: '#2b211c',
  badge: 'rgb(43 33 28 / 92%)',
  badgeEdge: 'rgb(255 244 220 / 85%)',
  icon: '#fff4dc',
  lakeIcon: '#8fd0e0',
  /** The red of a map mark (DESIGN.md, red). */
  waypoint: '#c8402c',
  player: '#fff4dc',
  playerEdge: '#2b211c',
} as const;

/** Roads at least this wide count as wide roads; narrower ones are the forest track. */
const WIDE_ROAD_METERS = 6;

// The land image.

let terrainCanvas: HTMLCanvasElement | undefined;
let terrainStarted = false;
const terrainListeners = new Set<() => void>();

function paint(raster: TerrainRaster): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = raster.width;
  canvas.height = raster.height;
  const context = canvas.getContext('2d');
  if (context !== null) {
    const image = context.createImageData(raster.width, raster.height);
    image.data.set(raster.pixels);
    context.putImageData(image, 0, 0);
  }
  return canvas;
}

/** Milliseconds of work per slice of the land image, and the pause between slices. */
const TERRAIN_SLICE_MS = 6;
const TERRAIN_PAUSE_MS = 16;

/**
 * The land image, or undefined while it is being built: the first call starts it, a few
 * milliseconds at a time between frames. `onReady` runs once it is done.
 */
export function landImage(onReady?: () => void): HTMLCanvasElement | undefined {
  if (terrainCanvas !== undefined) return terrainCanvas;
  if (onReady !== undefined) terrainListeners.add(onReady);
  if (!terrainStarted && typeof document !== 'undefined') {
    terrainStarted = true;
    const job = createTerrainJob(MAP_BOUNDS);
    const work = (): void => {
      if (!job.step(TERRAIN_SLICE_MS)) {
        setTimeout(work, TERRAIN_PAUSE_MS);
        return;
      }
      terrainCanvas = paint(job.raster);
      for (const listener of terrainListeners) listener();
      terrainListeners.clear();
    };
    setTimeout(work, TERRAIN_PAUSE_MS);
  }
  return undefined;
}

// The paths of the world.

export interface MapPaths {
  readonly wideRoads: Path2D;
  readonly narrowRoads: Path2D;
  readonly bridges: Path2D;
  readonly water: Path2D;
  readonly buildings: Path2D;
  readonly square: Path2D;
  /** The widest surface of each kind, in meters. */
  readonly wideWidth: number;
  readonly narrowWidth: number;
  readonly bridgeWidth: number;
}

function linePath(path: Path2D, points: readonly Place[]): void {
  points.forEach((point, index) => {
    if (index === 0) path.moveTo(point.x, point.z);
    else path.lineTo(point.x, point.z);
  });
}

function outlinePath(path: Path2D, points: readonly Place[]): void {
  linePath(path, points);
  path.closePath();
}

function buildPaths(geometry: MapGeometry): MapPaths {
  const wideRoads = new Path2D();
  const narrowRoads = new Path2D();
  const bridges = new Path2D();
  let wideWidth = 0;
  let narrowWidth = 0;
  let bridgeWidth = 0;
  for (const run of geometry.roads) {
    if (run.bridge) {
      linePath(bridges, run.points);
      bridgeWidth = Math.max(bridgeWidth, run.width);
    } else if (run.width >= WIDE_ROAD_METERS) {
      linePath(wideRoads, run.points);
      wideWidth = Math.max(wideWidth, run.width);
    } else {
      linePath(narrowRoads, run.points);
      narrowWidth = Math.max(narrowWidth, run.width);
    }
  }
  const water = new Path2D();
  for (const outline of geometry.water) outlinePath(water, outline);
  const buildings = new Path2D();
  for (const outline of geometry.buildings) outlinePath(buildings, outline);
  const square = new Path2D();
  square.arc(geometry.square.x, geometry.square.z, geometry.square.radius, 0, Math.PI * 2);
  return {
    wideRoads,
    narrowRoads,
    bridges,
    water,
    buildings,
    square,
    wideWidth,
    narrowWidth,
    bridgeWidth,
  };
}

let paths: MapPaths | undefined;
let pathsFor: ReadonlyMap<LakeId, readonly FramePoint[]> | undefined;

/** The paths of the world for the lake outlines known now. Rebuilt only when those change. */
export function mapPaths(outlines: ReadonlyMap<LakeId, readonly FramePoint[]>): MapPaths {
  if (paths === undefined || pathsFor !== outlines) {
    paths = buildPaths(mapGeometry(outlines));
    pathsFor = outlines;
  }
  return paths;
}

// Drawing.

/** Sets the transform of a view: world meters in, device pixels out. */
export function applyWorldTransform(
  context: CanvasRenderingContext2D,
  matrix: Float64Array,
  pixelRatio: number,
): void {
  context.setTransform(
    (matrix[0] ?? 1) * pixelRatio,
    (matrix[1] ?? 0) * pixelRatio,
    (matrix[2] ?? 0) * pixelRatio,
    (matrix[3] ?? 1) * pixelRatio,
    (matrix[4] ?? 0) * pixelRatio,
    (matrix[5] ?? 0) * pixelRatio,
  );
}

/** Sets the transform of the screen: CSS pixels in, device pixels out. */
export function applyScreenTransform(context: CanvasRenderingContext2D, pixelRatio: number): void {
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
}

/** How the land reads at a scale: roads never thinner than this many CSS pixels. */
export interface LandStyle {
  readonly minRoadPixels: number;
  /** Buildings show only from this many pixels per meter on. */
  readonly buildingScale: number;
}

function strokeRoad(
  context: CanvasRenderingContext2D,
  path: Path2D,
  widthMeters: number,
  color: string,
  view: MapView,
  style: LandStyle,
): void {
  const width = Math.max(widthMeters, style.minRoadPixels / view.scale);
  context.strokeStyle = MAP_COLORS.roadCasing;
  context.lineWidth = width + 2 / view.scale;
  context.stroke(path);
  context.strokeStyle = color;
  context.lineWidth = width;
  context.stroke(path);
}

/**
 * Draws the land, the water, the roads, the square, and the buildings of a view. Leaves the
 * world transform set.
 */
export function drawLand(
  context: CanvasRenderingContext2D,
  view: MapView,
  matrix: Float64Array,
  pixelRatio: number,
  world: MapPaths,
  style: LandStyle,
): void {
  applyScreenTransform(context, pixelRatio);
  context.fillStyle = MAP_COLORS.rim;
  context.fillRect(0, 0, view.width, view.height);
  applyWorldTransform(context, matrix, pixelRatio);
  const land = landImage();
  if (land !== undefined) {
    context.imageSmoothingEnabled = true;
    context.drawImage(
      land,
      MAP_BOUNDS.minX,
      MAP_BOUNDS.minZ,
      MAP_BOUNDS.maxX - MAP_BOUNDS.minX,
      MAP_BOUNDS.maxZ - MAP_BOUNDS.minZ,
    );
  }
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.fillStyle = MAP_COLORS.water;
  context.fill(world.water);
  context.strokeStyle = MAP_COLORS.waterEdge;
  context.lineWidth = 1.2 / view.scale;
  context.stroke(world.water);

  context.fillStyle = MAP_COLORS.square;
  context.fill(world.square);
  strokeRoad(context, world.narrowRoads, world.narrowWidth, MAP_COLORS.narrowRoad, view, style);
  strokeRoad(context, world.wideRoads, world.wideWidth, MAP_COLORS.road, view, style);
  strokeRoad(context, world.bridges, world.bridgeWidth, MAP_COLORS.bridge, view, style);

  if (view.scale >= style.buildingScale) {
    context.fillStyle = MAP_COLORS.building;
    context.fill(world.buildings);
    context.strokeStyle = MAP_COLORS.buildingEdge;
    context.lineWidth = 1 / view.scale;
    context.stroke(world.buildings);
  }
}

/**
 * Draws the part of a route still ahead (`trimmedLine` of `route-tracker.ts`) as a bold line
 * with a dark edge. Expects the world transform.
 */
export function drawRoute(
  context: CanvasRenderingContext2D,
  line: RouteLine,
  view: MapView,
  widthPixels: number,
): void {
  if (line.count < 2) return;
  context.beginPath();
  for (let index = 0; index < line.count; index += 1) {
    const x = line.xs[index] ?? 0;
    const z = line.zs[index] ?? 0;
    if (index === 0) context.moveTo(x, z);
    else context.lineTo(x, z);
  }
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.strokeStyle = MAP_COLORS.routeCasing;
  context.lineWidth = (widthPixels + 2.5) / view.scale;
  context.stroke();
  context.strokeStyle = MAP_COLORS.route;
  context.lineWidth = widthPixels / view.scale;
  context.stroke();
}

/** The dashes of the way back to the route, in world units; refilled per draw, never reallocated. */
const connectorDash = [0, 0];
const NO_DASH: number[] = [];

/**
 * Draws the way from a player who strayed back to the nearest point of the route: a thin dashed
 * line in the route's color. Expects the world transform.
 */
export function drawRouteConnector(
  context: CanvasRenderingContext2D,
  fromX: number,
  fromZ: number,
  toX: number,
  toZ: number,
  view: MapView,
  widthPixels: number,
): void {
  context.beginPath();
  context.moveTo(fromX, fromZ);
  context.lineTo(toX, toZ);
  context.lineCap = 'round';
  connectorDash[0] = (widthPixels * 1.2) / view.scale;
  connectorDash[1] = (widthPixels * 1.6) / view.scale;
  context.setLineDash(connectorDash);
  context.strokeStyle = MAP_COLORS.routeCasing;
  context.lineWidth = (widthPixels + 2) / view.scale;
  context.stroke();
  context.strokeStyle = MAP_COLORS.route;
  context.lineWidth = widthPixels / view.scale;
  context.stroke();
  context.setLineDash(NO_DASH);
}

const iconPaths = new Map<string, Path2D>();

function iconPath(data: string): Path2D {
  let path = iconPaths.get(data);
  if (path === undefined) {
    path = new Path2D(data);
    iconPaths.set(data, path);
  }
  return path;
}

/** Strokes an icon of the 24 unit grid centered on a screen point. Expects the screen transform. */
function strokeIcon(
  context: CanvasRenderingContext2D,
  data: string,
  x: number,
  y: number,
  size: number,
  color: string,
  pixelRatio: number,
): void {
  const scale = size / 24;
  context.setTransform(
    scale * pixelRatio,
    0,
    0,
    scale * pixelRatio,
    (x - size / 2) * pixelRatio,
    (y - size / 2) * pixelRatio,
  );
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.strokeStyle = color;
  context.lineWidth = 2.1;
  context.stroke(iconPath(data));
  applyScreenTransform(context, pixelRatio);
}

/** A round badge with the icon of a marked place, at a screen point. */
export function drawPoi(
  context: CanvasRenderingContext2D,
  kind: PoiKind,
  x: number,
  y: number,
  size: number,
  pixelRatio: number,
): void {
  applyScreenTransform(context, pixelRatio);
  context.beginPath();
  context.arc(x, y, size / 2, 0, Math.PI * 2);
  context.fillStyle = MAP_COLORS.badge;
  context.fill();
  context.lineWidth = 1;
  context.strokeStyle = MAP_COLORS.badgeEdge;
  context.stroke();
  const lake = kind === 'landing' || kind === 'fishing';
  strokeIcon(
    context,
    POI_ICON_PATHS[kind],
    x,
    y,
    size * 0.68,
    lake ? MAP_COLORS.lakeIcon : MAP_COLORS.icon,
    pixelRatio,
  );
}

/** The parked vehicle, as a badge like the places. */
export function drawParkedVehicle(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  pixelRatio: number,
): void {
  applyScreenTransform(context, pixelRatio);
  context.beginPath();
  context.arc(x, y, size / 2, 0, Math.PI * 2);
  context.fillStyle = MAP_COLORS.badge;
  context.fill();
  context.lineWidth = 1.5;
  context.strokeStyle = MAP_COLORS.route;
  context.stroke();
  strokeIcon(context, VEHICLE_ICON_PATH, x, y, size * 0.7, MAP_COLORS.icon, pixelRatio);
}

/** The waypoint: a pin whose tip is on the point. */
export function drawWaypoint(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  pixelRatio: number,
): void {
  const scale = size / 24;
  // The tip of the pin is at (12, 21) of the grid.
  context.setTransform(
    scale * pixelRatio,
    0,
    0,
    scale * pixelRatio,
    (x - 12 * scale) * pixelRatio,
    (y - 21 * scale) * pixelRatio,
  );
  const path = iconPath(WAYPOINT_ICON_PATH);
  context.fillStyle = MAP_COLORS.waypoint;
  context.fill(path, 'evenodd');
  context.lineWidth = 1.6;
  context.lineJoin = 'round';
  context.strokeStyle = MAP_COLORS.playerEdge;
  context.stroke(path);
  applyScreenTransform(context, pixelRatio);
}

/**
 * The player: an arrow pointing at `angle` (clockwise from up). At the wheel it is broader, like
 * the vehicle seen from above.
 */
export function drawPlayer(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  size: number,
  driving: boolean,
  pixelRatio: number,
): void {
  const cos = Math.cos(angle) * pixelRatio;
  const sin = Math.sin(angle) * pixelRatio;
  context.setTransform(cos, sin, -sin, cos, x * pixelRatio, y * pixelRatio);
  const half = size / 2;
  const wing = driving ? half * 0.85 : half * 0.7;
  context.beginPath();
  context.moveTo(0, -half);
  context.lineTo(wing, half);
  context.lineTo(0, half * 0.5);
  context.lineTo(-wing, half);
  context.closePath();
  context.fillStyle = MAP_COLORS.player;
  context.fill();
  context.lineWidth = 2;
  context.lineJoin = 'round';
  context.strokeStyle = MAP_COLORS.playerEdge;
  context.stroke();
  applyScreenTransform(context, pixelRatio);
}
