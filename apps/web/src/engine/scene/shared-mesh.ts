import { Mesh, type Geometry, type GraphicsDevice } from 'playcanvas';

/**
 * A mesh shared by every placement that draws it (ADR 0003: geometries are created once and
 * shared). three's `BufferGeometry` needed no renderer, so the game kept them in module
 * constants; a PlayCanvas `Mesh` lives on one graphics device, so a shared mesh is built once per
 * device on first use instead. It holds one reference of its own, because PlayCanvas destroys a
 * mesh when the last mesh instance that used it is destroyed.
 */
export class SharedMesh {
  readonly name: string;
  private readonly build: (device: GraphicsDevice) => Mesh;
  private readonly meshes = new WeakMap<GraphicsDevice, Mesh>();

  constructor(name: string, build: (device: GraphicsDevice) => Mesh) {
    this.name = name;
    this.build = build;
  }

  /** A shared mesh from CPU geometry, such as `new BoxGeometry({ yOffset: 0.5 })`. */
  static fromGeometry(name: string, geometry: () => Geometry): SharedMesh {
    return new SharedMesh(name, (device) => Mesh.fromGeometry(device, geometry()));
  }

  /** The mesh on `device`, built the first time. */
  get(device: GraphicsDevice): Mesh {
    let mesh = this.meshes.get(device);
    if (mesh === undefined) {
      mesh = this.build(device);
      // The shared reference: mesh instances come and go, the mesh stays.
      mesh.incRefCount();
      this.meshes.set(device, mesh);
    }
    return mesh;
  }
}

/** A mesh, or a shared mesh to resolve on the device that draws it. */
export type MeshSource = Mesh | SharedMesh;

export function resolveMesh(source: MeshSource, device: GraphicsDevice): Mesh {
  return source instanceof SharedMesh ? source.get(device) : source;
}
