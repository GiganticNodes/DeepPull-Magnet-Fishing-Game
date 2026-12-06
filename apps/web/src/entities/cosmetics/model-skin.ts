import type { AppBase, Entity } from 'playcanvas';

import type { CosmeticTextureSet } from '../../systems/cosmetics/cosmetic-looks.ts';
import { TextureSetLease } from './cosmetic-texture-cache.ts';
import { MaterialSwap, textureRemap } from './material-swap.ts';

/**
 * A magnet skin on one placed magnet model (PRD 8.18): the skin's set for that magnet swapped
 * onto its material, with the glow map of a lit skin. `wear(undefined)` gives the magnet its
 * own look back.
 */
export class ModelSkin {
  private readonly app: AppBase;
  private readonly root: Entity;
  private set: CosmeticTextureSet | undefined;
  private lease: TextureSetLease | undefined;
  private swap: MaterialSwap | undefined;
  private disposed = false;

  constructor(app: AppBase, root: Entity) {
    this.app = app;
    this.root = root;
  }

  wear(set: CosmeticTextureSet | undefined): void {
    if (this.disposed || set === this.set) return;
    this.takeOff();
    this.set = set;
    if (set === undefined) return;
    const lease = new TextureSetLease(this.app, set);
    this.lease = lease;
    void lease.ready.then((loaded) => {
      if (loaded === undefined || lease !== this.lease || this.disposed) return;
      const remap = textureRemap(this.root, loaded);
      if (remap !== undefined) {
        this.swap = new MaterialSwap(this.root, remap, { emissive: loaded.emissive });
      }
    });
  }

  private takeOff(): void {
    this.swap?.dispose();
    this.swap = undefined;
    this.lease?.release();
    this.lease = undefined;
  }

  dispose(): void {
    if (this.disposed) return;
    this.takeOff();
    this.disposed = true;
  }
}
