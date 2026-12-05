import {
  BLEND_ADDITIVE,
  CULLFACE_BACK,
  Color,
  Mat4,
  StandardMaterial,
  type AppBase,
  type GraphicsDevice,
  type Mesh,
} from 'playcanvas';

import { meshFromArrays } from '../../engine/scene/mesh-data.ts';
import { InstanceBatch } from '../../engine/scene/instance-batch.ts';

/**
 * The lamps of the ambient cars (presentation only): a soft glow on each headlamp and tail lamp,
 * turned to the camera and seen from the side the lamp faces, and a pool of light on the road in
 * front of each car. All additive, unlit, and fogged, in three instanced draw calls for every
 * car: no real lights (ADR 0003 keeps those for the street lamps). The glow follows the sky's
 * lamp glow, so cars switch their lights on at dusk with the street lamps; brake lamps glow in
 * daylight too.
 */

/** Rim vertices of a glow disc. */
const DISC_SIDES = 14;

/**
 * A disc of radius 1, bright in the middle and black at the rim, in the XY or the XZ plane, two
 * sided.
 */
export function discMesh(device: GraphicsDevice, flat: boolean): Mesh {
  const positions = new Float32Array((DISC_SIDES + 1) * 3);
  const colors = new Float32Array((DISC_SIDES + 1) * 3);
  colors.set([1, 1, 1], 0);
  for (let side = 0; side < DISC_SIDES; side += 1) {
    const angle = (side / DISC_SIDES) * Math.PI * 2;
    const a = Math.cos(angle);
    const b = Math.sin(angle);
    const at = (side + 1) * 3;
    positions[at] = a;
    positions[at + 1] = flat ? 0 : b;
    positions[at + 2] = flat ? b : 0;
  }
  // Both windings: the disc shows from either side with back faces culled (see `glowMaterial`).
  const indices = new Uint16Array(DISC_SIDES * 6);
  for (let side = 0; side < DISC_SIDES; side += 1) {
    const next = ((side + 1) % DISC_SIDES) + 1;
    indices.set([0, side + 1, next, 0, next, side + 1], side * 6);
  }
  return meshFromArrays(device, { positions, colors, indices });
}

/**
 * An additive, unlit glow. Its opacity stays under `SOLID_ALPHA` and it culls back faces, so
 * `blendPasses` draws it as it is (no solid cutout pass, no cloned face passes that would miss
 * the intensity set each frame).
 */
export function glowMaterial(color: string): StandardMaterial {
  const material = new StandardMaterial();
  material.name = 'traffic-lamp-glow';
  material.diffuse = new Color(0, 0, 0);
  material.emissive = new Color().fromString(color);
  material.emissiveVertexColor = true;
  material.emissiveIntensity = 0;
  material.useLighting = false;
  material.useSkybox = false;
  material.blendType = BLEND_ADDITIVE;
  material.opacity = 0.9;
  material.depthWrite = false;
  material.cull = CULLFACE_BACK;
  material.update();
  return material;
}

/** Warm halogen headlamps, red tail lamps, and the faint warm pool they cast. */
const HEAD_COLOR = '#ffe6b8';
const TAIL_COLOR = '#ff2a12';
const POOL_COLOR = '#ffdca0';

/** Glow of the lamps at full night, and of a brake lamp in daylight. */
export const HEAD_GLOW = 1.6;
export const TAIL_GLOW = 1.2;
export const POOL_GLOW = 0.32;
export const BRAKE_DAY_GLOW = 0.9;

/** Radius of a headlamp's glow and a tail lamp's, in meters. */
const HEAD_RADIUS = 0.32;
const TAIL_RADIUS = 0.2;
/** How far toward the camera a glow is drawn from its lamp, in meters. */
const GLOW_LIFT = 0.15;
/** A braking car's tail lamps glow this much larger. */
const BRAKE_GROWTH = 1.5;
/** The pool of light: half its width and length, and how far ahead of the bumper it lies. */
const POOL_HALF_WIDTH = 2.2;
const POOL_HALF_LENGTH = 6.5;
const POOL_AHEAD = 5.5;

// Scratch of the frame loop.
const MATRIX = new Mat4();

/** One lamp to draw this frame. */
export interface LampFrame {
  /** The lamp's place in the world. */
  x: number;
  y: number;
  z: number;
  /** The way the lamp shines: the car's forward for a headlamp, its back for a tail lamp. */
  dirX: number;
  dirZ: number;
}

/** The three batches of the lamps of every car. */
export class CarLights {
  private readonly heads: InstanceBatch;
  private readonly tails: InstanceBatch;
  private readonly pools: InstanceBatch;
  private readonly headMaterial: StandardMaterial;
  private readonly tailMaterial: StandardMaterial;
  private readonly poolMaterial: StandardMaterial;
  private readonly billboard: Mesh;
  private readonly flat: Mesh;

  constructor(app: AppBase, capacity: number) {
    const device = app.graphicsDevice;
    this.billboard = discMesh(device, false);
    this.flat = discMesh(device, true);
    this.headMaterial = glowMaterial(HEAD_COLOR);
    this.tailMaterial = glowMaterial(TAIL_COLOR);
    this.poolMaterial = glowMaterial(POOL_COLOR);
    const options = { cast: false, receive: false, cull: true } as const;
    this.heads = InstanceBatch.of(app, this.billboard, this.headMaterial, {
      ...options,
      name: 'traffic-headlamps',
      capacity: capacity * 2,
    });
    this.tails = InstanceBatch.of(app, this.billboard, this.tailMaterial, {
      ...options,
      name: 'traffic-tail-lamps',
      capacity: capacity * 2,
    });
    this.pools = InstanceBatch.of(app, this.flat, this.poolMaterial, {
      ...options,
      name: 'traffic-light-pools',
      capacity,
    });
  }

  /** The entities to hang under the scene. */
  get entities() {
    return [this.heads.entity, this.tails.entity, this.pools.entity];
  }

  /**
   * Sets the strength of the lamps: `night` from 0 (day) to 1 (full night), as the street lamps
   * glow. Brake lamps glow in daylight as well.
   */
  setNight(night: number): void {
    setIntensity(this.headMaterial, HEAD_GLOW * night);
    setIntensity(this.tailMaterial, Math.max(TAIL_GLOW * night, BRAKE_DAY_GLOW));
    setIntensity(this.poolMaterial, POOL_GLOW * night);
  }

  begin(): void {
    this.heads.begin();
    this.tails.begin();
    this.pools.begin();
  }

  /**
   * Adds one lamp, turned to the camera at (`cx`, `cy`, `cz`), its size by how much it faces the
   * camera; `tail` lamps glow red, larger while `braking`, and only while lit or braking.
   */
  lamp(
    lamp: LampFrame,
    cx: number,
    cy: number,
    cz: number,
    tail: boolean,
    lit: boolean,
    braking: boolean,
  ): void {
    if (!lit && !(tail && braking)) return;
    let fx = cx - lamp.x;
    let fy = cy - lamp.y;
    let fz = cz - lamp.z;
    const distance = Math.hypot(fx, fy, fz);
    if (distance < 1e-3) return;
    fx /= distance;
    fy /= distance;
    fz /= distance;
    const facing = fx * lamp.dirX + fz * lamp.dirZ;
    const share = Math.min(1, Math.max(0, (facing + 0.15) / 0.55));
    if (share <= 0) return;
    const size = (tail ? TAIL_RADIUS * (braking ? BRAKE_GROWTH : 1) : HEAD_RADIUS) * share;
    // A basis turned to the camera: right = up x forward, up = forward x right.
    let rx = fz;
    let rz = -fx;
    const length = Math.hypot(rx, rz) || 1;
    rx /= length;
    rz /= length;
    const ux = -fy * rz;
    const uy = fz * rx - fx * rz;
    const uz = fy * rx;
    const data = MATRIX.data;
    data[0] = rx * size;
    data[1] = 0;
    data[2] = rz * size;
    data[3] = 0;
    data[4] = ux * size;
    data[5] = uy * size;
    data[6] = uz * size;
    data[7] = 0;
    data[8] = fx * size;
    data[9] = fy * size;
    data[10] = fz * size;
    data[11] = 0;
    // Toward the camera, so the glow sits in front of the lamp's glass and the body around it.
    data[12] = lamp.x + fx * GLOW_LIFT;
    data[13] = lamp.y + fy * GLOW_LIFT;
    data[14] = lamp.z + fz * GLOW_LIFT;
    data[15] = 1;
    (tail ? this.tails : this.heads).pushMatrix(MATRIX);
  }

  /** Adds the pool of light in front of a car whose front bumper is at (`x`, `y`, `z`). */
  pool(x: number, y: number, z: number, heading: number): void {
    const ahead = POOL_AHEAD;
    this.pools.push(
      x + Math.sin(heading) * ahead,
      y + 0.06,
      z + Math.cos(heading) * ahead,
      heading,
      POOL_HALF_WIDTH,
      1,
      POOL_HALF_LENGTH,
    );
  }

  end(): void {
    this.heads.end();
    this.tails.end();
    this.pools.end();
  }

  dispose(): void {
    this.heads.dispose();
    this.tails.dispose();
    this.pools.dispose();
    this.billboard.destroy();
    this.flat.destroy();
    this.headMaterial.destroy();
    this.tailMaterial.destroy();
    this.poolMaterial.destroy();
  }
}

function setIntensity(material: StandardMaterial, intensity: number): void {
  const rounded = Math.round(intensity * 50) / 50;
  if (material.emissiveIntensity === rounded) return;
  material.emissiveIntensity = rounded;
  material.update();
}
