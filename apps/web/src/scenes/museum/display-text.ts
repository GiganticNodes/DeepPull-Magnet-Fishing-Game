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
const FONT = '"Barlow Semi Condensed", "Arial Narrow", system-ui, sans-serif';

/** A canvas texture: sRGB, smooth when seen at an angle. */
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
  const context = canvas.getContext('2d');
  if (context === null) return canvas;
  const scale = canvas.width / 1.54;
  const rowPixels = rowHeight * scale;
  const margin = 18;
  context.fillStyle = INK;
  context.textBaseline = 'middle';
  for (const [index, line] of lines.entries()) {
    const height = BOARD_ROWS[index];
    if (height === undefined) break;
    const y = (top - height) * (canvas.height / (top - bottom));
    const title = index === 0;
    const size = Math.round(rowPixels * (title ? 0.62 : 0.58));
    context.font = `${title || line.own ? 700 : 500} ${size}px ${FONT}`;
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
  return canvas;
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
  const context = canvas.getContext('2d');
  if (context === null) return canvas;
  context.fillStyle = INK;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  const width = PLAQUE_CELL.width - 28;
  for (const [index, [name, finder]] of lines.entries()) {
    const x = (index % PLAQUE_ATLAS_COLUMNS) * PLAQUE_CELL.width + PLAQUE_CELL.width / 2;
    const y = Math.floor(index / PLAQUE_ATLAS_COLUMNS) * PLAQUE_CELL.height;
    context.font = `700 30px ${FONT}`;
    context.fillText(fitted(context, name, width), x, y + PLAQUE_CELL.height * 0.38);
    context.font = `500 22px ${FONT}`;
    context.fillText(fitted(context, finder, width), x, y + PLAQUE_CELL.height * 0.7);
  }
  return canvas;
}
