/**
 * The JSON of a baked impostor (a far tree or building) (`/assets/impostors/<slot>.json`, written by
 * `tools/asset-pipeline/src/impostor/impostors.ts`): the view layout of its atlas, the sphere
 * every view frames, the box of the model, and the names of its two KTX2 atlases. The far band of
 * the region draws the picture from it (`scenes/world/impostor/`). Pure: the parser checks every
 * field, so a file that breaks the contract is refused instead of drawn wrong.
 */

export type Triple = readonly [number, number, number];

export interface ImpostorData {
  readonly slot: string;
  /** Views around the vertical axis: the atlas columns. */
  readonly azimuths: number;
  /** Elevation of each atlas row in degrees, from 0 up in even steps (top row first). */
  readonly elevations: readonly number[];
  /** Side of one view in texels. */
  readonly frame: number;
  readonly width: number;
  readonly height: number;
  /** The sphere every view frames, in the model's frame and meters. */
  readonly center: Triple;
  readonly radius: number;
  /** The box around the model; `min[1]` is the trunk base. */
  readonly min: Triple;
  readonly max: Triple;
  /** Mean roughness of the visible surface. */
  readonly roughness: number;
  readonly alphaCutoff: number;
  /** File names of the atlases, next to the JSON. */
  readonly albedo: string;
  readonly normal: string;
  /**
   * The atlas of the light the model emits (lit windows at night), only for a model whose
   * material emits any.
   */
  readonly emissive?: string;
}

/** The layout version this client draws. */
export const IMPOSTOR_DATA_VERSION = 1;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finite(value: unknown, what: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`The impostor's ${what} is not a number.`);
  }
  return value;
}

function positive(value: unknown, what: string): number {
  const number = finite(value, what);
  if (number <= 0) throw new RangeError(`The impostor's ${what} must be above 0.`);
  return number;
}

function triple(value: unknown, what: string): Triple {
  if (!Array.isArray(value) || value.length !== 3) {
    throw new TypeError(`The impostor's ${what} is not three numbers.`);
  }
  return [finite(value[0], what), finite(value[1], what), finite(value[2], what)];
}

function fileName(value: unknown, what: string): string {
  if (typeof value !== 'string' || !/^[a-z0-9-]+\.ktx2$/.test(value)) {
    throw new TypeError(`The impostor's ${what} is not a KTX2 file name.`);
  }
  return value;
}

/** Checks the JSON of an impostor. Throws with the first field that breaks the contract. */
export function parseImpostorData(json: unknown, slot: string): ImpostorData {
  if (!isRecord(json)) throw new TypeError('The impostor file is not an object.');
  if (json.version !== IMPOSTOR_DATA_VERSION) {
    throw new RangeError(`The impostor has version ${String(json.version)}.`);
  }
  if (json.slot !== slot) throw new RangeError(`The impostor file is for ${String(json.slot)}.`);
  const azimuths = positive(json.azimuths, 'azimuths');
  const frame = positive(json.frame, 'frame');
  if (!Number.isInteger(azimuths) || !Number.isInteger(frame)) {
    throw new RangeError('The impostor has a fractional view count or size.');
  }
  if (!Array.isArray(json.elevations) || json.elevations.length === 0) {
    throw new TypeError('The impostor has no elevations.');
  }
  const elevations = json.elevations.map((value: unknown) => finite(value, 'elevation'));
  // The shader steps through the rows evenly from the horizon.
  const step = elevations[1] === undefined ? 0 : elevations[1] - (elevations[0] ?? 0);
  elevations.forEach((value, index) => {
    if (Math.abs(value - index * step) > 1e-6 || value < 0 || value >= 90) {
      throw new RangeError('The impostor elevations do not rise from 0 in even steps.');
    }
  });
  const width = positive(json.width, 'width');
  const height = positive(json.height, 'height');
  if (width !== azimuths * frame || height !== elevations.length * frame) {
    throw new RangeError('The impostor atlas size does not match its views.');
  }
  return {
    slot,
    azimuths,
    elevations,
    frame,
    width,
    height,
    center: triple(json.center, 'center'),
    radius: positive(json.radius, 'radius'),
    min: triple(json.min, 'min'),
    max: triple(json.max, 'max'),
    roughness: Math.min(1, Math.max(0, finite(json.roughness, 'roughness'))),
    alphaCutoff: Math.min(1, Math.max(0, finite(json.alphaCutoff, 'alphaCutoff'))),
    albedo: fileName(json.albedo, 'albedo'),
    normal: fileName(json.normal, 'normal'),
    ...(json.emissive === undefined ? {} : { emissive: fileName(json.emissive, 'emissive') }),
  };
}
