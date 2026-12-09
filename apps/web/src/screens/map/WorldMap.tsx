import { LAKE_IDS, lakeById } from '@deeppull/game-data';
import { Button, IconButton, createIcon } from '@deeppull/ui';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';

import './world-map.css';

import { DISPLAY_FACE, canvasFont, loadCanvasFont } from '../../lib/canvas-fonts.ts';
import { formatDistance } from '../../lib/format.ts';
import { useNavigationStore } from '../../state/navigation-store.ts';
import { useTravelPostStore } from '../../state/travel-post-store.ts';
import { isTravelPostId, travelPostById } from '../../systems/fast-travel/travel-posts.ts';
import { onInputReset } from '../../systems/input/input.ts';
import { shownRemaining } from '../../systems/navigation/guidance.ts';
import {
  clampViewCenter,
  createMapView,
  createPoint,
  panBy,
  screenAngleOf,
  screenToWorld,
  viewMatrix,
  worldToScreen,
  zoomAbout,
  type MapView,
} from '../../systems/navigation/map-view.ts';
import { createFix, parkedVehicle, readFix } from '../../systems/navigation/navigator.ts';
import {
  createRouteLine,
  needsConnector,
  trimmedLine,
} from '../../systems/navigation/route-tracker.ts';
import { guideFeed, trackFix } from '../../systems/navigation/use-guide.ts';
import { lakeSite, placeOf } from '../../systems/world-layout.ts';
import {
  MAP_COLORS,
  applyScreenTransform,
  drawLand,
  drawParkedVehicle,
  drawPlayer,
  drawPoi,
  drawRoute,
  drawRouteConnector,
  drawWaypoint,
  landImage,
  mapPaths,
} from './map-art.ts';
import { MAP_BOUNDS } from './map-geometry.ts';
import {
  LOCATE_ICON_PATH,
  MINUS_ICON_PATH,
  PLUS_ICON_PATH,
  POI_ICON_PATHS,
  WAYPOINT_ICON_PATH,
} from './map-icons.ts';
import { TravelHereButton } from '../fast-travel/TravelPostRows.tsx';
import { useMapLocations } from './map-locations.ts';
import {
  POI_KIND_LABELS,
  markShows,
  poiNear,
  pointsOfInterest,
  postIdOf,
  reachablePoint,
  type PoiKind,
  type PointOfInterest,
} from './points-of-interest.ts';

const PlusIcon = createIcon('zoom-in', <path d={PLUS_ICON_PATH} />);
const MinusIcon = createIcon('zoom-out', <path d={MINUS_ICON_PATH} />);
const LocateIcon = createIcon('locate', <path d={LOCATE_ICON_PATH} />);
const PinIcon = createIcon('waypoint', <path d={WAYPOINT_ICON_PATH} />);

/** The kinds the legend explains, in its order. */
const LEGEND: readonly PoiKind[] = [
  'merchant',
  'workshop',
  'stall',
  'board',
  'museum',
  'fuel',
  'landing',
  'fishing',
  'post',
];

const LEGEND_ICONS = Object.fromEntries(
  LEGEND.map((kind) => [kind, createIcon(`map-${kind}`, <path d={POI_ICON_PATHS[kind]} />)]),
) as Readonly<Record<PoiKind, ReturnType<typeof createIcon>>>;

/** The full map redraws at least this often while open, for the moving player, in ms. */
const REFRESH_MS = 100;
const MAX_PIXEL_RATIO = 2;
/** Zoom limits in pixels per meter: the closest view, and how much of the land fits at most. */
const MAX_SCALE = 4;
const FIT_SHARE = 1.1;
/** The view the map opens with: this many meters across. */
const OPENING_METERS = 1_400;
/** A press that moves less than this many pixels is a click, not a drag. */
const CLICK_PIXELS = 6;
/** A click this close to a badge or the pin lands on it, in pixels. */
const HIT_PIXELS = 14;
const BADGE_PIXELS = 20;
/** The place names: the display face, in cream with the ink line (DESIGN.md, Type). */
const PLACE_FONT = canvasFont(400, 13, DISPLAY_FACE);
const ARROW_PIXELS = 18;
/** Each zoom button and key step zooms by this factor. */
const ZOOM_STEP = 1.6;
/** Keyboard and pad panning, in pixels per press and per second. */
const KEY_PAN_PIXELS = 80;
const PAD_PAN_PIXELS = 700;
const PAD_DEADZONE = 0.2;
/**
 * Gamepad controls of the map (standard mapping), on what the game leaves free: the right stick
 * pans, the bumpers zoom, and the right stick press sets the pin. The left stick, the d-pad, and
 * the triggers keep moving the angler or the vehicle.
 */
const PAD = { leftBumper: 4, rightBumper: 5, rightStick: 11 } as const;

const LAND_STYLE = { minRoadPixels: 2.5, buildingScale: 0.4 } as const;

/** The smallest zoom: the whole land fits in the view. */
function fitScale(view: MapView): number {
  return Math.min(
    view.width / ((MAP_BOUNDS.maxX - MAP_BOUNDS.minX) * FIT_SHARE),
    view.height / ((MAP_BOUNDS.maxZ - MAP_BOUNDS.minZ) * FIT_SHARE),
  );
}

/** The names on the full map: Town and each lake, under the end of its road. */
const PLACE_NAMES: readonly { readonly x: number; readonly z: number; readonly name: string }[] = [
  { ...placeOf(0), name: 'Town' },
  ...LAKE_IDS.map((lakeId) => ({ ...lakeSite(lakeId).landing, name: lakeById(lakeId).name })),
];

/** What the pad did at the last poll: a press counts once. */
interface PadMemory {
  rightStick: boolean;
}

/**
 * The full map of the map panel: the whole region drawn like the minimap, north up, to pan by
 * dragging (or the arrow keys, or the right stick) and zoom with the wheel, a pinch, the buttons,
 * or the bumpers. A click or tap sets the waypoint: on a marked place it takes the place, in a
 * lake it goes to the lake's fishing spot, anywhere else it stays where it was set. A click on
 * the pin removes it, as does Clear. With the keyboard or a pad, a cross marks the middle of
 * the map: Enter, or the right stick press, sets the pin there.
 *
 * The waypoint is navigation only: the guide shows the way, and travel stays the panel's
 * `travel` transaction with every rule of the contract.
 */
export function WorldMap() {
  const locations = useMapLocations();
  const markedPosts = useTravelPostStore((state) => state.marked);
  const pois = useMemo(
    () => pointsOfInterest(locations.spots, markedPosts),
    [locations.spots, markedPosts],
  );
  const waypoint = useNavigationStore((state) => state.waypoint);
  // A pin on a marked travel post offers fast travel there (ADR 0011).
  const pinnedPost =
    waypoint === undefined
      ? undefined
      : pois.find((poi) => poi.kind === 'post' && poi.x === waypoint.x && poi.z === waypoint.z);
  const pinnedPostId = pinnedPost === undefined ? undefined : postIdOf(pinnedPost);
  const setWaypoint = useNavigationStore((state) => state.setWaypoint);
  const clearWaypoint = useNavigationStore((state) => state.clearWaypoint);
  const frameRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const distanceRef = useRef<HTMLSpanElement>(null);
  const [view] = useState(createMapView);
  const placed = useRef(false);
  const dirty = useRef(true);
  /** True while the keyboard or a pad steers: the cross shows the middle. */
  const [steering, setSteering] = useState(false);
  const steeringRef = useRef(false);
  steeringRef.current = steering;

  /** Sets the pin at a screen point, or takes it away when the point is on it. */
  const pinAt = (sx: number, sy: number): void => {
    const scratch = createPoint();
    const current = useNavigationStore.getState().waypoint;
    if (current !== undefined) {
      worldToScreen(view, current.x, current.z, scratch);
      if (Math.hypot(scratch.x - sx, scratch.y - sy) <= HIT_PIXELS) {
        clearWaypoint();
        dirty.current = true;
        return;
      }
    }
    screenToWorld(view, sx, sy, scratch);
    const visible = pois.filter((poi) => markShows(poi.kind, view.scale));
    const poi: PointOfInterest | undefined = poiNear(
      visible,
      scratch.x,
      scratch.y,
      HIT_PIXELS / view.scale,
    );
    if (poi !== undefined) {
      setWaypoint({ x: poi.x, z: poi.z, label: poi.label });
    } else {
      const point = reachablePoint(scratch.x, scratch.y, locations.spots);
      setWaypoint({ x: point.x, z: point.z });
    }
    dirty.current = true;
  };
  const pinAtRef = useRef(pinAt);
  pinAtRef.current = pinAt;

  const zoomBy = (factor: number): void => {
    zoomAbout(
      view,
      factor,
      view.width / 2,
      view.height / 2,
      fitScale(view),
      MAX_SCALE,
      createPoint(),
    );
    clampViewCenter(view, MAP_BOUNDS);
    dirty.current = true;
  };

  const centerOnPlayer = (): void => {
    const fix = readFix(createFix());
    view.cx = fix.x;
    view.cz = fix.z;
    dirty.current = true;
  };

  // The drawing loop, the size of the canvas, the pointer, the wheel, and the pad.
  useEffect(() => {
    const frame = frameRef.current;
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (frame === null || canvas === null || context === null || context === undefined) return;
    const world = mapPaths(locations.outlines);
    const matrix = new Float64Array(6);
    const point = createPoint();
    const fix = createFix();
    const routeLine = createRouteLine();
    const pad: PadMemory = { rightStick: false };
    let pixelRatio = 1;
    let lastDraw = 0;
    let lastTime = 0;
    let animation = 0;
    // The names wait for their face: a canvas never redraws a fallback by itself.
    let namesReady = false;
    let disposed = false;
    void loadCanvasFont(PLACE_FONT).then(() => {
      if (disposed) return;
      namesReady = true;
      dirty.current = true;
    });

    const resize = (): void => {
      const width = frame.clientWidth;
      const height = frame.clientHeight;
      if (width <= 0 || height <= 0) return;
      pixelRatio = Math.min(MAX_PIXEL_RATIO, window.devicePixelRatio || 1);
      canvas.width = Math.round(width * pixelRatio);
      canvas.height = Math.round(height * pixelRatio);
      view.width = width;
      view.height = height;
      if (!placed.current) {
        placed.current = true;
        readFix(fix);
        view.cx = fix.x;
        view.cz = fix.z;
        view.scale = Math.max(fitScale(view), width / OPENING_METERS);
      }
      view.scale = Math.min(MAX_SCALE, Math.max(fitScale(view), view.scale));
      dirty.current = true;
    };
    const observer = new ResizeObserver(resize);
    observer.observe(frame);
    resize();

    const readPad = (seconds: number): void => {
      if (typeof navigator.getGamepads !== 'function') return;
      let pads: readonly (Gamepad | null)[];
      try {
        pads = navigator.getGamepads();
      } catch {
        // A permissions policy may forbid the API.
        return;
      }
      const gamepad = pads.find((candidate) => candidate !== null) ?? undefined;
      if (gamepad === undefined) return;
      const axis = (index: number): number => {
        const value = gamepad.axes[index] ?? 0;
        return Math.abs(value) < PAD_DEADZONE ? 0 : value;
      };
      const pressed = (index: number): number => gamepad.buttons[index]?.value ?? 0;
      const dx = axis(2);
      const dy = axis(3);
      const zoom = pressed(PAD.rightBumper) - pressed(PAD.leftBumper);
      const stick = gamepad.buttons[PAD.rightStick]?.pressed === true;
      const active = dx !== 0 || dy !== 0 || Math.abs(zoom) > 0.05 || stick;
      if (active && !steeringRef.current) setSteering(true);
      if (dx !== 0 || dy !== 0) {
        // The stick moves the view over the land, the way it points.
        panBy(view, -dx * PAD_PAN_PIXELS * seconds, -dy * PAD_PAN_PIXELS * seconds);
        clampViewCenter(view, MAP_BOUNDS);
        dirty.current = true;
      }
      if (Math.abs(zoom) > 0.05) {
        zoomAbout(
          view,
          Math.exp(zoom * 1.6 * seconds),
          view.width / 2,
          view.height / 2,
          fitScale(view),
          MAX_SCALE,
          point,
        );
        dirty.current = true;
      }
      if (stick && !pad.rightStick) pinAtRef.current(view.width / 2, view.height / 2);
      pad.rightStick = stick;
    };

    const draw = (time: number): void => {
      animation = requestAnimationFrame(draw);
      const seconds = lastTime === 0 ? 0 : Math.min(0.1, (time - lastTime) / 1_000);
      lastTime = time;
      readPad(seconds);
      if (!dirty.current && time - lastDraw < REFRESH_MS) return;
      dirty.current = false;
      lastDraw = time;

      view.rotation = 0;
      viewMatrix(view, matrix);
      context.save();
      drawLand(context, view, matrix, pixelRatio, world, LAND_STYLE);
      const { route, waypoint: pin } = useNavigationStore.getState();
      // Only the way ahead of the player, as on the minimap.
      readFix(fix);
      const tracker = guideFeed.tracker;
      if (route !== undefined) {
        trackFix(route, fix);
        if (needsConnector(tracker)) {
          const { playerX, playerZ } = tracker;
          drawRouteConnector(context, playerX, playerZ, tracker.x, tracker.z, view, 3);
        }
        drawRoute(context, trimmedLine(tracker, routeLine), view, 4.5);
      }

      applyScreenTransform(context, pixelRatio);
      if (namesReady) {
        context.font = PLACE_FONT;
        context.textAlign = 'center';
        context.textBaseline = 'top';
        context.lineJoin = 'round';
        for (const place of PLACE_NAMES) {
          worldToScreen(view, place.x, place.z, point);
          const top = point.y + BADGE_PIXELS / 2 + 3;
          context.lineWidth = 4;
          context.strokeStyle = MAP_COLORS.routeCasing;
          context.strokeText(place.name, point.x, top);
          context.fillStyle = MAP_COLORS.icon;
          context.fillText(place.name, point.x, top);
        }
      }
      for (const poi of pois) {
        if (!markShows(poi.kind, view.scale)) continue;
        worldToScreen(view, poi.x, poi.z, point);
        if (point.x < -BADGE_PIXELS || point.y < -BADGE_PIXELS) continue;
        if (point.x > view.width + BADGE_PIXELS || point.y > view.height + BADGE_PIXELS) continue;
        drawPoi(context, poi.kind, point.x, point.y, BADGE_PIXELS, pixelRatio);
      }
      const parked = parkedVehicle();
      if (parked !== undefined) {
        worldToScreen(view, parked.x, parked.z, point);
        drawParkedVehicle(context, point.x, point.y, BADGE_PIXELS, pixelRatio);
      }
      if (pin !== undefined) {
        worldToScreen(view, pin.x, pin.z, point);
        drawWaypoint(context, point.x, point.y, 26, pixelRatio);
      }
      worldToScreen(view, fix.x, fix.z, point);
      drawPlayer(
        context,
        point.x,
        point.y,
        screenAngleOf(fix.heading, 0),
        ARROW_PIXELS,
        fix.driving,
        pixelRatio,
      );
      if (steeringRef.current) {
        const cx = view.width / 2;
        const cy = view.height / 2;
        context.beginPath();
        context.moveTo(cx - 10, cy);
        context.lineTo(cx - 4, cy);
        context.moveTo(cx + 4, cy);
        context.lineTo(cx + 10, cy);
        context.moveTo(cx, cy - 10);
        context.lineTo(cx, cy - 4);
        context.moveTo(cx, cy + 4);
        context.lineTo(cx, cy + 10);
        context.lineWidth = 2;
        context.strokeStyle = MAP_COLORS.player;
        context.stroke();
      }
      context.restore();

      // The plate of the pin mounts with the pin: its text is checked, not remembered.
      const toGo = route === undefined ? Number.NaN : tracker.toGo;
      const meters = Number.isNaN(toGo) ? 0 : shownRemaining(toGo);
      const text = meters === 0 ? '' : formatDistance(meters);
      if (distanceRef.current !== null && distanceRef.current.textContent !== text) {
        distanceRef.current.textContent = text;
      }
    };
    animation = requestAnimationFrame(draw);
    // The land image arrives a moment after the first map opens.
    landImage(() => {
      dirty.current = true;
    });

    // Pointer: drag to pan, pinch to zoom, click to set the pin.
    const pointers = new Map<number, { x: number; y: number }>();
    let travel = 0;
    let pinch = 0;
    const local = (event: PointerEvent): { x: number; y: number } => {
      const rect = canvas.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };
    const down = (event: PointerEvent): void => {
      // Only the left button pans and pins; the right button does nothing over the map.
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      canvas.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, local(event));
      if (pointers.size === 1) travel = 0;
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        if (a !== undefined && b !== undefined) pinch = Math.hypot(a.x - b.x, a.y - b.y);
      }
      if (steeringRef.current) setSteering(false);
    };
    const move = (event: PointerEvent): void => {
      const previous = pointers.get(event.pointerId);
      if (previous === undefined) return;
      // The button went up where the map could not see it: the pan ends, no pin.
      if (event.pointerType === 'mouse' && (event.buttons & 1) === 0) {
        cancel(event);
        return;
      }
      const next = local(event);
      if (pointers.size === 1) {
        travel += Math.hypot(next.x - previous.x, next.y - previous.y);
        if (travel > CLICK_PIXELS) {
          panBy(view, next.x - previous.x, next.y - previous.y);
          clampViewCenter(view, MAP_BOUNDS);
          dirty.current = true;
        }
      }
      pointers.set(event.pointerId, next);
      if (pointers.size === 2) {
        travel = Infinity;
        const [a, b] = [...pointers.values()];
        if (a === undefined || b === undefined) return;
        const spread = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch > 0 && spread > 0) {
          zoomAbout(
            view,
            spread / pinch,
            (a.x + b.x) / 2,
            (a.y + b.y) / 2,
            fitScale(view),
            MAX_SCALE,
            point,
          );
          clampViewCenter(view, MAP_BOUNDS);
          dirty.current = true;
        }
        pinch = spread;
      }
    };
    const up = (event: PointerEvent): void => {
      const at = pointers.get(event.pointerId);
      pointers.delete(event.pointerId);
      if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
      if (pointers.size === 0 && at !== undefined && travel <= CLICK_PIXELS) {
        pinAtRef.current(at.x, at.y);
      }
      if (pointers.size < 2) pinch = 0;
    };
    const cancel = (event: PointerEvent): void => {
      if (!pointers.delete(event.pointerId)) return;
      travel = Infinity;
      if (pointers.size < 2) pinch = 0;
      if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    };
    // The game released all input (focus lost, tab hidden, a menu opened): every pan ends.
    const stopReset = onInputReset(() => {
      pointers.clear();
      travel = Infinity;
      pinch = 0;
    });
    const wheel = (event: WheelEvent): void => {
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      zoomAbout(
        view,
        Math.exp(-event.deltaY * 0.0015),
        event.clientX - rect.left,
        event.clientY - rect.top,
        fitScale(view),
        MAX_SCALE,
        point,
      );
      clampViewCenter(view, MAP_BOUNDS);
      dirty.current = true;
    };
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', cancel);
    canvas.addEventListener('lostpointercapture', cancel);
    canvas.addEventListener('wheel', wheel, { passive: false });

    return () => {
      disposed = true;
      cancelAnimationFrame(animation);
      observer.disconnect();
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', cancel);
      canvas.removeEventListener('lostpointercapture', cancel);
      canvas.removeEventListener('wheel', wheel);
      stopReset();
    };
  }, [view, pois, locations.outlines]);

  // A new or removed pin shows at once.
  useEffect(() => {
    dirty.current = true;
  }, [waypoint]);

  /** The map's keys while it has focus: they steer the map, not the angler. */
  const onKeyDown = (event: KeyboardEvent<HTMLCanvasElement>): void => {
    const pan: Readonly<Record<string, readonly [number, number]>> = {
      ArrowUp: [0, KEY_PAN_PIXELS],
      ArrowDown: [0, -KEY_PAN_PIXELS],
      ArrowLeft: [KEY_PAN_PIXELS, 0],
      ArrowRight: [-KEY_PAN_PIXELS, 0],
    };
    const step = pan[event.key];
    let handled = true;
    if (step !== undefined) {
      panBy(view, step[0], step[1]);
      clampViewCenter(view, MAP_BOUNDS);
      dirty.current = true;
    } else if (event.key === '+' || event.key === '=') {
      zoomBy(ZOOM_STEP);
    } else if (event.key === '-' || event.key === '_') {
      zoomBy(1 / ZOOM_STEP);
    } else if (event.key === 'Enter' || event.key === ' ') {
      pinAt(view.width / 2, view.height / 2);
    } else {
      handled = false;
    }
    if (!handled) return;
    event.preventDefault();
    // The game listens on the window: a key the map used never moves the angler.
    event.stopPropagation();
    if (!steering) setSteering(true);
  };

  return (
    <div className="dp-worldmap">
      <div ref={frameRef} className="dp-worldmap__frame">
        <canvas
          ref={canvasRef}
          className="dp-worldmap__canvas"
          tabIndex={0}
          role="application"
          aria-label="Map of the region. Click or press Enter to set a waypoint; arrow keys move the map; plus and minus zoom."
          onKeyDown={onKeyDown}
          onBlur={() => {
            setSteering(false);
          }}
        />
        <div className="dp-worldmap__tools">
          <IconButton
            label="Zoom in"
            icon={<PlusIcon />}
            keyHint="+"
            tooltipSide="left"
            onClick={() => {
              zoomBy(ZOOM_STEP);
            }}
          />
          <IconButton
            label="Zoom out"
            icon={<MinusIcon />}
            keyHint="-"
            tooltipSide="left"
            onClick={() => {
              zoomBy(1 / ZOOM_STEP);
            }}
          />
          <IconButton
            label="Show me"
            icon={<LocateIcon />}
            tooltipSide="left"
            onClick={centerOnPlayer}
          />
        </div>
        {waypoint === undefined ? null : (
          <div className="dp-worldmap__pin dp-slab dp-slab--sm dp-slab--plain dp-stone--stone dp-on-stone">
            <PinIcon />
            <span className="dp-worldmap__pin-name">{waypoint.label ?? 'Waypoint'}</span>
            <span ref={distanceRef} className="dp-worldmap__pin-distance" />
            {pinnedPostId !== undefined && isTravelPostId(pinnedPostId) ? (
              <TravelHereButton post={travelPostById(pinnedPostId)} />
            ) : null}
            <Button
              tone="quiet"
              onClick={() => {
                clearWaypoint();
              }}
            >
              Clear
            </Button>
          </div>
        )}
      </div>
      <ul className="dp-worldmap__legend" aria-label="Legend">
        {LEGEND.map((kind) => {
          const Icon = LEGEND_ICONS[kind];
          return (
            <li key={kind} data-lake={kind === 'landing' || kind === 'fishing'}>
              <Icon />
              {POI_KIND_LABELS[kind]}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
