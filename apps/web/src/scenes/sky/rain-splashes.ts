import {
  BLEND_NORMAL,
  BoundingBox,
  CULLFACE_NONE,
  Entity,
  Mesh,
  MeshInstance,
  PRIMITIVE_TRIANGLES,
  SEMANTIC_POSITION,
  ShaderMaterial,
  Vec3,
  type AppBase,
} from 'playcanvas';

import { SPLASH_CAPACITY, SPLASH_FAR_METERS, SPLASH_SECONDS } from './rain-look.ts';

/**
 * Small splashes where drops hit the ground near the camera: a pool of `SPLASH_CAPACITY` tiny
 * crowns, each a quad that faces the camera and is drawn by its slot of one uniform array, so
 * all of them are one draw call. `RainSplashes` finds where they land; this only draws them.
 */

const VERTEX = /* glsl */ `
attribute vec3 aCorner;

uniform mat4 matrix_viewProjection;
uniform vec4 uSplash[${SPLASH_CAPACITY}];
uniform vec3 uRight;
uniform float uSize;

varying vec2 vUv;
varying float vAge;

void main(void) {
  vec4 splash = uSplash[int(aCorner.z)];
  float age = splash.w;
  if (age <= 0.0 || age >= 1.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vUv = vec2(0.0);
    vAge = 1.0;
    return;
  }
  // A crown stands up from the ground and widens as it falls apart.
  float width = uSize * (0.55 + 0.6 * age);
  float height = uSize * 0.55 * (1.0 - 0.4 * age);
  vec3 position = splash.xyz + uRight * (aCorner.x * width) + vec3(0.0, aCorner.y * height, 0.0);
  gl_Position = matrix_viewProjection * vec4(position, 1.0);
  vUv = aCorner.xy;
  vAge = age;
}
`;

const FRAGMENT = /* glsl */ `
#include "tonemappingPS"
#include "gammaPS"

uniform vec3 uColor;
uniform float uAlpha;

varying vec2 vUv;
varying float vAge;

void main(void) {
  // The rim of a half circle that grows: the crown of water thrown up by the drop.
  float radius = length(vec2(vUv.x, vUv.y * 1.3));
  float ring = 0.35 + 0.6 * vAge;
  float rim = 1.0 - smoothstep(0.0, 0.16, abs(radius - ring));
  float alpha = uAlpha * rim * (1.0 - vAge) * (1.0 - vAge);
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(gammaCorrectOutput(toneMap(uColor)), alpha);
}
`;

/** Width of a splash's crown, in meters. */
const SPLASH_SIZE_METERS = 0.13;

export class RainSplashPool {
  readonly entity: Entity;
  private readonly material: ShaderMaterial;
  /** Per splash: where it landed, and its age 0 to 1 (0 or 1: no splash). */
  private readonly splashes = new Float32Array(SPLASH_CAPACITY * 4);
  private readonly right = new Float32Array(3);
  private readonly color = new Float32Array(3);
  private next = 0;
  private alive = 0;

  constructor(app: AppBase) {
    const corners = new Float32Array(SPLASH_CAPACITY * 4 * 3);
    const indices = new Uint16Array(SPLASH_CAPACITY * 6);
    for (let index = 0; index < SPLASH_CAPACITY; index += 1) {
      corners.set([-1, 0, index, 1, 0, index, -1, 1, index, 1, 1, index], index * 12);
      const base = index * 4;
      indices.set([base, base + 1, base + 2, base + 2, base + 1, base + 3], index * 6);
    }
    const mesh = new Mesh(app.graphicsDevice);
    mesh.setPositions(corners, 3);
    mesh.setIndices(indices);
    mesh.update(PRIMITIVE_TRIANGLES, false);
    // Around its entity, which stands at the focus: sorted as near, drawn over the water.
    mesh.aabb = new BoundingBox(new Vec3(), new Vec3(SPLASH_FAR_METERS, 1, SPLASH_FAR_METERS));

    this.material = new ShaderMaterial({
      uniqueName: 'deeppull-rain-splashes',
      vertexGLSL: VERTEX,
      fragmentGLSL: FRAGMENT,
      attributes: { aCorner: SEMANTIC_POSITION },
    });
    this.material.name = 'rain-splashes';
    this.material.blendType = BLEND_NORMAL;
    this.material.depthWrite = false;
    this.material.cull = CULLFACE_NONE;
    this.material.setParameter('uSize', SPLASH_SIZE_METERS);
    this.material.setParameter('uSplash[0]', this.splashes);
    this.material.update();

    const instance = new MeshInstance(mesh, this.material);
    instance.cull = false;
    this.entity = new Entity('rain-splashes', app);
    this.entity.addComponent('render', {
      meshInstances: [instance],
      castShadows: false,
      receiveShadows: false,
    });
    this.entity.enabled = false;
  }

  /** Starts a splash at a point of the ground, in place of the oldest one. */
  add(x: number, y: number, z: number): void {
    const at = this.next * 4;
    this.splashes[at] = x;
    this.splashes[at + 1] = y + 0.01;
    this.splashes[at + 2] = z;
    // Just above 0, so it shows from this frame.
    this.splashes[at + 3] = 0.0001;
    this.next = (this.next + 1) % SPLASH_CAPACITY;
  }

  /** Ages the splashes by `delta` seconds and sets the look of this frame around `focus`. */
  update(
    delta: number,
    focus: Readonly<{ x: number; y: number; z: number }>,
    right: Readonly<{ x: number; y: number; z: number }>,
    color: Readonly<[number, number, number]>,
    alpha: number,
  ): void {
    const step = delta / SPLASH_SECONDS;
    let alive = 0;
    for (let index = 3; index < this.splashes.length; index += 4) {
      const age = this.splashes[index] ?? 0;
      if (age <= 0) continue;
      const older = age + step;
      this.splashes[index] = older >= 1 ? 0 : older;
      if (older < 1) alive += 1;
    }
    this.alive = alive;
    this.entity.enabled = alive > 0;
    if (alive === 0) return;
    this.entity.setPosition(focus.x, focus.y, focus.z);
    this.right[0] = right.x;
    this.right[1] = right.y;
    this.right[2] = right.z;
    this.color[0] = color[0];
    this.color[1] = color[1];
    this.color[2] = color[2];
    this.material.setParameter('uRight', this.right);
    this.material.setParameter('uColor', this.color);
    this.material.setParameter('uAlpha', alpha);
  }

  /** Splashes on the ground now. */
  get count(): number {
    return this.alive;
  }

  destroy(): void {
    this.entity.destroy();
    this.material.destroy();
  }
}
