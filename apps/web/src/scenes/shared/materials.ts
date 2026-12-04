import {
  BoxGeometry,
  CapsuleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Geometry,
  PlaneGeometry,
  StandardMaterial,
} from 'playcanvas';

import { SharedMaterial } from '../../engine/scene/shared-material.ts';
import { SharedMesh } from '../../engine/scene/shared-mesh.ts';

/**
 * Meshes and materials shared by every placeholder of the world (ADR 0003, ADR 0010): created
 * once per visit, never per placement. Scale an entity to size it; never change these meshes.
 * Each one has its origin at the base center (PRD 15.1), so a mesh at height 0 stands on the
 * ground. The meshes are `SharedMesh`es and the materials `SharedMaterial`s, made once per
 * graphics device that draws them (`MeshEntity mesh={UNIT_BOX} material={VERTEX_COLOR_MATERIAL}`
 * resolves both; elsewhere call `.get(app.graphicsDevice)`).
 */

/** Colors of the placeholder world, close to the shared palette of the assets (PRD 15.1). */
export const WORLD_COLORS = {
  sky: '#bcd6e2',
  hemisphereGround: '#6f7a55',
  sun: '#fff0d4',
  grass: '#7c9c58',
  road: '#6d6a63',
  bridge: '#8a6a45',
  townSquare: '#cdb98a',
  water: '#4f8fa0',
  marker: '#d2a23a',
  player: '#e9e4d2',
  /** One body color per vehicle class: starter car, pickup, heavy truck, crane truck. */
  vehicles: ['#c8553d', '#3f7cac', '#d9a441', '#e07a2f'],
} as const;

/**
 * three's `roughness: 0.95` in PlayCanvas terms: PlayCanvas materials take glossiness, which is
 * one minus roughness.
 */
const PLACEHOLDER_GLOSS = 0.05;

/** A matte, non metallic, flat shaded material, as the placeholders had in three. */
function placeholderMaterial(name: string): StandardMaterial {
  const material = new StandardMaterial();
  material.name = name;
  material.useMetalness = true;
  material.metalness = 0;
  material.gloss = PLACEHOLDER_GLOSS;
  material.flatShading = true;
  return material;
}

const materials = new Map<string, SharedMaterial<StandardMaterial>>();

/**
 * The flat shaded material of a color (`#rrggbb`, sRGB like three colors), shared by every mesh
 * of that color.
 */
export function flatMaterial(color: string): SharedMaterial<StandardMaterial> {
  let material = materials.get(color);
  if (material === undefined) {
    material = new SharedMaterial(`flat-${color}`, () => {
      const made = placeholderMaterial(`flat-${color}`);
      made.diffuse = new Color().fromString(color);
      made.update();
      return made;
    });
    materials.set(color, material);
  }
  return material;
}

/**
 * A material that takes its color from the vertices, for merged geometry of several colors. The
 * vertex colors are linear, as three's were: convert sRGB colors with `srgbToLinear`
 * (`engine/math/color.ts`) before writing them into a `COLOR` stream.
 */
export const VERTEX_COLOR_MATERIAL = new SharedMaterial('vertex-color', () => {
  const material = placeholderMaterial('vertex-color');
  material.diffuseVertexColor = true;
  material.update();
  return material;
});

/** Moves every vertex of a geometry up by `offset` meters. */
function lifted<T extends Geometry>(geometry: T, offset: number): T {
  const positions = geometry.positions;
  if (positions === undefined) return geometry;
  const moved = Array.from(positions);
  for (let index = 1; index < moved.length; index += 3) moved[index] = (moved[index] ?? 0) + offset;
  geometry.positions = moved;
  return geometry;
}

/** A disc of `radius` in the XZ plane facing up, as a fan around its center. */
function discGeometry(radius: number, segments: number): Geometry {
  const geometry = new Geometry();
  const positions = [0, 0, 0];
  const normals = [0, 1, 0];
  const uvs = [0.5, 0.5];
  const indices: number[] = [];
  for (let segment = 0; segment <= segments; segment += 1) {
    const angle = (segment / segments) * Math.PI * 2;
    const x = Math.cos(angle);
    const z = Math.sin(angle);
    positions.push(x * radius, 0, z * radius);
    normals.push(0, 1, 0);
    uvs.push(0.5 + x / 2, 0.5 - z / 2);
    // Counter clockwise seen from above, so the face points up.
    if (segment > 0) indices.push(0, segment + 1, segment);
  }
  geometry.positions = positions;
  geometry.normals = normals;
  geometry.uvs = uvs;
  geometry.indices = indices;
  return geometry;
}

/** A 1 meter cube standing on the ground. */
export const UNIT_BOX = SharedMesh.fromGeometry(
  'unit-box',
  () => new BoxGeometry({ yOffset: 0.5 }),
);
/** A 1 meter wide, 1 meter tall cylinder standing on the ground. */
export const UNIT_CYLINDER = SharedMesh.fromGeometry('unit-cylinder', () =>
  lifted(new CylinderGeometry({ radius: 0.5, height: 1, heightSegments: 1, capSegments: 8 }), 0.5),
);
/** A 1 meter wide, 1 meter tall cone standing on the ground. */
export const UNIT_CONE = SharedMesh.fromGeometry('unit-cone', () =>
  lifted(
    new ConeGeometry({
      baseRadius: 0.5,
      peakRadius: 0,
      height: 1,
      heightSegments: 1,
      capSegments: 6,
    }),
    0.5,
  ),
);
/** A capsule 1 meter tall and 0.5 meters wide standing on the ground: a person at scale 1.8. */
export const UNIT_CAPSULE = SharedMesh.fromGeometry('unit-capsule', () =>
  lifted(new CapsuleGeometry({ radius: 0.25, height: 1, heightSegments: 4, sides: 8 }), 0.5),
);
/** A 1 meter square lying flat, facing up. */
export const UNIT_PLANE = SharedMesh.fromGeometry(
  'unit-plane',
  () => new PlaneGeometry({ widthSegments: 1, lengthSegments: 1 }),
);
/** A disc 1 meter across lying flat, facing up. */
export const UNIT_DISC = SharedMesh.fromGeometry('unit-disc', () => discGeometry(0.5, 32));
