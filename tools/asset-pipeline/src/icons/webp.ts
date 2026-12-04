/**
 * The pixel size of a WebP file from its header (RIFF container, then a `VP8 `, `VP8L`, or
 * `VP8X` chunk), so the pipeline checks every thumbnail Blender wrote without decoding it.
 * Returns undefined for bytes that are not a WebP image.
 */
export function webpSize(
  bytes: Uint8Array,
): { readonly width: number; readonly height: number } | undefined {
  if (bytes.byteLength < 30) return undefined;
  const text = (start: number, length: number) =>
    String.fromCharCode(...bytes.subarray(start, start + length));
  if (text(0, 4) !== 'RIFF' || text(8, 4) !== 'WEBP') return undefined;
  const at = (index: number) => bytes[index] ?? 0;
  const chunk = text(12, 4);
  if (chunk === 'VP8X') {
    // Canvas size minus one, 24 bits each, little endian.
    const width = 1 + (at(24) | (at(25) << 8) | (at(26) << 16));
    const height = 1 + (at(27) | (at(28) << 8) | (at(29) << 16));
    return { width, height };
  }
  if (chunk === 'VP8L') {
    if (at(20) !== 0x2f) return undefined;
    const bits = at(21) | (at(22) << 8) | (at(23) << 16) | (at(24) << 24);
    return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) };
  }
  if (chunk === 'VP8 ') {
    if (at(23) !== 0x9d || at(24) !== 0x01 || at(25) !== 0x2a) return undefined;
    return {
      width: (at(26) | (at(27) << 8)) & 0x3fff,
      height: (at(28) | (at(29) << 8)) & 0x3fff,
    };
  }
  return undefined;
}
