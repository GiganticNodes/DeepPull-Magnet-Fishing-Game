import {
  BLEND_NORMAL,
  BoundingBox,
  CULLFACE_NONE,
  Entity,
  Mesh,
  MeshInstance,
  PRIMITIVE_TRIANGLES,
  SEMANTIC_POSITION,
  SEMANTIC_TEXCOORD0,
  ShaderMaterial,
  Vec3,
  type AppBase,
  type GraphicsDevice,
} from 'playcanvas';

import {
  STREAK_FADE,
  STREAK_REACH_METERS,
  type CabinBox,
  type RainParams,
  type Vec3Like,
} from './rain-look.ts';

/**
 * The rain streaks: one mesh of thin quads and one draw call, whatever the amount. Each quad
 * is a drop with a fixed random place in a cube of twice `STREAK_REACH_METERS`; the vertex
 * shader lets it fall, wraps it around the cube that follows the camera (the drop stays put in
 * the world while it is in the cube), stretches it along its motion relative to the camera, and
 * gives it a width in pixels, so a streak is a line of one or two pixels near or far. It fades
 * in a little in front of the lens and out toward the edge of the cube, never shows inside the
 * vehicle's cabin, and draws without writing depth. Nothing here allocates per frame.
 */

const VERTEX = /* glsl */ `
attribute vec3 aSeed;
attribute vec4 aCorner;

uniform mat4 matrix_viewProjection;
uniform vec3 view_position;
uniform vec4 viewport_size;

uniform vec3 uCenter;
uniform vec3 uBox;
uniform vec3 uFall;
uniform vec3 uStreak;
uniform float uTime;
uniform vec4 uFade;
uniform float uWidth;
uniform float uAlpha;
uniform vec4 uCabin;
uniform vec3 uCabinSize;

varying float vAlpha;
varying float vAcross;
varying float vAlong;

void main(void) {
  // Drops differ a little in speed and length.
  float jitter = mix(0.82, 1.18, aCorner.z);
  vec3 drift = aSeed * uBox + uFall * (uTime * jitter);
  vec3 head = uCenter + mod(drift - uCenter, uBox) - 0.5 * uBox;
  vec3 tail = head - uStreak * jitter;

  float dist = length(head - view_position);
  float fade = smoothstep(uFade.x, uFade.y, dist) * (1.0 - smoothstep(uFade.z, uFade.w, dist));

  // No rain inside the vehicle's cabin.
  vec3 m = 0.5 * (head + tail) - uCabin.xyz;
  vec2 forward = vec2(sin(uCabin.w), cos(uCabin.w));
  float along = dot(m.xz, forward);
  float across = dot(m.xz, vec2(forward.y, -forward.x));
  float inside = step(abs(across), uCabinSize.x) * step(abs(along), uCabinSize.z)
    * step(-0.2, m.y) * step(m.y, uCabinSize.y);
  fade *= 1.0 - inside;

  vec4 clipHead = matrix_viewProjection * vec4(head, 1.0);
  vec4 clipTail = matrix_viewProjection * vec4(tail, 1.0);
  if (fade <= 0.001 || clipHead.w < 0.2 || clipTail.w < 0.2) {
    // Outside the view, faded out, or behind the lens: nothing to draw.
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vAlpha = 0.0;
    vAcross = 0.0;
    vAlong = 0.0;
    return;
  }

  // The streak's direction on the screen, in pixels, and the side it widens to.
  vec2 screenHead = clipHead.xy / clipHead.w;
  vec2 screenTail = clipTail.xy / clipTail.w;
  vec2 direction = (screenTail - screenHead) * viewport_size.xy;
  float pixels = length(direction);
  direction = pixels > 0.0001 ? direction / pixels : vec2(0.0, 1.0);
  vec2 side = vec2(-direction.y, direction.x);

  vec4 clip = mix(clipHead, clipTail, aCorner.y);
  float width = uWidth * viewport_size.y / 1080.0;
  clip.xy += side * aCorner.x * width * viewport_size.zw * clip.w;
  gl_Position = clip;

  vAlpha = uAlpha * fade * mix(0.55, 1.0, aCorner.w);
  vAcross = aCorner.x;
  vAlong = aCorner.y;
}
`;

const FRAGMENT = /* glsl */ `
#include "tonemappingPS"
#include "gammaPS"

uniform vec3 uColor;

varying float vAlpha;
varying float vAcross;
varying float vAlong;

void main(void) {
  // Soft at its sides, brightest at the leading drop, trailing off behind it.
  float sides = 1.0 - smoothstep(0.4, 1.0, abs(vAcross));
  float ends = smoothstep(0.0, 0.15, vAlong) * (1.0 - smoothstep(0.35, 1.0, vAlong));
  float alpha = vAlpha * sides * ends;
  if (alpha < 0.003) discard;
  gl_FragColor = vec4(gammaCorrectOutput(toneMap(uColor)), alpha);
}
`;

/** A small deterministic generator: the same drops on every load. */
function generator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

/** The quads of `capacity` drops: seed per vertex, and the corner (side, end) with two randoms. */
export function streakMeshArrays(capacity: number): {
  readonly seeds: Float32Array;
  readonly corners: Float32Array;
  readonly indices: Uint16Array | Uint32Array;
} {
  const random = generator(0x7a1e_5eed);
  const seeds = new Float32Array(capacity * 4 * 3);
  const corners = new Float32Array(capacity * 4 * 4);
  const vertices = capacity * 4;
  const indices = vertices > 0xffff ? new Uint32Array(capacity * 6) : new Uint16Array(capacity * 6);
  for (let drop = 0; drop < capacity; drop += 1) {
    const x = random();
    const y = random();
    const z = random();
    const speed = random();
    const shade = random();
    for (let corner = 0; corner < 4; corner += 1) {
      const vertex = drop * 4 + corner;
      seeds.set([x, y, z], vertex * 3);
      // Corners 0 and 1 at the head, 2 and 3 at the tail; 0 and 2 on the left.
      corners.set([corner % 2 === 0 ? -1 : 1, corner < 2 ? 0 : 1, speed, shade], vertex * 4);
    }
    const base = drop * 4;
    indices.set([base, base + 1, base + 2, base + 2, base + 1, base + 3], drop * 6);
  }
  return { seeds, corners, indices };
}

function streakMaterial(): ShaderMaterial {
  const material = new ShaderMaterial({
    uniqueName: 'deeppull-rain-streaks',
    vertexGLSL: VERTEX,
    fragmentGLSL: FRAGMENT,
    attributes: { aSeed: SEMANTIC_POSITION, aCorner: SEMANTIC_TEXCOORD0 },
  });
  material.name = 'rain-streaks';
  material.blendType = BLEND_NORMAL;
  material.depthWrite = false;
  material.depthTest = true;
  material.cull = CULLFACE_NONE;
  material.update();
  return material;
}

function streakMesh(device: GraphicsDevice, capacity: number): Mesh {
  const { seeds, corners, indices } = streakMeshArrays(capacity);
  const mesh = new Mesh(device);
  mesh.setPositions(seeds, 3);
  mesh.setVertexStream(SEMANTIC_TEXCOORD0, corners, 4);
  mesh.setIndices(indices);
  mesh.update(PRIMITIVE_TRIANGLES, false);
  // The volume around its entity, which stands at the volume's center: the transparent pass
  // sorts the streaks by it, so they draw over the water rather than under it.
  const reach = STREAK_REACH_METERS;
  mesh.aabb = new BoundingBox(new Vec3(), new Vec3(reach, reach, reach));
  return mesh;
}

/** Writes up to four numbers into a uniform's array, without allocating. */
function put(into: Float32Array, a: number, b: number, c: number, d = 0): void {
  into[0] = a;
  into[1] = b;
  into[2] = c;
  if (into.length > 3) into[3] = d;
}

/** The streaks of one world: an entity to add to the scene, and the uniforms it draws with. */
export class RainStreaks {
  readonly entity: Entity;
  readonly capacity: number;
  private readonly material: ShaderMaterial;
  private readonly mesh: Mesh;
  private readonly center = new Float32Array(3);
  private readonly box = new Float32Array(3);
  private readonly fall = new Float32Array(3);
  private readonly streak = new Float32Array(3);
  private readonly fade = new Float32Array(STREAK_FADE);
  private readonly cabin = new Float32Array(4);
  private readonly cabinSize = new Float32Array(3);
  private readonly color = new Float32Array(3);
  private drawn = -1;

  constructor(app: AppBase, capacity: number) {
    this.capacity = capacity;
    this.material = streakMaterial();
    this.mesh = streakMesh(app.graphicsDevice, capacity);
    const instance = new MeshInstance(this.mesh, this.material);
    // The shader places the drops around the camera, inside the view: never culled.
    instance.cull = false;
    this.entity = new Entity('rain-streaks', app);
    this.entity.addComponent('render', {
      meshInstances: [instance],
      castShadows: false,
      receiveShadows: false,
    });
    const size = STREAK_REACH_METERS * 2;
    this.box.set([size, size, size]);
    this.material.setParameter('uBox', this.box);
    this.material.setParameter('uFade', this.fade);
    this.entity.enabled = false;
  }

  /**
   * Draws `params.count` streaks this frame around `center`, falling with `params` and
   * stretched along `streak` (`streakVector`), colored `color` (linear), outside `cabin`.
   */
  update(
    params: Readonly<RainParams>,
    time: number,
    center: Readonly<Vec3Like>,
    streak: Readonly<Vec3Like>,
    cabin: Readonly<CabinBox>,
    color: Readonly<[number, number, number]>,
  ): void {
    const count = Math.min(this.capacity, Math.max(0, Math.round(params.count)));
    this.entity.enabled = count > 0 && params.alpha > 0;
    if (!this.entity.enabled) return;
    if (count !== this.drawn) {
      this.drawn = count;
      const primitive = this.mesh.primitive[0];
      if (primitive !== undefined) primitive.count = count * 6;
    }
    put(this.center, center.x, center.y, center.z);
    this.entity.setPosition(center.x, center.y, center.z);
    put(this.fall, params.windX, -params.fallSpeed, params.windZ);
    put(this.streak, streak.x, streak.y, streak.z);
    put(this.cabin, cabin.x, cabin.y, cabin.z, cabin.heading);
    put(this.cabinSize, cabin.halfWidth, cabin.height, cabin.halfLength);
    put(this.color, color[0], color[1], color[2]);
    const { material } = this;
    material.setParameter('uCenter', this.center);
    material.setParameter('uFall', this.fall);
    material.setParameter('uStreak', this.streak);
    material.setParameter('uTime', time);
    material.setParameter('uWidth', params.widthPx);
    material.setParameter('uAlpha', params.alpha);
    material.setParameter('uCabin', this.cabin);
    material.setParameter('uCabinSize', this.cabinSize);
    material.setParameter('uColor', this.color);
  }

  destroy(): void {
    this.entity.destroy();
    this.material.destroy();
  }
}
