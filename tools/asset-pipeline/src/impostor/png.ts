import zlib from 'node:zlib';

/**
 * The PNG reader and writer of the impostor bake: the Blender exports embed their textures as
 * PNG, and toktx reads the baked atlas levels as PNG. Node's zlib does the compression; the rest
 * is the PNG format itself (filters, palette, bit depths), so the pipeline needs no image
 * library. Interlaced files are refused: Blender never writes them.
 */

/** An image as 8-bit RGBA, rows from the top. */
export interface RgbaImage {
  readonly width: number;
  readonly height: number;
  /** `width * height * 4` bytes. */
  readonly data: Uint8Array;
}

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Channels per pixel of each PNG color type. */
const CHANNELS: Readonly<Record<number, number>> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

/** Undoes the per-row filters in place; returns the raw rows without their filter bytes. */
function unfilter(data: Uint8Array, height: number, stride: number, bpp: number): Uint8Array {
  const out = new Uint8Array(height * stride);
  for (let y = 0; y < height; y += 1) {
    const filter = data[y * (stride + 1)];
    const row = y * (stride + 1) + 1;
    const at = y * stride;
    const up = at - stride;
    for (let x = 0; x < stride; x += 1) {
      const raw = data[row + x] ?? 0;
      const left = x >= bpp ? (out[at + x - bpp] ?? 0) : 0;
      const above = y > 0 ? (out[up + x] ?? 0) : 0;
      const corner = y > 0 && x >= bpp ? (out[up + x - bpp] ?? 0) : 0;
      let value: number;
      switch (filter) {
        case 0:
          value = raw;
          break;
        case 1:
          value = raw + left;
          break;
        case 2:
          value = raw + above;
          break;
        case 3:
          value = raw + ((left + above) >> 1);
          break;
        case 4:
          value = raw + paeth(left, above, corner);
          break;
        default:
          throw new RangeError(`PNG row ${y} has the unknown filter ${String(filter)}.`);
      }
      out[at + x] = value & 0xff;
    }
  }
  return out;
}

/** Reads a non-interlaced PNG of any color type and bit depth into 8-bit RGBA. */
export function decodePng(bytes: Uint8Array): RgbaImage {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (!SIGNATURE.every((value, index) => buffer[index] === value)) {
    throw new TypeError('The image is not a PNG.');
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let depth = 0;
  let colorType = 0;
  let palette: Uint8Array | undefined;
  let transparency: Uint8Array | undefined;
  const idat: Buffer[] = [];
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('latin1', offset + 4, offset + 8);
    const body = buffer.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      depth = body[8] ?? 0;
      colorType = body[9] ?? 0;
      if ((body[12] ?? 0) !== 0) throw new RangeError('Interlaced PNG files are not supported.');
    } else if (type === 'PLTE') {
      palette = new Uint8Array(body);
    } else if (type === 'tRNS') {
      transparency = new Uint8Array(body);
    } else if (type === 'IDAT') {
      idat.push(body);
    } else if (type === 'IEND') {
      break;
    }
  }
  const channels = CHANNELS[colorType];
  if (channels === undefined || width === 0 || height === 0) {
    throw new RangeError(`PNG color type ${colorType} or its size is not supported.`);
  }
  if (![1, 2, 4, 8, 16].includes(depth)) throw new RangeError(`PNG bit depth ${depth}.`);
  const bitsPerPixel = channels * depth;
  const stride = Math.ceil((width * bitsPerPixel) / 8);
  const rows = unfilter(
    new Uint8Array(zlib.inflateSync(Buffer.concat(idat))),
    height,
    stride,
    Math.max(1, bitsPerPixel >> 3),
  );
  const data = new Uint8Array(width * height * 4);
  const sample = (row: number, index: number): number => {
    const at = row * stride;
    if (depth === 8) return rows[at + index] ?? 0;
    if (depth === 16) return rows[at + index * 2] ?? 0;
    const bit = index * depth;
    const byte = rows[at + (bit >> 3)] ?? 0;
    const value = (byte >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
    // Palette indices stay indices; gray levels scale to 0..255.
    return colorType === 3 ? value : Math.round((value * 255) / ((1 << depth) - 1));
  };
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const out = (y * width + x) * 4;
      const first = x * channels;
      if (colorType === 3) {
        const index = sample(y, first);
        data[out] = palette?.[index * 3] ?? 0;
        data[out + 1] = palette?.[index * 3 + 1] ?? 0;
        data[out + 2] = palette?.[index * 3 + 2] ?? 0;
        data[out + 3] = transparency?.[index] ?? 255;
      } else if (colorType === 0 || colorType === 4) {
        const gray = sample(y, first);
        data[out] = gray;
        data[out + 1] = gray;
        data[out + 2] = gray;
        data[out + 3] = colorType === 4 ? sample(y, first + 1) : 255;
      } else {
        data[out] = sample(y, first);
        data[out + 1] = sample(y, first + 1);
        data[out + 2] = sample(y, first + 2);
        data[out + 3] = colorType === 6 ? sample(y, first + 3) : 255;
      }
    }
  }
  return { width, height, data };
}

function chunk(type: string, body: Uint8Array): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(body.length);
  const typed = Buffer.concat([Buffer.from(type, 'latin1'), body]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(typed));
  return Buffer.concat([length, typed, crc]);
}

/** Writes 8-bit RGBA as a PNG (filter 0 on every row, deflate level 6). */
export function encodePng(image: RgbaImage): Uint8Array {
  const { width, height, data } = image;
  if (data.length !== width * height * 4) throw new RangeError('The image data has a wrong size.');
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    rows.set(data.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  }
  return new Uint8Array(
    Buffer.concat([
      Buffer.from(SIGNATURE),
      chunk('IHDR', header),
      chunk('IDAT', zlib.deflateSync(rows, { level: 6 })),
      chunk('IEND', new Uint8Array(0)),
    ]),
  );
}
