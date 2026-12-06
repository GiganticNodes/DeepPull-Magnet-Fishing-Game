import {
  Color,
  Entity,
  Mat4,
  MeshInstance,
  SEMANTIC_POSITION,
  StandardMaterial,
  Vec3,
  type AppBase,
  type GraphNode,
  type Material,
  type Mesh,
  type RenderComponent,
} from 'playcanvas';

import { floatStream, levelOf } from '../../assets/model-levels.ts';
import { quatFromEuler } from '../../engine/math/euler.ts';
import { InstanceBatch } from '../../engine/scene/instance-batch.ts';
import {
  BRAKE_LENS,
  beamShare,
  lensGlow,
  lensPair,
  type LampLevels,
  type Lens,
} from '../../systems/driving/vehicle-lights.ts';
import { discMesh, glowMaterial } from '../traffic/car-lights.ts';

/**
 * The lamps of the player's vehicle on its loaded model (presentation only): the lenses of the
 * model's lamp nodes glow (`lamp_head`, `lamp_tail`, `lamp_reverse`, one node per kind with both
 * lenses, from `_pipeline/vehicle_lamps.py`), a soft glow sprite sits on each lit lens, two real
 * spot lights throw the headlamp beams down the road (a faint pool of light on the road stands
 * in where the preset's light budget, `scenes/sky/light-budget.ts`, allows no beams), and a red pool lies behind the vehicle while the tail lamps glow
 * in the dark. No shadows. The levels come from `systems/driving/vehicle-lights.ts`.
 */

/** The lamp nodes of a drivable vehicle model, as the asset scripts name them. */
export const LAMP_NODES = ['lamp_head', 'lamp_tail', 'lamp_reverse'] as const;
export type LampNode = (typeof LAMP_NODES)[number];

/** Lens colors: warm halogen white, red, and the cold white of a reverse bulb. */
const HEAD_COLOR = '#fff0d2';
const TAIL_COLOR = '#ff1206';
const REVERSE_COLOR = '#f2f5ff';

/**
 * The glow sprites: their color, their radius per meter of lens size, their strength per unit of
 * lens glow (a lit headlamp's sprite glows at 1.6, as a traffic car's), and the share of it left
 * in daylight, where an additive glow would only wash the body out.
 */
const HEAD_GLOW = { color: '#ffe8bf', size: 1.6, strength: 0.4, darkShare: 0.25 } as const;
const TAIL_GLOW = { color: '#ff2a12', size: 1.7, strength: 0.5, darkShare: 0.35 } as const;
const REVERSE_GLOW = { color: '#f2f4ff', size: 1.9, strength: 0.35, darkShare: 0.3 } as const;
/** The sprite of a lamp never gets smaller or larger than this radius, in meters. */
const GLOW_MIN = 0.12;
const GLOW_MAX = 0.42;
/** How far in front of its glass a glow is drawn, toward the camera, in meters. */
const GLOW_LIFT = 0.06;

/** The beams: warm white, how bright, how far, how wide, and how far they dip, in degrees. */
const BEAM_COLOR = '#ffe7c4';
const BEAM_INTENSITY = 3.2;
const BEAM_RANGE = 38;
const BEAM_INNER_DEGREES = 16;
const BEAM_OUTER_DEGREES = 34;
const BEAM_DIP_DEGREES = 4.5;

/** The pools of light on the road: ahead (only without beams) and the red one behind. */
const FRONT_POOL = { color: '#ffdca0', strength: 0.34, ahead: 6.5, halfWidth: 2.6, halfLength: 7 };
const REAR_POOL = {
  color: '#ff2008',
  strength: 0.1,
  ahead: -0.9,
  halfWidth: 1.1,
  halfLength: 1.2,
};
/** The pools lie this far above the ground under the wheels. */
const POOL_LIFT = 0.04;

// Scratch values of the frame loop.
const MATRIX = new Mat4();
const POINT = new Vec3();
const FACING = new Vec3();
const CAMERA = new Vec3();

/** The lens materials of one lamp node: each source material once, cloned to glow. */
interface LensMaterials {
  readonly materials: StandardMaterial[];
  readonly lenses: readonly Lens[];
}

/** The world point of a point in the model's frame. */
function worldPoint(root: GraphNode, x: number, y: number, z: number, out: Vec3): Vec3 {
  out.set(x, y, z);
  return root.getWorldTransform().transformPoint(out, out);
}

/** The render components of a node and of every node under it. */
function renders(node: GraphNode): RenderComponent[] {
  const found: RenderComponent[] = [];
  node.forEach((child) => {
    if (child instanceof Entity && child.render !== undefined) found.push(child.render);
  });
  return found;
}

/**
 * Gives every mesh instance under a lamp node a glowing copy of its material, and finds its
 * lenses from the finest level's vertices in the frame of `root`.
 */
function lensMaterials(
  root: GraphNode,
  node: GraphNode,
  color: string,
  facing: 1 | -1,
): LensMaterials {
  const clones = new Map<Material, StandardMaterial>();
  const positions: number[] = [];
  const inverse = new Mat4().copy(root.getWorldTransform()).invert();
  const relative = new Mat4();
  const emissive = new Color().fromString(color);
  for (const render of renders(node)) {
    const finest = (levelOf(render.entity) ?? 0) === 0;
    relative.mul2(inverse, render.entity.getWorldTransform());
    for (const instance of render.meshInstances) {
      const source = instance.material;
      if (source instanceof StandardMaterial) {
        let clone = clones.get(source);
        if (clone === undefined) {
          clone = source.clone();
          clone.name = `${source.name}-${node.name}`;
          clone.emissive = emissive;
          clone.emissiveIntensity = 0;
          clone.update();
          clones.set(source, clone);
        }
        instance.material = clone;
      }
      if (finest && instance.mesh !== null) collect(instance.mesh, relative, positions);
    }
  }
  return { materials: [...clones.values()], lenses: lensPair(positions, facing) };
}

/** Adds the vertex positions of a mesh, moved by `matrix`, to `out`. */
function collect(mesh: Mesh, matrix: Mat4, out: number[]): void {
  const stream = floatStream(mesh, SEMANTIC_POSITION);
  if (stream === undefined) return;
  const { data, components } = stream;
  for (let at = 0; at + 2 < data.length; at += components) {
    POINT.set(data[at] ?? 0, data[at + 1] ?? 0, data[at + 2] ?? 0);
    matrix.transformPoint(POINT, POINT);
    out.push(POINT.x, POINT.y, POINT.z);
  }
}

function setIntensity(material: StandardMaterial, intensity: number): void {
  const rounded = Math.round(intensity * 50) / 50;
  if (material.emissiveIntensity === rounded) return;
  material.emissiveIntensity = rounded;
  material.update();
}

/** The lamps of one kind: the lens materials, the glow sprites of its lenses, and their look. */
interface LampKind {
  readonly lens: LensMaterials;
  /** One camera-facing disc per lit lens, in one draw call, in world space. */
  readonly sprites: InstanceBatch;
  readonly glow: StandardMaterial;
  readonly look: { readonly size: number; readonly strength: number; readonly darkShare: number };
  /** +1 for lamps that shine forward, -1 backward. */
  readonly facing: 1 | -1;
}

/** A flat pool of light on the road under the model's root. */
class Pool {
  readonly entity: Entity;
  readonly material: StandardMaterial;

  constructor(
    app: AppBase,
    mesh: Mesh,
    color: string,
    name: string,
    place: { ahead: number; halfWidth: number; halfLength: number },
  ) {
    this.material = glowMaterial(color);
    this.material.name = name;
    this.material.update();
    this.entity = new Entity(name, app);
    this.entity.addComponent('render', {
      meshInstances: [new MeshInstance(mesh, this.material)],
      castShadows: false,
      receiveShadows: false,
    });
    this.entity.setLocalPosition(0, POOL_LIFT, place.ahead);
    this.entity.setLocalScale(place.halfWidth, 1, place.halfLength);
    this.entity.enabled = false;
  }
}

/** The lamps of a placed vehicle model. */
export class VehicleLamps {
  private readonly root: Entity;
  private readonly kinds: Readonly<Record<LampNode, LampKind>>;
  private readonly beams: readonly Entity[];
  private readonly frontPool: Pool;
  private readonly rearPool: Pool;
  private readonly billboard: Mesh;
  private readonly flat: Mesh;

  private constructor(app: AppBase, root: Entity, nodes: Readonly<Record<LampNode, GraphNode>>) {
    this.root = root;
    const device = app.graphicsDevice;
    this.billboard = discMesh(device, false);
    this.flat = discMesh(device, true);
    // The meshes are shared by several mesh instances: each holds a reference.
    this.billboard.incRefCount();
    this.flat.incRefCount();
    const kind = (
      name: LampNode,
      lensColor: string,
      look: { color: string; size: number; strength: number; darkShare: number },
      facing: 1 | -1,
    ): LampKind => {
      const lens = lensMaterials(root, nodes[name], lensColor, facing);
      const glow = glowMaterial(look.color);
      glow.name = `vehicle-${name}-glow`;
      glow.update();
      const sprites = InstanceBatch.of(app, this.billboard, glow, {
        name: `vehicle-${name}-glow`,
        cast: false,
        receive: false,
        cull: true,
        capacity: 2,
      });
      app.root.addChild(sprites.entity);
      return { lens, sprites, glow, look, facing };
    };
    this.kinds = {
      lamp_head: kind('lamp_head', HEAD_COLOR, HEAD_GLOW, 1),
      lamp_tail: kind('lamp_tail', TAIL_COLOR, TAIL_GLOW, -1),
      lamp_reverse: kind('lamp_reverse', REVERSE_COLOR, REVERSE_GLOW, -1),
    };
    const beamColor = new Color().fromString(BEAM_COLOR);
    this.beams = this.kinds.lamp_head.lens.lenses.map((lens, index) => {
      const beam = new Entity(`vehicle-headlamp-beam-${index}`, app);
      beam.addComponent('light', {
        type: 'spot',
        color: beamColor,
        intensity: 0,
        range: BEAM_RANGE,
        innerConeAngle: BEAM_INNER_DEGREES,
        outerConeAngle: BEAM_OUTER_DEGREES,
        castShadows: false,
      });
      beam.setLocalPosition(lens.x, lens.y, lens.z + 0.05);
      // A spot light shines down its local -Y: turned to the vehicle's forward (+Z), dipped.
      const rotation = quatFromEuler(
        { x: 0, y: 0, z: 0, w: 1 },
        ((BEAM_DIP_DEGREES - 90) * Math.PI) / 180,
        0,
        0,
        'YXZ',
      );
      beam.setLocalRotation(rotation.x, rotation.y, rotation.z, rotation.w);
      beam.enabled = false;
      root.addChild(beam);
      return beam;
    });
    this.frontPool = new Pool(app, this.flat, FRONT_POOL.color, 'vehicle-front-pool', {
      ...FRONT_POOL,
      ahead: this.front() + FRONT_POOL.ahead,
    });
    this.rearPool = new Pool(app, this.flat, REAR_POOL.color, 'vehicle-rear-pool', {
      ...REAR_POOL,
      ahead: this.back() + REAR_POOL.ahead,
    });
    root.addChild(this.frontPool.entity);
    root.addChild(this.rearPool.entity);
  }

  /**
   * The lamps of a placed model, or undefined when the model has no lamp nodes (the tow truck,
   * an older file): every vehicle the player drives has all three.
   */
  static find(app: AppBase, root: Entity): VehicleLamps | undefined {
    const found: Partial<Record<LampNode, GraphNode>> = {};
    for (const name of LAMP_NODES) {
      const node = root.findByName(name);
      if (node === null) return undefined;
      found[name] = node;
    }
    return new VehicleLamps(app, root, found as Record<LampNode, GraphNode>);
  }

  /** The front of the headlamps' glass, in the model's frame. */
  private front(): number {
    return Math.max(0, ...this.kinds.lamp_head.lens.lenses.map((lens) => lens.z));
  }

  /** The back of the tail lamps' glass, in the model's frame. */
  private back(): number {
    return Math.min(0, ...this.kinds.lamp_tail.lens.lenses.map((lens) => lens.z));
  }

  /**
   * Shows the lamps at `levels`, with `dark` (0 by day to 1 at night, `ambientDarkness`) for the
   * glows, the pools, and the beams (`beamShare`: no real light and no road pool by day, a beam
   * that fades in at dusk), `beams` false where the light budget allows no real beams, and the
   * camera's world position.
   */
  update(levels: Readonly<LampLevels>, dark: number, beams: boolean, camera: Vec3): void {
    const glow = lensGlow(levels);
    const shade = Math.min(1, Math.max(0, dark));
    CAMERA.copy(camera);
    this.show('lamp_head', glow.head, shade);
    this.show('lamp_tail', glow.tail, shade);
    this.show('lamp_reverse', glow.reverse, shade);
    const reach = levels.head * beamShare(shade);
    const beam = BEAM_INTENSITY * reach;
    for (const light of this.beams) {
      light.enabled = beams && beam > 0.01;
      if (light.light !== undefined) light.light.intensity = beam;
    }
    setIntensity(this.frontPool.material, beams ? 0 : FRONT_POOL.strength * reach);
    this.frontPool.entity.enabled = !beams && reach > 0.01;
    const rear = REAR_POOL.strength * shade * (glow.tail / BRAKE_LENS);
    setIntensity(this.rearPool.material, rear);
    this.rearPool.entity.enabled = rear > 0.01;
  }

  /** The lenses and the glow sprites of one kind at `intensity` (emissive units). */
  private show(name: LampNode, intensity: number, shade: number): void {
    const kind = this.kinds[name];
    for (const material of kind.lens.materials) setIntensity(material, intensity);
    const strength =
      kind.look.strength * intensity * (kind.look.darkShare + (1 - kind.look.darkShare) * shade);
    setIntensity(kind.glow, strength);
    kind.sprites.begin();
    if (strength > 0.01) {
      this.root.getWorldTransform().getZ(FACING).normalize().mulScalar(kind.facing);
      for (const lens of kind.lens.lenses) {
        const size = Math.min(
          GLOW_MAX,
          Math.max(GLOW_MIN, Math.max(lens.halfWidth, lens.halfHeight) * kind.look.size),
        );
        const at = worldPoint(this.root, lens.x, lens.y, lens.z, POINT);
        if (billboard(MATRIX, at, FACING, CAMERA, size)) kind.sprites.pushMatrix(MATRIX);
      }
    }
    kind.sprites.end();
  }

  dispose(): void {
    for (const kind of Object.values(this.kinds)) {
      kind.sprites.dispose();
      kind.glow.destroy();
      for (const material of kind.lens.materials) material.destroy();
    }
    for (const beam of this.beams) beam.destroy();
    this.frontPool.entity.destroy();
    this.rearPool.entity.destroy();
    this.frontPool.material.destroy();
    this.rearPool.material.destroy();
    this.billboard.decRefCount();
    this.flat.decRefCount();
    if (this.billboard.refCount === 0) this.billboard.destroy();
    if (this.flat.refCount === 0) this.flat.destroy();
  }
}

/**
 * Writes into `out` a glow disc at `at` turned to the camera, sized by how squarely the lamp
 * (shining along `facing`) faces the camera; false when it faces away and shows nothing.
 */
function billboard(out: Mat4, at: Vec3, facing: Vec3, camera: Vec3, size: number): boolean {
  let fx = camera.x - at.x;
  let fy = camera.y - at.y;
  let fz = camera.z - at.z;
  const distance = Math.hypot(fx, fy, fz);
  if (distance < 1e-3) return false;
  fx /= distance;
  fy /= distance;
  fz /= distance;
  const toward = fx * facing.x + fy * facing.y + fz * facing.z;
  const share = Math.min(1, Math.max(0, (toward + 0.1) / 0.5));
  if (share <= 0) return false;
  const scale = size * share;
  // A basis turned to the camera: right = up x forward, up = forward x right.
  let rx = fz;
  let rz = -fx;
  const length = Math.hypot(rx, rz) || 1;
  rx /= length;
  rz /= length;
  const ux = -fy * rz;
  const uy = fz * rx - fx * rz;
  const uz = fy * rx;
  const data = out.data;
  data[0] = rx * scale;
  data[1] = 0;
  data[2] = rz * scale;
  data[3] = 0;
  data[4] = ux * scale;
  data[5] = uy * scale;
  data[6] = uz * scale;
  data[7] = 0;
  data[8] = fx * scale;
  data[9] = fy * scale;
  data[10] = fz * scale;
  data[11] = 0;
  // Toward the camera, so the glow sits in front of the glass and the body around it.
  data[12] = at.x + fx * GLOW_LIFT;
  data[13] = at.y + fy * GLOW_LIFT;
  data[14] = at.z + fz * GLOW_LIFT;
  data[15] = 1;
  return true;
}
