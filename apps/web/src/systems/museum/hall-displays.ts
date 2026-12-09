import { CONTAINERS, CONTAINER_CONTENTS, DIRECT_ITEMS, HAZARDS } from '@deeppull/game-data';

import type { ModelSlotId } from '../../assets/manifest.ts';
import { catalogEntry, isRegistered, type MuseumMasks } from '../../knowledge/museum.ts';
import { MUSEUM_HALL, hallFloor, type HallShape } from './hall-layout.ts';

/**
 * What stands in the museum hall (PRD 13.2 interiors, 15.3 group 4): the wall cases that hold the
 * 124 entries of the collection, the pedestals that show the player's best finds, the plaque
 * frames of first discoveries above the cases, and the two leaderboard boards at the back wall.
 * Pure data in the frame of the hall (`hall-layout.ts`: origin at the middle of the floor, the
 * entrance at -Z); the interior scene draws it.
 *
 * Model frames, from the asset reports: every display model faces +Z (`forwardOf(heading)` in the
 * hall), stands on Y = 0, and is centered on X. The wall case is 1.83 m wide with its back flat at
 * Z = -0.23 and four glass shelves, a stand on each half of a shelf (eight places); the plaque
 * frame hangs with its back at Z = 0; the pedestal's glass cube floor is at 0.79 m; the board
 * carries ten blank gold rows in two groups of five.
 */

/** A place in the hall frame: a point and the way its front faces. */
export interface HallPose {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly heading: number;
}

export const WALL_CASE_SLOT: ModelSlotId = 'wall-case';
export const PEDESTAL_SLOT: ModelSlotId = 'display-pedestal';
export const PLAQUE_SLOT: ModelSlotId = 'plaque-frame';
export const BOARD_SLOT: ModelSlotId = 'leaderboard-board';

/** Places in one wall case: two per shelf, four shelves. */
export const CASE_PLACES = 8;
/** From the case's back to its origin: the back is flat against the wall. */
const CASE_BACK = 0.23;
/** The tops of the four shelves, top shelf first, in meters above the floor. */
export const CASE_SHELVES: readonly number[] = [1.498, 1.122, 0.746, 0.376];
/** The two stands of a shelf: left and right as a visitor in front of the case sees them. */
const CASE_STANDS: readonly number[] = [-0.324, 0.383];
/** A shown piece stands a little in front of its stand, inside the glass doors. */
const CASE_PIECE_DEPTH = 0.06;
/** The largest size of a piece on a shelf: what fits between two shelves and the doors. */
export const CASE_PIECE_SIZE = 0.2;

/** The pedestal's glass cube: the cushion top and the room under the lid. */
const PEDESTAL_TOP = 0.84;
export const PEDESTAL_PIECE_SIZE = 0.36;

/** Plaques hang above their case, in two rows of four. */
const PLAQUE_COLUMNS = [-0.69, -0.23, 0.23, 0.69];
const PLAQUE_ROWS = [2.7, 2.28];

/**
 * Seats of the cases along the long walls, from the entrance toward the back (Z), clear of the
 * seam columns at Z = -4 and 4. Eight a side hold the 16 cases of the collection.
 */
const LEFT_CASE_SEATS: readonly number[] = [-10, -8, -6, -2, 0, 2, 6, 8];
const RIGHT_CASE_SEATS: readonly number[] = [-10, -8, -6, -2, 0, 2, 6, 8];

/** A wall case and the codes of its eight places (undefined: an empty place). */
export interface WallCase {
  readonly pose: HallPose;
  readonly codes: readonly (number | undefined)[];
}

/** `codes` in groups of eight, the last one filled up with empty places. */
function inCases(codes: readonly number[]): (number | undefined)[][] {
  const cases: (number | undefined)[][] = [];
  for (let start = 0; start < codes.length; start += CASE_PLACES) {
    const group: (number | undefined)[] = codes.slice(start, start + CASE_PLACES);
    while (group.length < CASE_PLACES) group.push(undefined);
    cases.push(group);
  }
  return cases;
}

/**
 * The wall cases of the hall and what each holds: the 87 direct items in catalog order (codes 1
 * to 48, then 62 to 100), the 24 container contents, then the 9 containers and the 4 hazards. The
 * cases fill the left wall from the entrance to the back, then the right wall the same way. Each
 * kind starts in a case of its own.
 */
export function wallCases(shape: HallShape = MUSEUM_HALL): readonly WallCase[] {
  const { halfWidth } = hallFloor(shape);
  const groups = [
    ...inCases(DIRECT_ITEMS.map((item) => item.code)),
    ...inCases(CONTAINER_CONTENTS.map((content) => content.code)),
    ...inCases([...CONTAINERS, ...HAZARDS].map((entry) => entry.code)),
  ];
  const seats = [
    ...LEFT_CASE_SEATS.map((z) => ({ z, side: -1 as const })),
    ...RIGHT_CASE_SEATS.map((z) => ({ z, side: 1 as const })),
  ];
  if (groups.length !== seats.length) {
    throw new RangeError('The wall cases of the hall do not match the museum collection.');
  }
  return seats.map(({ z, side }, index) => ({
    pose: { x: side * (halfWidth - CASE_BACK), y: 0, z, heading: (-side * Math.PI) / 2 },
    codes: groups[index] ?? [],
  }));
}

/** A point given in the frame of `pose` (+Z is where its front faces), in the hall frame. */
export function inFrame(
  pose: HallPose,
  local: { readonly x: number; readonly y: number; readonly z: number },
  heading = 0,
): HallPose {
  const cos = Math.cos(pose.heading);
  const sin = Math.sin(pose.heading);
  return {
    x: pose.x + local.x * cos + local.z * sin,
    y: pose.y + local.y,
    z: pose.z - local.x * sin + local.z * cos,
    heading: pose.heading + heading,
  };
}

/** Where the piece of place `place` of a case stands: the middle of its foot. */
export function casePiecePose(wallCase: WallCase, place: number): HallPose {
  const shelf = CASE_SHELVES[Math.floor(place / 2)] ?? 0;
  const stand = CASE_STANDS[place % 2] ?? 0;
  return inFrame(wallCase.pose, { x: stand, y: shelf, z: CASE_PIECE_DEPTH });
}

/**
 * Where the plaque of place `place` of a case hangs: above the case, the two upper shelves in the
 * upper row. A plaque's back is on the wall.
 */
export function plaquePose(wallCase: WallCase, place: number): HallPose {
  const row = Math.floor(place / 2);
  const column = (place % 2) * 2 + (row % 2);
  return inFrame(wallCase.pose, {
    x: PLAQUE_COLUMNS[column] ?? 0,
    y: PLAQUE_ROWS[Math.floor(row / 2)] ?? 0,
    z: -CASE_BACK,
  });
}

/** Where the case and the place of a code are. */
export function placeOf(
  cases: readonly WallCase[],
  code: number,
): { readonly wallCase: WallCase; readonly place: number } | undefined {
  for (const wallCase of cases) {
    const place = wallCase.codes.indexOf(code);
    if (place !== -1) return { wallCase, place };
  }
  return undefined;
}

/** The pedestals down the middle of the hall, facing the entrance. */
export const PEDESTALS: readonly HallPose[] = [-3, 1, 5].flatMap((z) =>
  [-1.4, 1.4].map((x) => ({ x, y: 0, z, heading: Math.PI })),
);

/** Where a piece on a pedestal stands: on the cushion under the glass. */
export function pedestalPiecePose(pedestal: HallPose): HallPose {
  return inFrame(pedestal, { x: 0, y: PEDESTAL_TOP, z: 0 });
}

/**
 * The finds a pedestal shows: the registered entries worth the most points, the highest code
 * first on a tie (later codes are the rarer finds of a tier), at most one per pedestal.
 */
export function showcaseCodes(museum: MuseumMasks, count = PEDESTALS.length): number[] {
  const registered = wallCases()
    .flatMap((wallCase) => wallCase.codes)
    .filter((code): code is number => code !== undefined && isRegistered(museum, code));
  return registered
    .sort((a, b) => catalogEntry(b).points - catalogEntry(a).points || b - a)
    .slice(0, count);
}

/** The two leaderboard boards against the back wall, facing the entrance. */
export function boardPoses(shape: HallShape = MUSEUM_HALL): readonly [HallPose, HallPose] {
  const { halfLength } = hallFloor(shape);
  const z = halfLength - 0.55;
  return [
    { x: -3.2, y: 0, z, heading: Math.PI },
    { x: 3.2, y: 0, z, heading: Math.PI },
  ];
}

/** The ten gold rows of a board, top first: their middle height, in its frame. */
export const BOARD_ROWS: readonly number[] = [
  2.331, 2.151, 1.971, 1.791, 1.611, 1.288, 1.108, 0.928, 0.748, 0.568,
];
/** The rows span this width, and their face is this far in front of the board's origin. */
export const BOARD_ROW_WIDTH = 1.54;
export const BOARD_ROW_HEIGHT = 0.129;
export const BOARD_ROW_FACE = 0.152;

/** The brass field of a plaque, in its frame: its middle, its size, and the face. */
export const PLAQUE_FIELD = { y: 0.165, width: 0.22, height: 0.12, face: 0.043 } as const;

/** Uniform scale and offset that set a model's box on a point, no larger than `size`. */
export interface Fit {
  readonly scale: number;
  /** Where the model's origin goes, relative to the point its foot stands on. */
  readonly offset: { readonly x: number; readonly y: number; readonly z: number };
}

/** Small finds are shown larger, up to this many times their real size. */
const MAX_ENLARGE = 6;

/**
 * Scales a model so that its largest side measures at most `size` (small pieces are enlarged up to
 * six times), and moves it so that the middle of its box bottom sits on the point.
 *
 * @param center The middle of the model's box, in its own frame.
 * @param halfExtents Half the sides of the box.
 */
export function fitOnPoint(
  center: { readonly x: number; readonly y: number; readonly z: number },
  halfExtents: { readonly x: number; readonly y: number; readonly z: number },
  size: number,
): Fit {
  const largest = 2 * Math.max(halfExtents.x, halfExtents.y, halfExtents.z);
  const scale = largest > 0 ? Math.min(size / largest, MAX_ENLARGE) : 1;
  return {
    scale,
    offset: {
      x: -center.x * scale,
      y: -(center.y - halfExtents.y) * scale,
      z: -center.z * scale,
    },
  };
}

/** The model slot that shows a code of the collection. */
export function pieceSlot(code: number): ModelSlotId {
  const entry = catalogEntry(code);
  const number = String(code).padStart(3, '0');
  switch (entry.kind) {
    case 'item':
      return `item-${number}`;
    case 'container':
      return `container-${number}`;
    case 'hazard':
      return `hazard-${number}`;
    case 'content':
      return `content-${number}`;
  }
}
