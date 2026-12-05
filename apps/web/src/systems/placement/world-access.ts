import { distanceToOutline, fixedAccessZones, lotAccessZones, type AccessZone } from './access.ts';
import { roadsideLots } from './roadside-lots.ts';

/**
 * Every way in of the generated world (`access.ts`): the fixed ones of Town and the junctions,
 * and the paving of every roadside lot. The road fences open at them (`road-fences.ts`) and the
 * dressing keeps out of them. Pure, built once.
 */

/** Zones by the cells of a grid they touch. */
const CELL_METERS = 24;

interface Indexed {
  readonly zones: readonly AccessZone[];
  readonly cells: Map<string, AccessZone[]>;
}

let indexed: Indexed | undefined;

function cellKey(column: number, row: number): string {
  return `${column}:${row}`;
}

function index(): Indexed {
  if (indexed !== undefined) return indexed;
  const zones = [...fixedAccessZones(), ...roadsideLots().flatMap(lotAccessZones)];
  const cells = new Map<string, AccessZone[]>();
  for (const zone of zones) {
    const xs = zone.outline.map((point) => point.x);
    const zs = zone.outline.map((point) => point.z);
    for (
      let column = Math.floor(Math.min(...xs) / CELL_METERS);
      column <= Math.floor(Math.max(...xs) / CELL_METERS);
      column += 1
    ) {
      for (
        let row = Math.floor(Math.min(...zs) / CELL_METERS);
        row <= Math.floor(Math.max(...zs) / CELL_METERS);
        row += 1
      ) {
        const key = cellKey(column, row);
        const list = cells.get(key);
        if (list === undefined) cells.set(key, [zone]);
        else list.push(zone);
      }
    }
  }
  indexed = { zones, cells };
  return indexed;
}

/** Every way in of the world. */
export function worldAccessZones(): readonly AccessZone[] {
  return index().zones;
}

/**
 * The ways in within `reach` meters of a point (or more: whole cells around it), each once.
 */
export function accessZonesNear(x: number, z: number, reach: number): AccessZone[] {
  const { cells } = index();
  const found = new Set<AccessZone>();
  for (
    let column = Math.floor((x - reach) / CELL_METERS);
    column <= Math.floor((x + reach) / CELL_METERS);
    column += 1
  ) {
    for (
      let row = Math.floor((z - reach) / CELL_METERS);
      row <= Math.floor((z + reach) / CELL_METERS);
      row += 1
    ) {
      for (const zone of cells.get(cellKey(column, row)) ?? []) found.add(zone);
    }
  }
  return [...found];
}

/** How far a point lies from the nearest way in, up to `reach` (then `reach`); 0 inside one. */
export function accessClearance(x: number, z: number, reach: number): number {
  let nearest = reach;
  for (const zone of accessZonesNear(x, z, reach)) {
    nearest = Math.min(nearest, distanceToOutline(zone.outline, x, z));
    if (nearest === 0) break;
  }
  return nearest;
}
