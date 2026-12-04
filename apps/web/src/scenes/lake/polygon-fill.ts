/**
 * Fills a simple polygon with triangles (three's `ShapeUtils.triangulateShape` for a contour
 * without holes, which the water surface of a location used). Pure: points in, indices out.
 */

/** A point of a polygon in its own plane. */
export type PolygonPoint = readonly [number, number];

/** Twice the signed area: positive for a counter-clockwise polygon. */
export function signedArea(points: readonly PolygonPoint[]): number {
  let sum = 0;
  for (let index = 0; index < points.length; index += 1) {
    const [ax, ay] = points[index] ?? [0, 0];
    const [bx, by] = points[(index + 1) % points.length] ?? [0, 0];
    sum += ax * by - bx * ay;
  }
  return sum;
}

/** The points of a contour without a closing point that repeats the first (three drops it). */
export function openContour(points: readonly PolygonPoint[]): readonly PolygonPoint[] {
  const first = points[0];
  const last = points.at(-1);
  if (points.length > 1 && first?.[0] === last?.[0] && first?.[1] === last?.[1]) {
    return points.slice(0, -1);
  }
  return points;
}

function cross(o: PolygonPoint, a: PolygonPoint, b: PolygonPoint): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

function inTriangle(p: PolygonPoint, a: PolygonPoint, b: PolygonPoint, c: PolygonPoint): boolean {
  return cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0;
}

/**
 * Three indices per triangle into `points` (an open contour), every triangle counter-clockwise
 * in the plane of the points, whichever way the contour runs. Ear clipping: a corner whose
 * triangle holds no other corner is cut off, until three corners are left. A contour that
 * crosses itself still gets a fill: when no ear is left, the next convex corner is cut.
 */
export function triangulatePolygon(points: readonly PolygonPoint[]): number[] {
  const count = points.length;
  if (count < 3) return [];
  const order = Array.from({ length: count }, (_, index) => index);
  if (signedArea(points) < 0) order.reverse();
  const point = (index: number): PolygonPoint => points[index] ?? [0, 0];
  const triangles: number[] = [];
  let failures = 0;
  let at = 0;
  while (order.length > 3) {
    const size = order.length;
    const ia = order[(at + size - 1) % size] ?? 0;
    const ib = order[at % size] ?? 0;
    const ic = order[(at + 1) % size] ?? 0;
    const a = point(ia);
    const b = point(ib);
    const c = point(ic);
    const turn = cross(a, b, c);
    if (turn === 0) {
      // A corner on a straight line (or a repeated point) adds no area: drop it.
      order.splice(at % size, 1);
      at = at % order.length;
      continue;
    }
    const convex = turn > 0;
    let ear = convex;
    if (ear) {
      for (const other of order) {
        if (other === ia || other === ib || other === ic) continue;
        const p = point(other);
        // A corner on top of one of the ear's own corners does not block it.
        if ((p[0] === a[0] && p[1] === a[1]) || (p[0] === c[0] && p[1] === c[1])) continue;
        if (inTriangle(p, a, b, c)) {
          ear = false;
          break;
        }
      }
    }
    // After a whole round without an ear, the contour is not simple: cut a convex corner, or
    // any corner once none is convex, so the fill always ends.
    const forced = failures >= size && (convex || failures >= 2 * size);
    if (ear || forced) {
      triangles.push(ia, ib, ic);
      order.splice(at % size, 1);
      failures = 0;
      at = at % order.length;
    } else {
      failures += 1;
      at = (at + 1) % size;
    }
  }
  const [ia, ib, ic] = order;
  if (ia !== undefined && ib !== undefined && ic !== undefined) triangles.push(ia, ib, ic);
  return triangles;
}
