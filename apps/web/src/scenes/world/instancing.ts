import { SHADERLANGUAGE_GLSL, ShaderChunks, type GraphicsDevice, type Material } from 'playcanvas';

/**
 * Distance materials of the region's instanced props (ADR 0003, ADR 0010), for the batches of
 * `engine/scene/instance-batch.ts`: a material that draws an instance only on one side of a
 * distance from the camera. A near batch and a far batch of the same trees, with complementary
 * materials, switch between two levels of detail on the graphics card, exactly at the split
 * distance and without refilling the far batch as the camera moves.
 *
 * The distance test sits in PlayCanvas's `transformCoreVS` chunk, which every pass of a material
 * uses, the shadow pass included: a copy outside its distances casts no shadow either, without
 * the separate depth material three needed.
 */

/** The camera position on the ground (x, z), shared by every distance material. */
export const LOD_CAMERA = new Float32Array(2);

/** Moves the camera every distance material measures from. Call once per frame. */
export function setLodCamera(x: number, z: number): void {
  LOD_CAMERA[0] = x;
  LOD_CAMERA[1] = z;
}

export type LodSide = 'near' | 'far';

export interface LodMaterial {
  readonly material: Material;
  /** Moves the split distance, in meters. */
  readonly setSplit: (meters: number) => void;
}

// An instance on the wrong side of the split collapses to a point and draws nothing. The
// translation of an instance is the fourth column of its matrix, `instance_line4`.
const LOD_UNIFORMS = /* glsl */ `
uniform vec2 uLodCamera;
uniform float uLodSplit;
uniform float uLodNear;
`;
const LOD_TEST = /* glsl */ `
#ifdef INSTANCING
  float lodDistance = distance(instance_line4.xz, uLodCamera);
  float lodInside = step(lodDistance, uLodSplit);
  localPos *= mix(1.0 - lodInside, lodInside, uLodNear);
#endif
`;

// An instance outside the band [from, to) collapses to a point and draws nothing.
const BAND_UNIFORMS = /* glsl */ `
uniform vec2 uLodCamera;
uniform vec2 uBand;
`;
const BAND_TEST = /* glsl */ `
#ifdef INSTANCING
  float bandDistance = distance(instance_line4.xz, uLodCamera);
  localPos *= step(uBand.x, bandDistance) * (1.0 - step(uBand.y, bandDistance));
#endif
`;

/** Where the test goes: the end of `getLocalPosition` in PlayCanvas's `transformCoreVS`. */
const LOCAL_POSITION_RETURN = 'return localPos;';

/**
 * PlayCanvas's `transformCoreVS` with uniforms in front and a test before the local position of
 * a vertex is returned. Throws when the engine's chunk no longer has that place, so an engine
 * upgrade cannot silently draw every instance at every distance.
 */
export function distanceChunk(device: GraphicsDevice, uniforms: string, test: string): string {
  const core = ShaderChunks.get(device, SHADERLANGUAGE_GLSL).get('transformCoreVS') as
    string | undefined;
  if (core?.split(LOCAL_POSITION_RETURN).length !== 2) {
    throw new Error('transformCoreVS of this PlayCanvas has no single local position return.');
  }
  return uniforms + core.replace(LOCAL_POSITION_RETURN, `${test}\n${LOCAL_POSITION_RETURN}`);
}

function withDistanceTest(
  device: GraphicsDevice,
  base: Material,
  uniforms: string,
  test: string,
): Material {
  const material = base.clone();
  material
    .getShaderChunks(SHADERLANGUAGE_GLSL)
    .set('transformCoreVS', distanceChunk(device, uniforms, test));
  // The chunk API these chunks follow (PlayCanvas 2.8 and later).
  material.shaderChunksVersion = '2.8';
  // Stored by reference: the frame's camera reaches every distance material.
  material.setParameter('uLodCamera', LOD_CAMERA);
  return material;
}

/**
 * A copy of `base` that draws instances within `split` meters of the camera (`near`) or beyond
 * it (`far`). Every such material compiles to one shared program. The caller destroys it.
 */
export function createLodMaterial(
  device: GraphicsDevice,
  base: Material,
  side: LodSide,
  split: number,
): LodMaterial {
  const material = withDistanceTest(device, base, LOD_UNIFORMS, LOD_TEST);
  material.setParameter('uLodSplit', split);
  material.setParameter('uLodNear', side === 'near' ? 1 : 0);
  material.update();
  return {
    material,
    setSplit: (meters) => {
      material.setParameter('uLodSplit', meters);
    },
  };
}

/** Farther than any distance in the world: the end of an endless band. */
const ENDLESS_METERS = 1e9;

/**
 * A copy of `base` that draws the instances from `from` up to `to` meters from the camera on
 * the ground (`to` may be `Infinity`): the bands of the scatter field
 * (`systems/terrain/scatter-bands.ts`). Every such material compiles to one shared program;
 * the distances are fixed per band. The caller destroys it.
 */
export function createBandMaterial(
  device: GraphicsDevice,
  base: Material,
  from: number,
  to: number,
): Material {
  const material = withDistanceTest(device, base, BAND_UNIFORMS, BAND_TEST);
  material.setParameter('uBand', new Float32Array([from, Math.min(to, ENDLESS_METERS)]));
  material.update();
  return material;
}
