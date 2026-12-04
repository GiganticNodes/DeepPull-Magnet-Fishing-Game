import type { GraphicsDevice, Material } from 'playcanvas';

/**
 * A material shared by every mesh that draws with it (ADR 0003), made once per graphics device
 * (ADR 0010). three's materials needed no renderer, so the game kept them in module constants. A
 * PlayCanvas 2.24 material ties its uniform buffers and shader variants to the device that drew
 * it first: shared between the world canvas and the lake view of the fishing panel, it broke the
 * other device's draws (hundreds of asserts, and the roads did not draw). So a shared material
 * is a recipe, resolved on the device that draws it, like `SharedMesh`.
 */
export class SharedMaterial<T extends Material = Material> {
  readonly name: string;
  private readonly build: (device: GraphicsDevice) => T;
  private readonly materials = new WeakMap<GraphicsDevice, T>();

  constructor(name: string, build: (device: GraphicsDevice) => T) {
    this.name = name;
    this.build = build;
  }

  /** The material on `device`, made the first time. Never destroy it: others draw with it. */
  get(device: GraphicsDevice): T {
    let material = this.materials.get(device);
    if (material === undefined) {
      material = this.build(device);
      this.materials.set(device, material);
    }
    return material;
  }

  /** The material on `device` if one was made, without making it. */
  peek(device: GraphicsDevice): T | undefined {
    return this.materials.get(device);
  }
}

/** A material, or a shared material to resolve on the device that draws it. */
export type MaterialSource<T extends Material = Material> = T | SharedMaterial<T>;

export function resolveMaterial<T extends Material>(
  source: MaterialSource<T>,
  device: GraphicsDevice,
): T {
  return source instanceof SharedMaterial ? source.get(device) : source;
}
