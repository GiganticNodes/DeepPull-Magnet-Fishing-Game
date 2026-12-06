import type { PoiKind } from './points-of-interest.ts';

/**
 * The strokes of the map's icons on the 24 unit grid of the icon set (`@deeppull/ui`), as SVG
 * path data: the canvas draws them with `Path2D`, and the legend of the full map with SVG, so
 * both show the same marks.
 */
export const POI_ICON_PATHS: Readonly<Record<PoiKind, string>> = {
  // A shopping bag: the merchant buys the catch.
  merchant: 'M5.5 9h13l-1 10.5h-11zM9 9V7.5a3 3 0 0 1 6 0V9',
  // A wrench.
  workshop:
    'M14.7 5.3a4 4 0 0 0-5 5.1L4.5 15.6a1.8 1.8 0 0 0 2.5 2.5l5.2-5.2a4 4 0 0 0 5.1-5l-2.4 2.4-2.3-.4-.4-2.3z',
  // An awning over a counter.
  stall:
    'M4 9.5 6 5h12l2 4.5M4 9.5a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0 2.7 2.7 0 0 0 5.3 0M6 12v7.5h12V12',
  // A board on two legs with lines of notes.
  board: 'M4 5h16v10.5H4zM8 15.5 6.5 20M16 15.5l1.5 4.5M7.5 8.5h9M7.5 12h6',
  // A pediment on columns.
  museum: 'M3.5 9.5 12 4.5l8.5 5zM5 20h14M6.5 11.5v6M10 11.5v6M14 11.5v6M17.5 11.5v6',
  // A fuel pump with its hose.
  fuel: 'M5 20V5.5A1.5 1.5 0 0 1 6.5 4h6A1.5 1.5 0 0 1 14 5.5V20M4 20h11M7.5 8h4M14 10.5h2a1.5 1.5 0 0 1 1.5 1.5v3.5a1.5 1.5 0 0 0 3 0V8.5L18 6',
  // A flag where the road ends at the water.
  landing: 'M6.5 21V4M6.5 4.5h11l-2.5 4 2.5 4h-11',
  // A fish hook.
  fishing: 'M14.5 3.5v10a4.5 4.5 0 0 1-9 0V11l3 2.5M14.5 3.5 12 6',
  // A roofed board on a post: a travel post.
  post: 'M4 9 12 4l8 5M6.5 9.5h11v6h-11zM12 15.5V21M9 21h6',
};

/** The parked vehicle. */
export const VEHICLE_ICON_PATH =
  'M4 15.5V12l2-4.5h12l2 4.5v3.5zM4.5 15.5V18h2.5v-2.5M17 15.5V18h2.5v-2.5M7.5 12.5h1M15.5 12.5h1';

/** The waypoint: a pin. */
export const WAYPOINT_ICON_PATH =
  'M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z';

/** Zoom in, zoom out, and back to the player. */
export const PLUS_ICON_PATH = 'M12 5v14M5 12h14';
export const MINUS_ICON_PATH = 'M5 12h14';
export const LOCATE_ICON_PATH =
  'M12 3v3M12 18v3M3 12h3M18 12h3M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10z';
