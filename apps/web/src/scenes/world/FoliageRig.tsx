import { useParent } from '@playcanvas/react/hooks';
import {
  Color,
  CULLFACE_NONE,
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
import { animalBodies } from '../../entities/animals/animal-bodies.ts';
import { playerState } from '../../entities/player/player-state.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { emitSound } from '../../systems/audio/sound-bus.ts';
import { bushImpactGain } from '../../systems/audio/impact-sounds.ts';
import { vehicleTelemetry } from '../../systems/driving/telemetry.ts';
import { VEHICLE_SPECS } from '../../systems/driving/vehicle-specs.ts';
import { createContact, foliageField } from '../../systems/foliage/foliage-field.ts';
import { FOLIAGE_LOOKS, type FoliageKind } from '../../systems/foliage/foliage-kinds.ts';
import {
  createInteractor,
  FoliagePush,
  MAX_CONTACTS,
  nearestAnimals,
  type Interactor,
} from '../../systems/foliage/foliage-push.ts';
import { vehicleReach, WALKER_RADIUS_METERS } from '../../systems/foliage/foliage-slow.ts';
import {
  burstSize,
  createRustle,
  LeafBurst,
  RUSTLE_MIN_VEHICLE_SPEED,
  RUSTLE_MIN_WALKER_SPEED,
  RUSTLE_VEHICLE_METERS,
  RUSTLE_WALKER_METERS,
  rustleStep,
} from '../../systems/foliage/leaf-burst.ts';
import { useReducedMotion } from '../../systems/use-reduced-motion.ts';
import { spriteTexture } from '../sky/particle-textures.ts';
import { applyFoliageUniforms } from './foliage-bend.ts';

/**
 * The soft plants' side of the world's frame (presentation only, ADR 0003: no React state per
 * frame). Every frame it gathers what pushes through plants near the camera (the player on
 * foot, the vehicle's front and rear, the nearest animals), moves the contacts of the push and
 * their springs (`systems/foliage/foliage-push.ts`), and hands them to every plant's vertex
 * shader (`foliage-bend.ts`) with the breeze. When the player runs or a vehicle drives through
 * a plant, a few leaves flutter off it (`leaf-burst.ts`, one instanced batch per kind) and the
 * `foliage-rustle` sound plays. The slowing of the walk and the vehicle lives in their own
 * steps (`foliage-slow.ts`). Nothing here reads game state beyond public positions.
 */

/** Only plants this close to the camera are pushed: interactors farther away are left out. */
export const INTERACTION_METERS = 30;
/** Animals that push plants at most. */
const MAX_ANIMALS = 3;
/** The player's body as the plants feel it: wider than the capsule, arms and legs swinging. */
const PLAYER_RADIUS_METERS = 0.42;
const PLAYER_HEIGHT_METERS = 1.8;
/** A vehicle's body above its base, as the plants feel it. */
const VEHICLE_HEIGHT_METERS = 1.6;
/** The breeze: its direction (from the west, a little from the south) and its strength. */
const BREEZE = { x: 0.9, z: 0.45, strength: 1 } as const;
const STILL_AIR = { x: 0.9, z: 0.45, strength: 0 } as const;
/** The rustle sound plays at most this often, in seconds. */
const SOUND_GAP_SECONDS = 0.35;

/** Ids of the interactors: stable while they live. */
const PLAYER_ID = 0;
const VEHICLE_ID = 1;
const ANIMAL_ID = 100;

/** A leaf sprite: an oval leaf with a midrib, lighter at its tip, on a clear ground. */
function leafTexture(device: GraphicsDevice): Texture {
  return spriteTexture(device, 'foliage-leaf', 64, (context, size) => {
    const c = size / 2;
    const gradient = context.createLinearGradient(c, size * 0.95, c, size * 0.05);
    gradient.addColorStop(0, 'rgba(178,178,178,1)');
    gradient.addColorStop(1, 'rgba(255,255,255,1)');
    context.fillStyle = gradient;
    context.beginPath();
    context.moveTo(c, size * 0.04);
    context.bezierCurveTo(size * 0.9, size * 0.3, size * 0.82, size * 0.78, c, size * 0.96);
    context.bezierCurveTo(size * 0.18, size * 0.78, size * 0.1, size * 0.3, c, size * 0.04);
    context.fill();
    context.strokeStyle = 'rgba(150,150,150,1)';
    context.lineWidth = size * 0.035;
    context.beginPath();
    context.moveTo(c, size * 0.1);
    context.lineTo(c, size * 0.92);
    context.stroke();
  });
}

/** A flat leaf of 1 by 1 meter in its own XZ plane, facing up, both sides drawn. */
function leafMesh(device: GraphicsDevice): Mesh {
  const mesh = new Mesh(device);
  mesh.setPositions([-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5]);
  mesh.setNormals([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]);
  mesh.setUvs(0, [0, 0, 1, 0, 1, 1, 0, 1]);
  mesh.setIndices([0, 2, 1, 0, 3, 2]);
  mesh.update();
  return mesh;
}

function leafMaterial(device: GraphicsDevice, kind: FoliageKind): StandardMaterial {
  const texture = leafTexture(device);
  const material = new StandardMaterial();
  material.name = `foliage-leaf-${kind}`;
  material.diffuse = new Color().fromString(FOLIAGE_LOOKS[kind].leafColor);
  material.diffuseMap = texture;
  material.opacityMap = texture;
  material.opacityMapChannel = 'a';
  material.alphaTest = 0.5;
  material.cull = CULLFACE_NONE;
  material.twoSidedLighting = true;
  material.useMetalness = true;
  material.metalness = 0;
  material.gloss = 0.25;
  material.update();
  return material;
}

interface Leaves {
  readonly mesh: Mesh;
  readonly batches: Readonly<Record<FoliageKind, InstanceBatch>>;
  readonly materials: readonly StandardMaterial[];
}

function buildLeaves(app: AppBase): Leaves {
  const device = app.graphicsDevice;
  const mesh = leafMesh(device);
  mesh.incRefCount();
  const materials: StandardMaterial[] = [];
  const batch = (kind: FoliageKind) => {
    const material = leafMaterial(device, kind);
    materials.push(material);
    return InstanceBatch.of(app, mesh, material, {
      name: `foliage-leaves-${kind}`,
      cast: false,
      receive: true,
      cull: true,
      capacity: 32,
    });
  };
  return {
    mesh,
    batches: { bush: batch('bush'), reeds: batch('reeds'), grass: batch('grass') },
    materials,
  };
}

function disposeLeaves(leaves: Leaves): void {
  for (const batch of Object.values(leaves.batches)) batch.dispose();
  for (const material of leaves.materials) material.destroy();
  leaves.mesh.decRefCount();
  if (leaves.mesh.refCount < 1) leaves.mesh.destroy();
}

// Scratch values of the frame loop: one rig exists, and nothing here allocates per frame.
const CAMERA = new Vec3();
const POSITION = new Vec3();
const TURN = new Quat();
const SIZE = new Vec3();
const MATRIX = new Mat4();
const CONTACT = createContact();
const ANIMAL_INDICES: number[] = [];
const ANIMAL_DISTANCES: number[] = [];
const KINDS: readonly FoliageKind[] = ['bush', 'reeds', 'grass'];

/** True for a point within reach of the camera this frame (`CAMERA`). */
function nearCamera(x: number, z: number): boolean {
  return Math.hypot(x - CAMERA.x, z - CAMERA.z) <= INTERACTION_METERS;
}

interface RigState {
  readonly push: FoliagePush;
  readonly interactors: Interactor[];
  readonly burst: LeafBurst;
  readonly playerRustle: ReturnType<typeof createRustle>;
  readonly vehicleRustle: ReturnType<typeof createRustle>;
  lastSound: number;
}

function createRigState(): RigState {
  return {
    push: new FoliagePush(),
    interactors: Array.from({ length: MAX_CONTACTS }, createInteractor),
    burst: new LeafBurst(),
    playerRustle: createRustle(),
    vehicleRustle: createRustle(),
    lastSound: -Infinity,
  };
}

/** Sets an interactor; returns the next free index. */
function place(
  list: Interactor[],
  index: number,
  id: number,
  x: number,
  z: number,
  radius: number,
  bottom: number,
  top: number,
  vx: number,
  vz: number,
): number {
  const interactor = list[index];
  if (interactor === undefined) return index;
  interactor.id = id;
  interactor.x = x;
  interactor.z = z;
  interactor.radius = radius;
  interactor.bottom = bottom;
  interactor.top = top;
  interactor.vx = vx;
  interactor.vz = vz;
  interactor.inPlants =
    foliageField.contact(x, bottom, z, radius, CONTACT, top - bottom, 0.5).share > 0;
  return index + 1;
}

/** The plants' frame. Mount it once in the world, under the scene root. */
export function FoliageRig() {
  const { app } = useEngine();
  const parent = useParent();
  const reducedMotion = useReducedMotion();
  const state = useRef<RigState>(createRigState());
  const leaves = useRef<Leaves | undefined>(undefined);

  // Built in an effect, so StrictMode's second mount builds fresh batches.
  useLayoutEffect(() => {
    const built = buildLeaves(app);
    for (const batch of Object.values(built.batches)) parent.addChild(batch.entity);
    leaves.current = built;
    return () => {
      leaves.current = undefined;
      disposeLeaves(built);
    };
  }, [app, parent]);

  useFrame(({ camera, elapsed }, delta) => {
    const rig = state.current;
    const dt = Math.min(Math.max(delta, 0), 0.1);
    CAMERA.copy(camera.getPosition());
    const list = rig.interactors;
    let count = 0;

    // The player on foot.
    const player = playerState;
    let playerIn = false;
    if (player.onFoot && nearCamera(player.x, player.z)) {
      const sin = Math.sin(player.heading);
      const cos = Math.cos(player.heading);
      count = place(
        list,
        count,
        PLAYER_ID,
        player.x,
        player.z,
        PLAYER_RADIUS_METERS,
        player.y,
        player.y + PLAYER_HEIGHT_METERS,
        sin * player.speed,
        cos * player.speed,
      );
      playerIn = list[count - 1]?.inPlants ?? false;
    }

    // The vehicle: two or three circles along its length.
    const vehicle = vehicleTelemetry;
    let vehicleIn = false;
    if (vehicle.present && nearCamera(vehicle.x, vehicle.z)) {
      const spec = VEHICLE_SPECS[useWorldStore.getState().vehicleClass];
      const sin = Math.sin(vehicle.heading);
      const cos = Math.cos(vehicle.heading);
      const circles = Math.min(3, Math.max(2, Math.round(spec.length / spec.width)));
      const span = Math.max(0, spec.length / 2 - spec.width / 2);
      const radius = spec.width * 0.55;
      for (let index = 0; index < circles; index += 1) {
        const along = circles === 1 ? 0 : -span + (2 * span * index) / (circles - 1);
        count = place(
          list,
          count,
          VEHICLE_ID + index,
          vehicle.x + sin * along,
          vehicle.z + cos * along,
          radius,
          vehicle.y,
          vehicle.y + VEHICLE_HEIGHT_METERS,
          sin * vehicle.speed,
          cos * vehicle.speed,
        );
        vehicleIn ||= list[count - 1]?.inPlants ?? false;
      }
    }

    // The nearest animals: their height is not known here, so they reach every plant.
    const bodies = animalBodies();
    const found = nearestAnimals(
      bodies,
      CAMERA.x,
      CAMERA.z,
      INTERACTION_METERS,
      MAX_ANIMALS,
      ANIMAL_INDICES,
      ANIMAL_DISTANCES,
    );
    for (let index = 0; index < found; index += 1) {
      const slot = ANIMAL_INDICES[index] ?? -1;
      const body = bodies[slot];
      if (body === undefined) continue;
      count = place(
        list,
        count,
        ANIMAL_ID + slot,
        body.x,
        body.z,
        body.radius + body.halfLength * 0.5,
        -1e4,
        1e4,
        0,
        0,
      );
    }

    rig.push.update(dt, list, count);
    applyFoliageUniforms(app.graphicsDevice, rig.push, reducedMotion ? STILL_AIR : BREEZE, elapsed);

    // Leaves off the plants the player runs or the vehicle drives through, and their rustle.
    let rustled = false;
    if (
      rustleStep(
        rig.playerRustle,
        player.x,
        player.z,
        playerIn,
        player.speed,
        RUSTLE_MIN_WALKER_SPEED,
        RUSTLE_WALKER_METERS,
      )
    ) {
      foliageField.contact(player.x, player.y, player.z, WALKER_RADIUS_METERS, CONTACT);
      if (CONTACT.kind !== undefined) {
        rig.burst.emit(
          {
            kind: CONTACT.kind,
            x: player.x,
            z: player.z,
            base: CONTACT.y,
            height: CONTACT.height,
            vx: Math.sin(player.heading) * player.speed,
            vz: Math.cos(player.heading) * player.speed,
          },
          burstSize(CONTACT.kind, player.speed),
        );
        rustled = true;
      }
    }
    const speed = Math.abs(vehicle.speed);
    let pushedThrough = 0;
    if (
      rustleStep(
        rig.vehicleRustle,
        vehicle.x,
        vehicle.z,
        vehicleIn,
        speed,
        RUSTLE_MIN_VEHICLE_SPEED,
        RUSTLE_VEHICLE_METERS,
      )
    ) {
      const spec = VEHICLE_SPECS[useWorldStore.getState().vehicleClass];
      foliageField.contact(
        vehicle.x,
        vehicle.y,
        vehicle.z,
        vehicleReach(spec.width, spec.length),
        CONTACT,
      );
      if (CONTACT.kind !== undefined) {
        rig.burst.emit(
          {
            kind: CONTACT.kind,
            x: CONTACT.x,
            z: CONTACT.z,
            base: CONTACT.y,
            height: CONTACT.height,
            vx: Math.sin(vehicle.heading) * vehicle.speed,
            vz: Math.cos(vehicle.heading) * vehicle.speed,
          },
          burstSize(CONTACT.kind, speed),
        );
        rustled = true;
        pushedThrough = Math.max(pushedThrough, speed);
      }
    }
    if (rustled && elapsed - rig.lastSound >= SOUND_GAP_SECONDS) {
      rig.lastSound = elapsed;
      // A vehicle pushing through at speed thrashes the branches; a walker rustles them.
      const thrash = bushImpactGain(pushedThrough);
      if (thrash > 0) emitSound('impact-bush', { gain: thrash });
      else emitSound('foliage-rustle');
    }

    rig.burst.step(dt);
    const built = leaves.current;
    if (built === undefined) return;
    for (const kind of KINDS) built.batches[kind].begin();
    for (const leaf of rig.burst.leaves) {
      if (!leaf.alive) continue;
      const scale = rig.burst.scaleOf(leaf);
      if (scale <= 0) continue;
      MATRIX.setTRS(
        POSITION.set(leaf.x, leaf.y, leaf.z),
        quatFromEuler(TURN, leaf.pitch, leaf.yaw, leaf.roll, 'YXZ'),
        SIZE.set(scale, scale, scale * 1.6),
      );
      built.batches[leaf.kind].pushMatrix(MATRIX);
    }
    for (const kind of KINDS) built.batches[kind].end();
  });

  return null;
}
