import { vehicleByClass } from '@deeppull/game-data';
import {
  FILTER_LINEAR,
  FILTER_LINEAR_MIPMAP_LINEAR,
  PIXELFORMAT_SRGBA8,
  Texture,
  type GraphicsDevice,
} from 'playcanvas';
import { isAddressEqual } from 'viem';

import type { CuratorRow, Plaque, ProgressRow } from '../../knowledge/museum.ts';
import { shortAddress } from '../../lib/format.ts';
import { formatCount } from '../../screens/museum/exhibit-text.ts';
import { BOARD_ROWS } from '../../systems/museum/hall-displays.ts';

/**
 * The words on the boards and the plaques of the museum hall, and the textures they are painted
 * on. Everything shown is public: museum points, progress, and who found a code first.
 */

/** One gold row of a board: the name on the left, the value on the right. */
export interface BoardLine {
  readonly left: string;
  readonly right: string;
  /** The player's own row, painted bolder. */
  readonly own: boolean;
}

/** A board has ten rows: its title, then the first nine places. */
const BOARD_PLACES = BOARD_ROWS.length - 1;

function angler(player: `0x${string}`, wallet: `0x${string}`): string {
  return isAddressEqual(player, wallet) ? 'You' : shortAddress(player);
}

/** The Curator board on the wall: museum points of the first nine. */
export function curatorLines(
  rows: readonly CuratorRow<`0x${string}`>[],
  wallet: `0x${string}`,
): BoardLine[] {
  return [
    { left: 'Curator board', right: 'Points', own: false },
    ...rows.slice(0, BOARD_PLACES).map((row) => ({
      left: `${row.rank}. ${angler(row.player, wallet)}`,
      right: formatCount(row.points),
      own: isAddressEqual(row.player, wallet),
    })),
  ];
}

/** The Progress board on the wall: the best vehicle of the first nine. */
export function progressLines(
  rows: readonly ProgressRow<`0x${string}`>[],
  wallet: `0x${string}`,
): BoardLine[] {
  return [
    { left: 'Progress board', right: 'Vehicle', own: false },
    ...rows.slice(0, BOARD_PLACES).map((row) => ({
      left: `${row.rank}. ${angler(row.player, wallet)}`,
      right: row.vehicleClass === undefined ? '' : vehicleByClass(row.vehicleClass).name,
      own: isAddressEqual(row.player, wallet),
    })),
  ];
}

/** The two lines engraved on a plaque: the entry and who found it first. */
export function plaqueLines(
  plaque: Pick<Plaque<`0x${string}`>, 'name' | 'finder'>,
  wallet: `0x${string}`,
): readonly [string, string] {
  return [plaque.name, `First found by ${angler(plaque.finder, wallet)}`];
}

/** Engraved text: dark on the gold and the brass. */
const INK = '#2a1a0c';
/** Titles and names: the display face of the interface (Lilita One has one weight, 400). */
const DISPLAY_FONT = '"Lilita One", "Arial Black", system-ui, sans-serif';
/** Rows and lines: the text face of the interface (Fredoka 500, and 600 for the player's own). */
const TEXT_FONT = '"Fredoka", "Arial Rounded MT Bold", system-ui, sans-serif';

/**
 * The faces the displays paint with, as `document.fonts` names them. The interface declares them
 * (`@deeppull/ui` styles); the browser downloads a face only when something asks for it.
 */
const DISPLAY_FACES = [
  `400 32px ${DISPLAY_FONT}`,
  `500 32px ${TEXT_FONT}`,
  `600 32px ${TEXT_FONT}`,
] as const;

/** Sent by a painted canvas when it was painted again with the faces loaded. */
const REPAINTED = 'deeppull:repainted';

let facesLoading: Promise<void> | undefined;

/** The font set of the page, or undefined where there is none (tests, workers). */
function fontSet(): FontFaceSet | undefined {
  return typeof document === 'undefined' ? undefined : document.fonts;
}

/** True when every display face is ready, or when the page cannot load fonts at all. */
function facesReady(fonts: FontFaceSet): boolean {
  return DISPLAY_FACES.every((face) => fonts.check(face));
}

/**
 * Paints `canvas` with `paint` at once. When a display face is still downloading, the canvas is
 * painted with the fallback face first, then painted again once the faces have loaded, and the
 * texture made from it (`canvasTexture`) uploads it again. A face that fails to load keeps the
 * fallback.
 */
function paintWithFaces(
  canvas: HTMLCanvasElement,
  paint: (context: CanvasRenderingContext2D) => void,
): HTMLCanvasElement {
  const context = canvas.getContext('2d');
  if (context === null) return canvas;
  paint(context);
  const fonts = fontSet();
  if (fonts === undefined || facesReady(fonts)) return canvas;
  facesLoading ??= Promise.all(DISPLAY_FACES.map((face) => fonts.load(face))).then(
    () => undefined,
    () => undefined,
  );
  void facesLoading.then(() => {
    if (!facesReady(fonts)) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
    paint(context);
    canvas.dispatchEvent(new Event(REPAINTED));
  });
  return canvas;
}

/**
 * A canvas texture: sRGB, smooth when seen at an angle. When the canvas is painted again (its
 * faces finished loading), the texture uploads it again, unless it was destroyed meanwhile.
 */
export function canvasTexture(device: GraphicsDevice, canvas: HTMLCanvasElement): Texture {
  const texture = new Texture(device, {
    name: 'museum-text',
    width: canvas.width,
    height: canvas.height,
    format: PIXELFORMAT_SRGBA8,
    mipmaps: true,
    minFilter: FILTER_LINEAR_MIPMAP_LINEAR,
    magFilter: FILTER_LINEAR,
    anisotropy: 4,
  });
  texture.setSource(canvas);
  canvas.addEventListener(REPAINTED, () => {
    // `destroy` clears the device: a texture of a hall that was left is not uploaded again.
    if ((texture.device as GraphicsDevice | null) !== null) texture.upload();
  });
  return texture;
}

/** Shortens `text` with an ellipsis until it fits `width` pixels. */
function fitted(context: CanvasRenderingContext2D, text: string, width: number): string {
  if (context.measureText(text).width <= width) return text;
  let cut = text;
  while (cut.length > 1 && context.measureText(`${cut}…`).width > width) cut = cut.slice(0, -1);
  return `${cut}…`;
}

/** Pixels per meter of the board texture. */
const BOARD_PIXELS_PER_METER = 330;

/**
 * Paints the lines of a board on a transparent canvas that covers its ten rows: the canvas spans
 * the row width and the height from the bottom of the lowest row to the top of the highest.
 */
export function paintBoard(lines: readonly BoardLine[], rowHeight: number): HTMLCanvasElement {
  const top = (BOARD_ROWS[0] ?? 0) + rowHeight / 2;
  const bottom = (BOARD_ROWS.at(-1) ?? 0) - rowHeight / 2;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = Math.round((top - bottom) * BOARD_PIXELS_PER_METER);
  const scale = canvas.width / 1.54;
  const rowPixels = rowHeight * scale;
  const margin = 18;
  return paintWithFaces(canvas, (context) => {
    context.fillStyle = INK;
    context.textBaseline = 'middle';
    for (const [index, line] of lines.entries()) {
      const height = BOARD_ROWS[index];
      if (height === undefined) break;
      const y = (top - height) * (canvas.height / (top - bottom));
      // The title row in the display face; the places in the text face, the player's bolder.
      // Fredoka runs wider than a condensed face: a little smaller, the same weight of line.
      context.font =
        index === 0
          ? `400 ${Math.round(rowPixels * 0.6)}px ${DISPLAY_FONT}`
          : `${line.own ? 600 : 500} ${Math.round(rowPixels * 0.54)}px ${TEXT_FONT}`;
      context.textAlign = 'right';
      context.fillText(line.right, canvas.width - margin, y);
      const valueWidth = context.measureText(line.right).width;
      context.textAlign = 'left';
      context.fillText(
        fitted(context, line.left, canvas.width - 2 * margin - valueWidth - 12),
        margin,
        y,
      );
    }
  });
}

/** One plaque's field in the plaque atlas, in pixels. */
export const PLAQUE_CELL = { width: 256, height: 140 } as const;
/** The plaque atlas holds this many fields a row. */
export const PLAQUE_ATLAS_COLUMNS = 8;

/** Where field `index` sits in the atlas, as texture coordinates (V up). */
export function plaqueCell(
  index: number,
  rows: number,
): { readonly u0: number; readonly v0: number; readonly u1: number; readonly v1: number } {
  const column = index % PLAQUE_ATLAS_COLUMNS;
  const row = Math.floor(index / PLAQUE_ATLAS_COLUMNS);
  return {
    u0: column / PLAQUE_ATLAS_COLUMNS,
    u1: (column + 1) / PLAQUE_ATLAS_COLUMNS,
    v0: 1 - (row + 1) / rows,
    v1: 1 - row / rows,
  };
}

/** Paints the two lines of every plaque into one atlas, field `index` for `lines[index]`. */
export function paintPlaques(lines: readonly (readonly [string, string])[]): HTMLCanvasElement {
  const rows = Math.max(1, Math.ceil(lines.length / PLAQUE_ATLAS_COLUMNS));
  const canvas = document.createElement('canvas');
  canvas.width = PLAQUE_CELL.width * PLAQUE_ATLAS_COLUMNS;
  canvas.height = PLAQUE_CELL.height * rows;
  const width = PLAQUE_CELL.width - 28;
  return paintWithFaces(canvas, (context) => {
    context.fillStyle = INK;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    for (const [index, [name, finder]] of lines.entries()) {
      const x = (index % PLAQUE_ATLAS_COLUMNS) * PLAQUE_CELL.width + PLAQUE_CELL.width / 2;
      const y = Math.floor(index / PLAQUE_ATLAS_COLUMNS) * PLAQUE_CELL.height;
      context.font = `400 29px ${DISPLAY_FONT}`;
      context.fillText(fitted(context, name, width), x, y + PLAQUE_CELL.height * 0.38);
      context.font = `500 21px ${TEXT_FONT}`;
      context.fillText(fitted(context, finder, width), x, y + PLAQUE_CELL.height * 0.7);
    }
  });
}
