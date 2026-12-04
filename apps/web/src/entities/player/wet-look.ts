import { SHADERLANGUAGE_GLSL, type Entity, type Material } from 'playcanvas';

import type { Wetness } from '../../systems/player/water-state.ts';

/**
 * Wet clothes on the player's figure (presentation only): below the wet line the albedo of the
 * figure and what it wears turns darker, as soaked cloth and skin do, and the darkening fades as
 * the clothes dry (`nextWetness` of `water-state.ts`). One user chunk of PlayCanvas's lit shader
 * (ADR 0010, as `scenes/world/ground-holes.ts`), between the material's front end and its
 * lighting, so the light, the shadows, and the fog act on the darker colour.
 */

/** How dark soaked cloth gets: its albedo times this. */
export const WET_ALBEDO = 0.58;
/** The wet line is soft over this many meters, as water creeps up cloth. */
export const WET_EDGE_METERS = 0.06;

const DECLARATION = /* glsl */ `
uniform float uWetTop;
uniform float uWetAmount;
`;

/**
 * Replaces the debug hook between the front end and the lighting (`debugProcessFrontendPS`,
 * which only colours the engine's debug passes; the game never draws those).
 */
const FRONTEND = /* glsl */ `
float wetBelow = 1.0 - smoothstep(uWetTop - ${WET_EDGE_METERS.toFixed(3)}, uWetTop + ${WET_EDGE_METERS.toFixed(3)}, vPositionW.y);
litArgs_albedo *= mix(1.0, ${WET_ALBEDO.toFixed(3)}, uWetAmount * wetBelow);
`;

const prepared = new WeakSet<Material>();

/** How dark a point at height `y` is, 0 dry to 1 soaked: the shader's sum, for the tests. */
export function wetShare(y: number, top: number, amount: number): number {
  const t = Math.min(1, Math.max(0, (y - (top - WET_EDGE_METERS)) / (2 * WET_EDGE_METERS)));
  return amount * (1 - t * t * (3 - 2 * t));
}

/** Gives a material the wet chunk once; dry until `setWet` says otherwise. */
export function prepareWetMaterial(material: Material): void {
  if (prepared.has(material)) return;
  prepared.add(material);
  const chunks = material.getShaderChunks(SHADERLANGUAGE_GLSL);
  chunks.set('litUserDeclarationPS', DECLARATION);
  chunks.set('debugProcessFrontendPS', FRONTEND);
  // The chunk API these chunks follow (PlayCanvas 2.8 and later).
  material.shaderChunksVersion = '2.8';
  material.setParameter('uWetTop', -1e4);
  material.setParameter('uWetAmount', 0);
  material.update();
}

/** The materials of every render component under `root`, each given the wet chunk. */
export function wetMaterialsOf(root: Entity): Material[] {
  const found = new Set<Material>();
  for (const render of root.findComponents('render')) {
    for (const instance of render.meshInstances) {
      // A mesh instance without a material draws nothing to darken.
      if (instance.material !== null) found.add(instance.material);
    }
  }
  for (const material of found) prepareWetMaterial(material);
  return [...found];
}

/** Sets how wet the figure is, its feet at `feet` (world height). */
export function setWet(materials: Iterable<Material>, feet: number, wetness: Wetness): void {
  const top = wetness.amount > 0 ? feet + wetness.line : -1e4;
  for (const material of materials) {
    material.setParameter('uWetTop', top);
    material.setParameter('uWetAmount', wetness.amount);
  }
}
