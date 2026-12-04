import { Layer, type AppBase } from 'playcanvas';

/**
 * A layer that only casts shadows (performance audit, ADR 0003 "Light like a postcard"). No
 * camera renders it, but the sun lights it (`scenes/sky/Sun.tsx` adds it to the light's layers),
 * and PlayCanvas gathers the shadow casters of every layer of the composition that holds the
 * light. A render component on this layer with `castShadows` is drawn into the shadow map and
 * nowhere else: a coarser level of detail can cast the shadow of a model that shows its finer
 * level (`assets/shadow-proxy.ts`).
 */

export const SHADOW_ONLY_LAYER_NAME = 'ShadowOnly';

/** The shadow only layer of an application, made and added to its composition on first use. */
export function shadowOnlyLayer(app: AppBase): Layer {
  const layers = app.scene.layers;
  const known = layers.getLayerByName(SHADOW_ONLY_LAYER_NAME);
  if (known !== null) return known;
  const layer = new Layer({ name: SHADOW_ONLY_LAYER_NAME });
  layers.push(layer);
  return layer;
}
