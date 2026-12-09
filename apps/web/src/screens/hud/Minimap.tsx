import { MossTuft, createIcon } from '@deeppull/ui';
import { useEffect, useMemo, useRef } from 'react';

import { DISPLAY_FACE, canvasFont, loadCanvasFont } from '../../lib/canvas-fonts.ts';
import { formatDistance } from '../../lib/format.ts';
import { useNavigationStore } from '../../state/navigation-store.ts';
import { useTravelPostStore } from '../../state/travel-post-store.ts';
import { shownRemaining } from '../../systems/navigation/guidance.ts';
import {
  createMapView,
  createPoint,
  followRange,
  minimapRange,
  rotationForHeading,
  screenAngleOf,
  viewMatrix,
  worldToScreen,
} from '../../systems/navigation/map-view.ts';
import {
  cameraHeading,
  createFix,
  parkedVehicle,
  readFix,
} from '../../systems/navigation/navigator.ts';
import {
  createRouteLine,
  needsConnector,
  trimmedLine,
} from '../../systems/navigation/route-tracker.ts';
import { guideFeed, trackFix, useGuide } from '../../systems/navigation/use-guide.ts';
import {
  drawLand,
  drawParkedVehicle,
  drawPlayer,
  drawPoi,
  drawRoute,
  drawRouteConnector,
  drawWaypoint,
  applyScreenTransform,
  mapPaths,
} from '../map/map-art.ts';
import { WAYPOINT_ICON_PATH } from '../map/map-icons.ts';
import { useMapLocations } from '../map/map-locations.ts';
import { markShows, pointsOfInterest } from '../map/points-of-interest.ts';
import { togglePanel } from '../panels.ts';

/** The waypoint pin, beside the distance left. */
const PinIcon = createIcon('waypoint', <path d={WAYPOINT_ICON_PATH} />);

/** The minimap redraws at most this often, in milliseconds: 20 times per second. */
const FRAME_MS = 50;
/** Device pixels per CSS pixel, at most: a sharper map costs fill rate for nothing. */
const MAX_PIXEL_RATIO = 2;
/** Size of the badges and of the player's arrow, in CSS pixels. */
const BADGE_PIXELS = 17;
const ARROW_PIXELS = 15;
/** Room kept between the rim and a mark, in CSS pixels. */
const RIM_PIXELS = 3;
const LAND_STYLE = { minRoadPixels: 3, buildingScale: 0.5 } as const;
/** The north mark: a small sand key cap on the rim, `N` in the display face (Quarry Stone). */
const NORTH_PIXELS = 15;
const NORTH_FONT = canvasFont(400, 11, DISPLAY_FACE);
/** Palette of the interface (`--dp-sand`, `--dp-sand-light`, `--dp-ink`): a canvas reads no CSS. */
const NORTH_FILL = '#e3c78f';
const NORTH_LIGHT = '#f8e7bf';
const NORTH_INK = '#2b211c';

/**
 * Whether the display face is loaded (or its wait ran out), so the `N` is not drawn in a fallback
 * face while the face is still on its way: a canvas does not wait for a web font by itself.
 */
function useFontReady(font: string): { current: boolean } {
  const ready = useRef(false);
  useEffect(() => {
    let live = true;
    void loadCanvasFont(font).then(() => {
      if (live) ready.current = true;
    });
    return () => {
      live = false;
    };
  }, [font]);
  return ready;
}

/** The point where a ray from the middle of a square leaves it, `reach` from the middle. */
function onSquareRim(half: number, reach: number, angle: number, out: { x: number; y: number }) {
  const dx = Math.sin(angle);
  const dy = -Math.cos(angle);
  const along = reach / Math.max(Math.abs(dx), Math.abs(dy));
  out.x = half + dx * along;
  out.y = half + dy * along;
}

/**
 * The minimap at the top right of the HUD, like a racing or open world game (PRD 14): the land,
 * the roads, the water, and Town's buildings around the player in a riveted slate frame, turned
 * with the camera so that ahead is up, with a north mark on the rim. It zooms out as the vehicle
 * speeds up. The marked places show as small badges, the parked vehicle as a car, the waypoint as
 * a pin (on the rim when it lies beyond), and the route to it as a gold line, with the distance
 * left under the map. A click opens the full map.
 *
 * It draws to a 2D canvas 20 times per second from the shared paths of `map-art.ts`; the land
 * image and the paths are built once. Public world layout and the player's own position only.
 *
 * @param hidden True while a panel covers the world: the map stops drawing; the guide runs on.
 */
export function Minimap({ hidden }: { readonly hidden: boolean }) {
  useGuide();
  const locations = useMapLocations();
  // The travel posts this player marked show too (ADR 0011).
  const markedPosts = useTravelPostStore((state) => state.marked);
  const pois = useMemo(
    () => pointsOfInterest(locations.spots, markedPosts),
    [locations.spots, markedPosts],
  );
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const distanceRef = useRef<HTMLSpanElement>(null);
  const distanceTextRef = useRef<HTMLSpanElement>(null);
  const fontReady = useFontReady(NORTH_FONT);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (hidden || canvas === null || context === null || context === undefined) return;
    const world = mapPaths(locations.outlines);
    const view = createMapView();
    const matrix = new Float64Array(6);
    const point = createPoint();
    const fix = createFix();
    const line = createRouteLine();
    let range = Number.NaN;
    let last = 0;
    let shownMeters = -1;
    let frame = 0;
    const north = createPoint();

    const draw = (time: number): void => {
      frame = requestAnimationFrame(draw);
      if (last !== 0 && time - last < FRAME_MS) return;
      const seconds = last === 0 ? 0 : (time - last) / 1_000;
      last = time;

      const size = canvas.clientWidth;
      if (size <= 0) return;
      const pixelRatio = Math.min(MAX_PIXEL_RATIO, window.devicePixelRatio || 1);
      const pixels = Math.round(size * pixelRatio);
      if (canvas.width !== pixels || canvas.height !== pixels) {
        canvas.width = pixels;
        canvas.height = pixels;
      }
      // Half the side of the square map: the range reaches from the middle to an edge.
      const radius = size / 2;

      readFix(fix);
      range = followRange(range, minimapRange(fix.speed, fix.driving), seconds);
      view.cx = fix.x;
      view.cz = fix.z;
      view.width = size;
      view.height = size;
      view.scale = radius / range;
      view.rotation = Number.isNaN(cameraHeading.value)
        ? 0
        : rotationForHeading(cameraHeading.value);
      viewMatrix(view, matrix);

      context.save();
      applyScreenTransform(context, pixelRatio);
      context.clearRect(0, 0, size, size);
      drawLand(context, view, matrix, pixelRatio, world, LAND_STYLE);
      const { route, waypoint } = useNavigationStore.getState();
      // Only the way ahead: the part behind the player is cut off as the player moves on.
      const tracker = guideFeed.tracker;
      if (route !== undefined) {
        trackFix(route, fix);
        if (needsConnector(tracker)) {
          const { playerX, playerZ } = tracker;
          drawRouteConnector(context, playerX, playerZ, tracker.x, tracker.z, view, 2.5);
        }
        drawRoute(context, trimmedLine(tracker, line), view, 4);
      }

      const inner = radius - BADGE_PIXELS / 2 - RIM_PIXELS;
      for (const poi of pois) {
        if (!markShows(poi.kind, view.scale)) continue;
        worldToScreen(view, poi.x, poi.z, point);
        if (Math.max(Math.abs(point.x - radius), Math.abs(point.y - radius)) > inner) continue;
        drawPoi(context, poi.kind, point.x, point.y, BADGE_PIXELS, pixelRatio);
      }
      const parked = parkedVehicle();
      if (parked !== undefined) {
        worldToScreen(view, parked.x, parked.z, point);
        if (Math.max(Math.abs(point.x - radius), Math.abs(point.y - radius)) <= inner) {
          drawParkedVehicle(context, point.x, point.y, BADGE_PIXELS, pixelRatio);
        }
      }
      if (waypoint !== undefined) {
        worldToScreen(view, waypoint.x, waypoint.z, point);
        const dx = point.x - radius;
        const dy = point.y - radius;
        const away = Math.max(Math.abs(dx), Math.abs(dy));
        const reach = radius - RIM_PIXELS - 2;
        // Beyond the edge the pin stands on the rim, in its direction.
        const share = away > reach ? reach / away : 1;
        drawWaypoint(
          context,
          radius + dx * share,
          radius + dy * share,
          share < 1 ? 15 : 20,
          pixelRatio,
        );
      }
      drawPlayer(
        context,
        radius,
        radius,
        screenAngleOf(fix.heading, view.rotation),
        ARROW_PIXELS,
        fix.driving,
        pixelRatio,
      );
      context.restore();

      // North on the rim (the frame itself is the slab around the canvas): a sand key cap.
      applyScreenTransform(context, pixelRatio);
      onSquareRim(radius, radius - NORTH_PIXELS / 2 - 2, view.rotation, north);
      const corner = NORTH_PIXELS / 2;
      context.fillStyle = NORTH_INK;
      context.fillRect(north.x - corner, north.y - corner + 2, NORTH_PIXELS, NORTH_PIXELS);
      context.fillStyle = NORTH_FILL;
      context.fillRect(north.x - corner, north.y - corner, NORTH_PIXELS, NORTH_PIXELS);
      context.fillStyle = NORTH_LIGHT;
      context.fillRect(north.x - corner, north.y - corner, NORTH_PIXELS, 2);
      context.lineWidth = 1.5;
      context.strokeStyle = NORTH_INK;
      context.strokeRect(north.x - corner, north.y - corner, NORTH_PIXELS, NORTH_PIXELS);
      if (fontReady.current) {
        context.font = NORTH_FONT;
        context.fillStyle = NORTH_INK;
        context.textAlign = 'center';
        context.textBaseline = 'middle';
        context.fillText('N', north.x, north.y + 1);
      }

      // The distance left along the route, written only when the shown number changes.
      const toGo = route === undefined ? Number.NaN : tracker.toGo;
      const meters = Number.isNaN(toGo) ? 0 : shownRemaining(toGo);
      if (meters !== shownMeters) {
        shownMeters = meters;
        const plate = distanceRef.current;
        const text = distanceTextRef.current;
        if (plate !== null && text !== null) {
          plate.toggleAttribute('data-shown', meters !== 0);
          text.textContent = meters === 0 ? '' : formatDistance(meters);
        }
      }
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [hidden, pois, locations.outlines, fontReady]);

  return (
    <div className="dp-minimap" hidden={hidden}>
      <MossTuft className="dp-minimap__moss" size={34} />
      <button
        type="button"
        className="dp-minimap__map dp-slab dp-slab--md dp-slab--riveted dp-stone--slate"
        aria-label="Open the map"
        title="Map"
        onClick={() => {
          togglePanel('map');
        }}
      >
        <canvas ref={canvasRef} className="dp-minimap__canvas" aria-hidden="true" />
      </button>
      <span
        ref={distanceRef}
        className="dp-minimap__distance dp-slab dp-slab--sm dp-slab--plain dp-stone--stone"
      >
        <PinIcon />
        <span ref={distanceTextRef} />
      </span>
    </div>
  );
}
