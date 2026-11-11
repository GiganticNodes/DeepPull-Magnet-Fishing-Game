import {
  BoxGeometry,
  CapsuleGeometry,
  CircleGeometry,
  ConeGeometry,
  CylinderGeometry,
  MeshStandardMaterial,
  PlaneGeometry,
} from 'three';

/**
 * Geometries and materials shared by every placeholder of the world (ADR 0003): created once
 * per visit, never per mesh. Scale a mesh to size it; never change these geometries. Each one
 * has its origin at the base center (PRD 15.1), so a mesh at height 0 stands on the ground.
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

const materials = new Map<string, MeshStandardMaterial>();

/** The flat shaded material of a color, shared by every mesh of that color. */
export function flatMaterial(color: string): MeshStandardMaterial {
  let material = materials.get(color);
  if (material === undefined) {
    material = new MeshStandardMaterial({
      color,
      flatShading: true,
      roughness: 0.95,
      metalness: 0,
    });
    materials.set(color, material);
  }
  return material;
}

/** A material that takes its color from the vertices, for merged geometry of several colors. */
export const VERTEX_COLOR_MATERIAL = new MeshStandardMaterial({
  vertexColors: true,
  flatShading: true,
  roughness: 0.95,
  metalness: 0,
});

/** A 1 meter cube standing on the ground. */
export const UNIT_BOX = new BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
/** A 1 meter wide, 1 meter tall cylinder standing on the ground. */
export const UNIT_CYLINDER = new CylinderGeometry(0.5, 0.5, 1, 8).translate(0, 0.5, 0);
/** A 1 meter wide, 1 meter tall cone standing on the ground. */
export const UNIT_CONE = new ConeGeometry(0.5, 1, 6).translate(0, 0.5, 0);
/** A capsule 1 meter tall and 0.5 meters wide standing on the ground: a person at scale 1.8. */
export const UNIT_CAPSULE = new CapsuleGeometry(0.25, 0.5, 4, 8).translate(0, 0.5, 0);
/** A 1 meter square lying flat, facing up. */
export const UNIT_PLANE = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
/** A disc 1 meter across lying flat, facing up. */
export const UNIT_DISC = new CircleGeometry(0.5, 32).rotateX(-Math.PI / 2);
