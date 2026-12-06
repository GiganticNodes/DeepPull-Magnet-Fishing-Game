import type { Entity, RenderComponent } from 'playcanvas';

import { setShadowCasting } from '../engine/scene/shadow-casting.ts';
import { LevelSwitch } from './model-levels.ts';

/**
 * Shadows of a placed model drawn from a coarser level of detail (performance audit, ADR 0003).
 *
 * The sun's shadow pass draws every caster in its range a second time, so a model near the
 * camera costs its finest level twice. Beyond `OWN_SHADOW_METERS` a model whose shadow comes
 * from its next coarser level looks the same: the shadow map has texels of several centimeters
 * there (2 x 30 m over 1024 texels on medium), coarser than the difference between two levels.
 * Nearer than that the model casts its own shadow, so a near car or bench never shows a shadow
 * that does not fit it, and parts a caller moves (wheels, doors) shade as they move.
 *
 * The coarser copy is a second instance of the model on the shadow only layer
 * (`engine/scene/shadow-layer.ts`), switched like the model itself. Pure decisions here; the
 * slot owns the entities (`ModelSlot.tsx`).
 */

/** Nearer than this to the camera a model casts the shadow of the level it shows. */
export const OWN_SHADOW_METERS = 15;

/**
 * The level whose shape casts the shadow of a model of `levels` levels that shows `shown` at
 * `distance` from the camera, or -1 when the model casts its own shadow: near the camera, when
 * nothing is shown, or when it shows its coarsest level already.
 */
export function shadowLevelFor(shown: number, levels: number, distance: number): number {
  if (shown < 0 || distance < OWN_SHADOW_METERS) return -1;
  const coarser = shown + 1;
  return coarser < levels ? coarser : -1;
}

/**
 * Sets `castShadows` on render components, touching only those that change. Levels switched
 * off stay out of the shadow pass (`setShadowCasting`).
 */
function setCasting(renders: readonly RenderComponent[], cast: boolean): void {
  for (const render of renders) setShadowCasting(render, cast);
}

/**
 * The shadow of one placed model: its own render components cast near the camera, the proxy (a
 * second instance of the model, every render component on the shadow only layer with
 * `castShadows`) casts a coarser level farther away. Allocates nothing per update.
 */
export class ShadowProxy {
  private readonly own: readonly RenderComponent[];
  private readonly proxy: Entity;
  private readonly levels: LevelSwitch;
  private shown = -2;

  /**
   * @param model The placed model, casting its own shadow when made.
   * @param proxy A second instance of the model, already on the shadow only layer.
   */
  constructor(model: Entity, proxy: Entity) {
    this.proxy = proxy;
    this.own = model.findComponents('render');
    this.levels = new LevelSwitch(proxy);
    this.levels.show(-1);
    proxy.enabled = false;
  }

  /** The level the proxy casts now, or -1 when the model casts its own shadow. */
  get current(): number {
    return this.shown;
  }

  /** Follows the model's shown level and its distance from the camera. */
  update(shown: number, levels: number, distance: number): void {
    const level = shadowLevelFor(shown, levels, distance);
    if (level === this.shown) return;
    this.shown = level;
    if (level < 0) {
      this.proxy.enabled = false;
      setCasting(this.own, true);
      return;
    }
    this.levels.show(level);
    this.proxy.enabled = true;
    setCasting(this.own, false);
  }

  destroy(): void {
    this.proxy.destroy();
  }
}
