/**
 * The ground footprint of a car as an oriented box, and how far apart two of them are
 * (presentation only, off chain). The junction's conflicts (`traffic-network.ts`) and the swept
 * path checks of its turns (`junction-sweep.test.ts`) use it. Pure.
 */

/** A box on the ground: its middle, its yaw (0 faces +Z), and its half length and width. */
export interface Footprint {
  x: number;
  z: number;
  heading: number;
  halfLength: number;
  halfWidth: number;
}

/** Half the extent of `box` along the unit axis (`ux`, `uz`). */
function extent(box: Footprint, ux: number, uz: number): number {
  const fx = Math.sin(box.heading);
  const fz = Math.cos(box.heading);
  return Math.abs(fx * ux + fz * uz) * box.halfLength + Math.abs(fz * ux - fx * uz) * box.halfWidth;
}

/**
 * The widest gap between two boxes along the four axes of their sides, in meters: positive when
 * they are apart (at least that far), negative when they overlap (by about that much).
 */
export function footprintGap(a: Footprint, b: Footprint): number {
  let gap = -Infinity;
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  for (const box of [a, b]) {
    for (const turn of [0, Math.PI / 2]) {
      const ux = Math.sin(box.heading + turn);
      const uz = Math.cos(box.heading + turn);
      gap = Math.max(gap, Math.abs(dx * ux + dz * uz) - extent(a, ux, uz) - extent(b, ux, uz));
    }
  }
  return gap;
}
