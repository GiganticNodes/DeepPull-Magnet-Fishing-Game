import type { ModelSlotId } from '../../assets/manifest.ts';

/**
 * The museum hall (PRD 13.2 interiors, 15.3 group 4) assembled from its three modules: the
 * wall module (C-171), the doorway arch module (C-172), and the column (C-173). The modules
 * snap on a 4 m grid, so the hall is a rectangle of whole bays: walls along its four sides
 * facing in, one doorway on the entrance side, and columns that cover the corners and stand in
 * front of the seams of the long walls. Each module type is drawn as instances of one model.
 * Pure data; the scene that draws the hall reads it.
 *
 * Frame of the hall: origin at the middle of the floor, +Y up, the entrance side at -Z, so a
 * visitor who comes in through the doorway looks along +Z. Headings follow the game:
 * `forwardOf(heading)` is where a module's front faces.
 */

/** Width of one wall or doorway module, in meters (the modules span X -2..2). */
export const BAY_METERS = 4;
/** Depth of the wall slab: its front face is half of it in front of the module origin. */
export const WALL_DEPTH_METERS = 0.5;
/** Height of the walls and the columns. */
export const HALL_HEIGHT_METERS = 6;

export type HallModule = 'wall' | 'doorway' | 'column';

/** The model slot of each module. */
export const HALL_MODULE_SLOTS: Readonly<Record<HallModule, ModelSlotId>> = {
  wall: 'museum-hall-wall',
  doorway: 'museum-doorway-arch',
  column: 'museum-column',
};

/** One module in the hall frame: the origin of its model (its foot) and its heading. */
export interface HallPiece {
  readonly module: HallModule;
  readonly x: number;
  readonly z: number;
  readonly heading: number;
}

export interface HallShape {
  /** Bays across the hall (along X), on the entrance and back walls. */
  readonly widthBays: number;
  /** Bays along the hall (along Z), on the two long walls. */
  readonly lengthBays: number;
  /** The bay of the entrance wall that holds the doorway, counted from -X. */
  readonly doorwayBay: number;
  /** A column stands in front of every this many-th seam of the long walls; 0 for none. */
  readonly seamColumnEvery: number;
}

/**
 * The default hall: 12 m across and 24 m long (three by six bays, long enough for the 16 wall
 * cases of the 124 entry collection, ADR 0022), entered through the middle of a short side, with
 * columns at the corners and at every second seam of the long walls.
 */
export const MUSEUM_HALL: HallShape = {
  widthBays: 3,
  lengthBays: 6,
  doorwayBay: 1,
  seamColumnEvery: 2,
};

/** The inner faces of the walls: half the width and half the length of the floor. */
export function hallFloor(shape: HallShape): {
  readonly halfWidth: number;
  readonly halfLength: number;
} {
  return {
    halfWidth: (shape.widthBays * BAY_METERS) / 2,
    halfLength: (shape.lengthBays * BAY_METERS) / 2,
  };
}

/** One side of the hall: where its wall line runs and which way its modules face. */
interface Side {
  /** The point of the wall line at bay index `i` (its middle), on the inner face. */
  readonly at: (offset: number) => { readonly x: number; readonly z: number };
  readonly bays: number;
  /** Facing into the hall. */
  readonly heading: number;
  /** The unit vector out of the hall, to push the module origin behind the inner face. */
  readonly out: { readonly x: number; readonly z: number };
}

/**
 * Every module of the hall. Walls stand with their front face on the inner face of their side;
 * the doorway replaces one wall of the entrance side; columns stand on the four inner corners
 * and on the chosen seams of the long walls. Throws for a shape that is not a whole hall.
 */
export function museumHallLayout(shape: HallShape = MUSEUM_HALL): readonly HallPiece[] {
  const { widthBays, lengthBays, doorwayBay, seamColumnEvery } = shape;
  if (!Number.isInteger(widthBays) || !Number.isInteger(lengthBays)) {
    throw new RangeError('A hall has a whole number of bays.');
  }
  if (widthBays < 1 || lengthBays < 1) throw new RangeError('A hall has at least one bay a side.');
  if (!Number.isInteger(doorwayBay) || doorwayBay < 0 || doorwayBay >= widthBays) {
    throw new RangeError('The doorway is one of the bays of the entrance side.');
  }
  if (!Number.isInteger(seamColumnEvery) || seamColumnEvery < 0) {
    throw new RangeError('Seam columns stand every whole number of seams.');
  }
  const { halfWidth, halfLength } = hallFloor(shape);
  const bayMiddle = (bays: number, index: number) =>
    (index + 0.5) * BAY_METERS - (bays * BAY_METERS) / 2;

  const sides: Readonly<Record<'entrance' | 'back' | 'left' | 'right', Side>> = {
    entrance: {
      at: (offset) => ({ x: offset, z: -halfLength }),
      bays: widthBays,
      heading: 0,
      out: { x: 0, z: -1 },
    },
    back: {
      at: (offset) => ({ x: offset, z: halfLength }),
      bays: widthBays,
      heading: Math.PI,
      out: { x: 0, z: 1 },
    },
    left: {
      at: (offset) => ({ x: -halfWidth, z: offset }),
      bays: lengthBays,
      heading: Math.PI / 2,
      out: { x: -1, z: 0 },
    },
    right: {
      at: (offset) => ({ x: halfWidth, z: offset }),
      bays: lengthBays,
      heading: -Math.PI / 2,
      out: { x: 1, z: 0 },
    },
  };

  const pieces: HallPiece[] = [];
  for (const [name, side] of Object.entries(sides)) {
    for (let index = 0; index < side.bays; index += 1) {
      const face = side.at(bayMiddle(side.bays, index));
      const doorway = name === 'entrance' && index === doorwayBay;
      pieces.push({
        module: doorway ? 'doorway' : 'wall',
        x: face.x + side.out.x * (WALL_DEPTH_METERS / 2),
        z: face.z + side.out.z * (WALL_DEPTH_METERS / 2),
        heading: side.heading,
      });
    }
  }
  // Corners, facing the middle of the hall.
  for (const x of [-halfWidth, halfWidth]) {
    for (const z of [-halfLength, halfLength]) {
      pieces.push({ module: 'column', x, z, heading: Math.atan2(-x, -z) });
    }
  }
  // Seams of the long walls: between bays, every `seamColumnEvery`-th one.
  if (seamColumnEvery > 0) {
    for (let seam = 1; seam < lengthBays; seam += 1) {
      if (seam % seamColumnEvery !== 0) continue;
      const z = seam * BAY_METERS - halfLength;
      pieces.push({ module: 'column', x: -halfWidth, z, heading: Math.PI / 2 });
      pieces.push({ module: 'column', x: halfWidth, z, heading: -Math.PI / 2 });
    }
  }
  return pieces;
}

/** The pieces of one module, for its instanced batch. */
export function piecesOf(pieces: readonly HallPiece[], module: HallModule): readonly HallPiece[] {
  return pieces.filter((piece) => piece.module === module);
}

/**
 * The pieces in the world for a hall whose frame stands at `origin`: its floor middle at
 * (x, z), its +Z along `forwardOf(origin.heading)`.
 */
export function placeHall(
  pieces: readonly HallPiece[],
  origin: { readonly x: number; readonly z: number; readonly heading: number },
): readonly HallPiece[] {
  const cos = Math.cos(origin.heading);
  const sin = Math.sin(origin.heading);
  return pieces.map((piece) => ({
    module: piece.module,
    x: origin.x + piece.x * cos + piece.z * sin,
    z: origin.z - piece.x * sin + piece.z * cos,
    heading: piece.heading + origin.heading,
  }));
}
