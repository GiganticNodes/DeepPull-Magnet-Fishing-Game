import {
  BLEND_NORMAL,
  BoxGeometry,
  Color,
  Entity,
  Mesh,
  MeshInstance,
  PRIMITIVE_LINES,
  PRIMITIVE_TRIANGLES,
  PlaneGeometry,
  StandardMaterial,
  Vec2,
  Vec3,
  type AppBase,
  type GraphicsDevice,
  type Material,
} from 'playcanvas';

import { cylinderTriangles, faceNormals, icosahedronTriangles } from '../town/kit.ts';

/**
 * The meshes and materials of the lake view of the fishing panel (`LakeScene`, `MagnetLine`):
 * three's primitive geometries as the scene drew them, centered where three centered them, and
 * its two material kinds. The scene creates them on its own device and destroys them when it
 * unmounts.
 */

/**
 * three's `meshStandardMaterial` with only a color: roughness 1 (gloss 0), not metallic, and
 * flat shaded when asked.
 */
export function litMaterial(color: string, flat: boolean): StandardMaterial {
  const material = new StandardMaterial();
  material.name = `lake-lit-${color}`;
  material.diffuse = new Color().fromString(color);
  material.useMetalness = true;
  material.metalness = 0;
  material.gloss = 0;
  material.flatShading = flat;
  material.update();
  return material;
}

/**
 * three's `meshBasicMaterial`: the color as it is, unlit, and see through when `opacity` is
 * below 1 or may change.
 */
export function unlitMaterial(color: string, opacity?: number): StandardMaterial {
  const material = new StandardMaterial();
  material.name = `lake-unlit-${color}`;
  material.useLighting = false;
  material.diffuse = new Color(0, 0, 0);
  material.emissive = new Color().fromString(color);
  if (opacity !== undefined) {
    material.opacity = opacity;
    material.blendType = BLEND_NORMAL;
  }
  material.update();
  return material;
}

/** A mesh of unindexed triangles with face normals (three's flat shaded primitives). */
export function trianglesMesh(device: GraphicsDevice, positions: Float32Array): Mesh {
  const normals = new Float32Array(positions.length);
  faceNormals(positions, normals);
  const mesh = new Mesh(device);
  mesh.setPositions(positions);
  mesh.setNormals(normals);
  mesh.update(PRIMITIVE_TRIANGLES);
  return mesh;
}

/** three's `CylinderGeometry(radiusTop, radiusBottom, height, sides)`, centered on the origin. */
export function cylinderMesh(
  device: GraphicsDevice,
  radiusTop: number,
  radiusBottom: number,
  height: number,
  sides: number,
): Mesh {
  const positions = cylinderTriangles(radiusTop, radiusBottom, height, sides);
  for (let at = 1; at < positions.length; at += 3) {
    positions[at] = (positions[at] ?? 0) - height / 2;
  }
  return trianglesMesh(device, positions);
}

/** three's `ConeGeometry(radius, height, sides)`, centered on the origin. */
export function coneMesh(
  device: GraphicsDevice,
  radius: number,
  height: number,
  sides: number,
): Mesh {
  return cylinderMesh(device, 0, radius, height, sides);
}

/** three's `IcosahedronGeometry(radius, detail)`. */
export function icosahedronMesh(device: GraphicsDevice, radius: number, detail: number): Mesh {
  return trianglesMesh(device, icosahedronTriangles(radius, detail));
}

/** three's `BoxGeometry(width, height, depth)`, centered on the origin. */
export function boxMesh(
  device: GraphicsDevice,
  width: number,
  height: number,
  depth: number,
): Mesh {
  return Mesh.fromGeometry(
    device,
    new BoxGeometry({ halfExtents: new Vec3(width / 2, height / 2, depth / 2) }),
  );
}

/** three's `PlaneGeometry(width, depth)` turned flat to face up. */
export function flatPlaneMesh(device: GraphicsDevice, width: number, depth: number): Mesh {
  return Mesh.fromGeometry(
    device,
    new PlaneGeometry({
      halfExtents: new Vec2(width / 2, depth / 2),
      widthSegments: 1,
      lengthSegments: 1,
    }),
  );
}

/**
 * The positions of three's `RingGeometry(inner, outer, sides, 1, thetaStart)` turned flat to
 * face up: a point at angle theta of the ring lies at `(r cos theta, 0, -r sin theta)`. Nine
 * floats per triangle, every triangle facing +Y.
 */
export function flatRingTriangles(
  inner: number,
  outer: number,
  sides: number,
  thetaStart = 0,
): Float32Array {
  const points: number[] = [];
  const at = (radius: number, side: number) => {
    const theta = thetaStart + (side / sides) * Math.PI * 2;
    return [radius * Math.cos(theta), 0, -radius * Math.sin(theta)];
  };
  for (let side = 0; side < sides; side += 1) {
    const a = at(inner, side);
    const b = at(outer, side);
    const c = at(outer, side + 1);
    const d = at(inner, side + 1);
    // Counter-clockwise seen from above.
    points.push(...a, ...b, ...d, ...b, ...c, ...d);
  }
  return Float32Array.from(points);
}

/** A flat ring facing up (three's `ringGeometry` with the scene's flat rotation). */
export function flatRingMesh(
  device: GraphicsDevice,
  inner: number,
  outer: number,
  sides: number,
  thetaStart = 0,
): Mesh {
  return trianglesMesh(device, flatRingTriangles(inner, outer, sides, thetaStart));
}

/**
 * The lines of three's `GridHelper(size, divisions)`: `divisions + 1` lines along X and as many
 * along Z, in the plane y = 0, centered on the origin. Six floats per line.
 */
export function gridLinePositions(size: number, divisions: number): Float32Array {
  const half = size / 2;
  const step = size / divisions;
  const points: number[] = [];
  for (let line = 0; line <= divisions; line += 1) {
    const k = -half + line * step;
    points.push(-half, 0, k, half, 0, k, k, 0, -half, k, 0, half);
  }
  return Float32Array.from(points);
}

/** The grid of three's `GridHelper` as a line mesh. */
export function gridMesh(device: GraphicsDevice, size: number, divisions: number): Mesh {
  const positions = gridLinePositions(size, divisions);
  const normals = new Float32Array(positions.length);
  for (let at = 1; at < normals.length; at += 3) normals[at] = 1;
  const mesh = new Mesh(device);
  mesh.setPositions(positions);
  mesh.setNormals(normals);
  mesh.update(PRIMITIVE_LINES);
  return mesh;
}

/**
 * An entity that draws one mesh with one material, without shadows (three's meshes neither cast
 * nor received any here). Destroying it destroys the mesh.
 */
export function meshEntity(app: AppBase, name: string, mesh: Mesh, material: Material): Entity {
  const entity = new Entity(name, app);
  entity.addComponent('render', {
    meshInstances: [new MeshInstance(mesh, material)],
    castShadows: false,
    receiveShadows: false,
  });
  return entity;
}

/** sRGB of one linear channel (0 to 1), the inverse of `srgbToLinear`. */
export function linearToSrgb(channel: number): number {
  return channel <= 0.003_130_8 ? channel * 12.92 : 1.055 * channel ** (1 / 2.4) - 0.055;
}
