import {
  SHADERLANGUAGE_GLSL,
  ShaderChunks,
  StandardMaterial,
  type Entity,
  type GraphicsDevice,
  type Material,
  type MeshInstance,
} from 'playcanvas';

import { isBlended } from '../../engine/scene/blend-passes.ts';
import {
  FACTORY_PAINT,
  PAINT_BRIGHTEST,
  PAINT_DARKEST,
  PAINT_KEY_FAR,
  PAINT_KEY_NEAR,
  PAINT_PALETTE,
  linearRgb,
} from '../../systems/traffic/car-paint.ts';
import type { TrafficModelId } from '../../systems/traffic/car-models.ts';

/**
 * The body paint of one traffic car (presentation only). The opaque material of a traffic car is
 * swapped for a copy whose `diffusePS` chunk repaints the albedo texels of the model's factory
 * paint (`systems/traffic/car-paint.ts` holds the palette and the same sum for the tests); the
 * colour is a per mesh instance parameter, so every car of a model shares one shader and one
 * material, and the parked cars of the lots keep the original material. Glass (the blended
 * material), tyres, trim, and lamps keep their colours: the key passes only texels of the
 * paint's hue, and the vertex colour (baked occlusion) still multiplies the result.
 */

const f = (value: number) => value.toFixed(4);

const DECLARATION = /* glsl */ `
uniform vec3 uPaintBase;
uniform vec3 uPaintTarget;
uniform float uPaintAmount;
vec3 carRepaint(vec3 color) {
	float t = dot(color, uPaintBase) / max(dot(uPaintBase, uPaintBase), 1e-6);
	vec3 rest = color - t * uPaintBase;
	float away = length(rest) / max(length(color), 1e-4);
	float key = (1.0 - smoothstep(${f(PAINT_KEY_NEAR)}, ${f(PAINT_KEY_FAR)}, away))
		* smoothstep(${f(PAINT_DARKEST[0])}, ${f(PAINT_DARKEST[1])}, t)
		* (1.0 - smoothstep(${f(PAINT_BRIGHTEST[0])}, ${f(PAINT_BRIGHTEST[1])}, t));
	float scale = clamp(length(uPaintTarget) / max(length(uPaintBase), 1e-4), 0.25, 1.0);
	vec3 painted = max(t * uPaintTarget + rest * scale, vec3(0.0));
	return mix(color, painted, key * uPaintAmount);
}
`;

/** Where the repaint goes: where `diffusePS` multiplies the albedo by its texture. */
const ALBEDO_LINE = 'dAlbedo *= albedoTexture;';

/**
 * PlayCanvas's `diffusePS` with the repaint of the texture's texels. Throws when the engine's chunk
 * no longer has that line, so an engine upgrade cannot silently leave every car its factory paint.
 */
export function paintChunk(device: GraphicsDevice): string {
  const diffuse = ShaderChunks.get(device, SHADERLANGUAGE_GLSL).get('diffusePS') as
    string | undefined;
  if (diffuse?.split(ALBEDO_LINE).length !== 2) {
    throw new Error('diffusePS of this PlayCanvas has no single albedo texture line.');
  }
  return DECLARATION + diffuse.replace(ALBEDO_LINE, 'dAlbedo *= carRepaint(albedoTexture);');
}

/** One paint copy per source material, shared by every traffic car of the model. */
const copies = new WeakMap<Material, Material>();

/** The paint copy of an opaque textured material of `model`, made once. */
function paintMaterial(device: GraphicsDevice, base: Material, model: TrafficModelId): Material {
  const known = copies.get(base);
  if (known !== undefined) return known;
  const material = base.clone();
  material.name = `${base.name}#paint`;
  material.getShaderChunks(SHADERLANGUAGE_GLSL).set('diffusePS', paintChunk(device));
  // The chunk API these chunks follow (PlayCanvas 2.8 and later).
  material.shaderChunksVersion = '2.8';
  material.setParameter('uPaintBase', linearRgb(FACTORY_PAINT[model]));
  material.setParameter('uPaintTarget', linearRgb(FACTORY_PAINT[model]));
  material.setParameter('uPaintAmount', 0);
  material.update();
  copies.set(base, material);
  return material;
}

/** True for the opaque, albedo textured material of a car body (not its glass). */
function isBodyMaterial(material: Material | null): material is StandardMaterial {
  return (
    material instanceof StandardMaterial && !isBlended(material) && material.diffuseMap !== null
  );
}

/**
 * Gives the body of a placed traffic car (`root`, every level of detail) the paint material and
 * returns its mesh instances, for `setCarPaint`.
 */
export function preparePaint(
  device: GraphicsDevice,
  root: Entity,
  model: TrafficModelId,
): MeshInstance[] {
  const painted: MeshInstance[] = [];
  for (const render of root.findComponents('render')) {
    for (const instance of render.meshInstances) {
      if (!isBodyMaterial(instance.material)) continue;
      instance.material = paintMaterial(device, instance.material, model);
      painted.push(instance);
    }
  }
  return painted;
}

// Per instance values are kept by reference: one array per palette entry.
const TARGETS = PAINT_PALETTE.map((choice) =>
  choice.hex === undefined ? undefined : new Float32Array(linearRgb(choice.hex)),
);

/** Paints a car's body with the palette entry `paint` (its factory paint for `factory`). */
export function setCarPaint(instances: readonly MeshInstance[], paint: number): void {
  const target = TARGETS[paint];
  for (const instance of instances) {
    if (target === undefined) {
      instance.setParameter('uPaintAmount', 0);
      continue;
    }
    instance.setParameter('uPaintTarget', target);
    instance.setParameter('uPaintAmount', 1);
  }
}
