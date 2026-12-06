import type { MeshInstance, RenderComponent } from 'playcanvas';

/**
 * Turns the shadow of a render component on or off without making a hidden one cast.
 *
 * PlayCanvas 2.24.3's `RenderComponent.castShadows` setter adds the component's mesh instances
 * to the shadow casters of its layers whenever it turns casting on, also while the component or
 * its entity is disabled; enabling and disabling keep the caster lists right only for the value
 * the component had then. The sun's shadow pass culls casters by their bounds alone, so a level
 * of detail switched off, or a whole model put away (a retired traffic car), kept casting from
 * every level it was told to cast with: Town's shadow pass drew about 15 hidden cars, each from
 * two levels at once, 340 draw calls and 500k triangles in one frame (final audit 55).
 *
 * Here a component that is not drawn gets its flag set and its casters taken back out of the
 * layers; enabling it later adds them through PlayCanvas's own `addToLayers`, which reads the
 * flag. Allocates nothing.
 */
export function setShadowCasting(render: RenderComponent, cast: boolean): void {
  if (render.castShadows === cast) return;
  render.castShadows = cast;
  if (!cast || (render.enabled && render.entity.enabled)) return;
  const layers = render.system.app.scene.layers;
  const meshInstances = render.meshInstances as MeshInstance[];
  for (const id of render.layers) layers.getLayerById(id)?.removeShadowCasters(meshInstances);
}
