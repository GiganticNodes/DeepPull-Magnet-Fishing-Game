import { useParent } from '@playcanvas/react/hooks';
import {
  CULLFACE_NONE,
  Color,
  Mat4,
  Mesh,
  Quat,
  StandardMaterial,
  Vec3,
  type AppBase,
  type GraphicsDevice,
  type Texture,
} from 'playcanvas';
import { useLayoutEffect, useRef } from 'react';

import { useEngine, useFrame } from '../../engine/host/engine-context.ts';
import { quatFromEuler } from '../../engine/math/euler.ts';
import { InstanceBatch } from '../../engine/scene/instance-batch.ts';
import { featherBurst } from '../../systems/wildlife/feathers.ts';
import { spriteTexture } from '../sky/particle-textures.ts';

/**
 * The feathers of a bird a vehicle hit (`systems/wildlife/feathers.ts`): a few small, soft
 * feathers that flutter down, rest a moment on the ground, and fade. One instanced batch, one
 * draw call while any feather is out, none otherwise; nothing is allocated per frame.
 */

/** The feather's colour: a warm off-white, close to the chicken's and the duck's light down. */
const FEATHER_COLOR = '#ece5d6';

/** A feather sprite: a narrow vane with a quill, soft at its tip. */
function featherTexture(device: GraphicsDevice): Texture {
  return spriteTexture(device, 'animal-feather', 64, (context, size) => {
    const c = size / 2;
    const gradient = context.createLinearGradient(c, size * 0.95, c, size * 0.05);
    gradient.addColorStop(0, 'rgba(205,200,190,1)');
    gradient.addColorStop(1, 'rgba(255,255,255,1)');
    context.fillStyle = gradient;
    context.beginPath();
    context.moveTo(c, size * 0.03);
    context.bezierCurveTo(size * 0.78, size * 0.25, size * 0.72, size * 0.7, c, size * 0.86);
    context.bezierCurveTo(size * 0.28, size * 0.7, size * 0.22, size * 0.25, c, size * 0.03);
    context.fill();
    context.strokeStyle = 'rgba(170,165,155,1)';
    context.lineWidth = size * 0.03;
    context.beginPath();
    context.moveTo(c, size * 0.08);
    context.lineTo(c, size * 0.97);
    context.stroke();
  });
}

interface Feathers {
  readonly mesh: Mesh;
  readonly material: StandardMaterial;
  readonly batch: InstanceBatch;
}

function buildFeathers(app: AppBase): Feathers {
  const device = app.graphicsDevice;
  const mesh = new Mesh(device);
  mesh.setPositions([-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5]);
  mesh.setNormals([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]);
  mesh.setUvs(0, [0, 0, 1, 0, 1, 1, 0, 1]);
  mesh.setIndices([0, 2, 1, 0, 3, 2]);
  mesh.update();
  mesh.incRefCount();
  const texture = featherTexture(device);
  const material = new StandardMaterial();
  material.name = 'animal-feather';
  material.diffuse = new Color().fromString(FEATHER_COLOR);
  material.diffuseMap = texture;
  material.opacityMap = texture;
  material.opacityMapChannel = 'a';
  material.alphaTest = 0.5;
  material.cull = CULLFACE_NONE;
  material.twoSidedLighting = true;
  material.useMetalness = true;
  material.metalness = 0;
  material.gloss = 0.2;
  material.update();
  const batch = InstanceBatch.of(app, mesh, material, {
    name: 'animal-feathers',
    cast: false,
    receive: true,
    cull: true,
    capacity: 16,
  });
  return { mesh, material, batch };
}

function disposeFeathers(feathers: Feathers): void {
  feathers.batch.dispose();
  feathers.material.destroy();
  feathers.mesh.decRefCount();
  if (feathers.mesh.refCount < 1) feathers.mesh.destroy();
}

// Scratch of the frame loop: one puff rig exists.
const POSITION = new Vec3();
const TURN = new Quat();
const SIZE = new Vec3();
const MATRIX = new Mat4();

/** The feathers' frame. Mounted once, beside the animals. */
export function FeatherPuff() {
  const { app } = useEngine();
  const parent = useParent();
  const built = useRef<Feathers | undefined>(undefined);
  const drawn = useRef(false);

  // Built in an effect, so StrictMode's second mount builds a fresh batch.
  useLayoutEffect(() => {
    const feathers = buildFeathers(app);
    parent.addChild(feathers.batch.entity);
    built.current = feathers;
    return () => {
      built.current = undefined;
      disposeFeathers(feathers);
    };
  }, [app, parent]);

  useFrame((_, delta) => {
    const feathers = built.current;
    if (feathers === undefined) return;
    const alive = featherBurst.alive > 0;
    // Nothing out and nothing drawn last frame: no work at all.
    if (!alive && !drawn.current) return;
    featherBurst.step(Math.min(Math.max(delta, 0), 0.1));
    feathers.batch.begin();
    for (const feather of featherBurst.leaves) {
      if (!feather.alive) continue;
      const scale = featherBurst.scaleOf(feather);
      if (scale <= 0) continue;
      MATRIX.setTRS(
        POSITION.set(feather.x, feather.y, feather.z),
        quatFromEuler(TURN, feather.pitch, feather.yaw, feather.roll, 'YXZ'),
        SIZE.set(scale * 0.7, scale, scale * 1.5),
      );
      feathers.batch.pushMatrix(MATRIX);
    }
    feathers.batch.end();
    drawn.current = alive;
  });

  return null;
}
