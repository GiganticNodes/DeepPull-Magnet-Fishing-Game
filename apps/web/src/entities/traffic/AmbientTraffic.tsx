import { useParent } from '@playcanvas/react/hooks';
import { Quat, Vec3, type Entity, type MeshInstance } from 'playcanvas';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';

import { ModelSlot } from '../../assets/ModelSlot.tsx';
import { useEngine, useFrame } from '../../engine/host/engine-context.ts';
import { quatFromEuler } from '../../engine/math/euler.ts';
import {
  useAfterPhysicsStep,
  useBeforePhysicsStep,
  usePhysics,
} from '../../engine/physics/physics-context.ts';
import { forgetBody, setBodyEnabled } from '../../engine/physics/live-collider.ts';
import type { RapierRigidBody } from '../../engine/physics/rapier.ts';
import { Group } from '../../engine/scene/Group.tsx';
import { SKY } from '../../scenes/sky/sky-state.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { publishTrafficCars } from '../../systems/audio/traffic-feed.ts';
import { solidGroups } from '../../systems/collision/collision-groups.ts';
import { crashSeverity, joltSpin } from '../../systems/driving/crash.ts';
import { groundHeight } from '../../systems/driving/route.ts';
import { vehicleTelemetry } from '../../systems/driving/telemetry.ts';
import { VEHICLE_SPECS } from '../../systems/driving/vehicle-specs.ts';
import { headlampDemand, lightConditionsInto } from '../../systems/driving/vehicle-lights.ts';
import type { WheelSource } from '../../systems/driving/wheel-pose.ts';
import {
  createCar,
  parkCar,
  placeCar,
  resumeDriving,
  stepCar,
  type CarEvents,
  type CarState,
  type TrafficWorld,
} from '../../systems/traffic/car-brain.ts';
import {
  carLampOffset,
  createCarLampState,
  settleCarLamps,
  stepCarLamps,
  type CarLampState,
} from '../../systems/traffic/car-lamps.ts';
import { TRAFFIC_CAR_SPECS } from '../../systems/traffic/car-models.ts';
import { PAINT_PALETTE, pickPaint } from '../../systems/traffic/car-paint.ts';
import {
  laneNeighbors,
  pickModel,
  poolModels,
  type LaneNeighbors,
} from '../../systems/traffic/model-mix.ts';
import { laneShares } from '../../systems/traffic/traffic-density.ts';
import { useWorldLoadStore } from '../../state/world-load-store.ts';
import {
  ANIMAL_GROUP_BASE,
  PLAYER_GROUP,
  VEHICLE_GROUP,
  addBox,
  addCars,
  addCircle,
  createObstacleList,
} from '../../systems/traffic/traffic-obstacles.ts';
import {
  CRASH_ANGULAR_DAMPING,
  CRASH_LINEAR_DAMPING,
  ramClosing,
  restPose,
  settled,
  type MovingBox,
  type RestPose,
} from '../../systems/traffic/traffic-physics.ts';
import { loosenCarBody, settleCarBody } from '../../systems/traffic/car-impact.ts';
import {
  TRAFFIC_CAP,
  findSpawn,
  shouldDespawn,
  trafficTarget,
  type ViewPoint,
} from '../../systems/traffic/traffic-spawn.ts';
import {
  createEdgePoint,
  createProjection,
  pointOnEdge,
  projectOnEdge,
  trafficNetwork,
} from '../../systems/traffic/traffic-network.ts';
import { animalBodies } from '../animals/animal-bodies.ts';
import { seededRandom } from '../animals/habitats.ts';
import { CAPSULE_RADIUS } from '../player/on-foot.ts';
import { playerState } from '../player/player-state.ts';
import { ModelWheels } from '../vehicles/vehicle-parts.ts';
import { CarLights, type LampFrame } from './car-lights.ts';
import { useCarOccupants } from './car-occupants.ts';
import { preparePaint, setCarPaint } from './car-paint.ts';

/**
 * The ambient traffic (presentation only): up to a quality's cap of the three ambient car
 * models drive the four roads around the player, keep right in their lane, slow for bends and
 * the narrow stretches, stop at the junction and take turns, turn around short of the lakes,
 * brake and honk for the player, the player's vehicle, the animals, and each other, and pass a
 * stopped obstacle when the other lane is free (`systems/traffic/car-brain.ts`). Cars appear and
 * go only out of the camera's view (`traffic-spawn.ts`).
 *
 * Each car is a kinematic box the walk and the vehicle meet. When the player's vehicle is about
 * to ram one, the box turns dynamic for a few seconds with crash damping, so both masses meet
 * and bounce (`car-impact.ts`; the vehicle's own crash reaction plays the impact), then the car drives on from where it settled, or stays a wreck
 * until it can go unseen. Headlamps come on in the dark, heavy rain, and dense fog, each car at
 * its own moment (`systems/traffic/car-lamps.ts`), brake lamps whenever a car brakes, and the
 * wheels roll and steer.
 *
 * It reads only public, local facts (the player's and the vehicle's places, the clock), never
 * game state (CLAUDE.md section 9).
 */

/** The model of each car of the pool: every model's share of the highest cap, with a margin. */
const POOL = poolModels(TRAFFIC_CAP.high);
const POOL_SIZE = POOL.length;
/** The most cars put out at one check, and while the loading screen covers the world. */
const SPAWNS_PER_CHECK = 2;
const COVERED_SPAWNS_PER_CHECK = 8;
/**
 * The cars take their coarser levels at this share of a single model's distances (medium: the
 * sedan's second level from about 19 m, its third from about 56 m), so a busy street stays in
 * the triangle budget.
 */
const TRAFFIC_LEVEL_SCALE = 0.6;
/** Circles of every car, the player, the vehicle, and the animals nearby. */
const OBSTACLE_CAPACITY = 192;
/** Animals farther than this from the player are left out of the obstacles, in meters. */
const ANIMAL_METERS = 160;
/** The longest frame the brains step, in seconds: a stalled tab does not teleport cars. */
const MAX_STEP_SECONDS = 0.05;
/** Seconds between the checks that bring cars in and take them away. */
const SPAWN_CHECK_SECONDS = 0.5;
/** A knocked car that fell this far below the road is taken away, in meters. */
const LOST_DROP_METERS = 6;
/** Where an idle body waits, far below the world. */
const PARKED_Y = -500;
/** The friction of a car's box against the ground and the vehicle. */
const BOX_FRICTION = 0.6;

/** What the loops keep of one car besides its brain. */
interface CarRuntime {
  readonly car: CarState;
  body: RapierRigidBody | undefined;
  /** Seconds the car has been knocked loose. */
  loose: number;
  /** True for a car that settled where no lane runs its way: it waits to go unseen. */
  wreck: boolean;
  /** The pose the kinematic body takes at the next step. */
  readonly pose: RestPose;
  readonly rotation: Quat;
  readonly wheelSource: WheelSource;
  wheels: ModelWheels | undefined;
  /** The palette entry of the car's body paint, and the mesh instances that wear it. */
  paint: number;
  painted: readonly MeshInstance[];
  /** The car's headlamps, and the fixed offset of its switching moment. */
  readonly lamps: CarLampState;
  readonly lampOffset: number;
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

// Scratch of the loops: one traffic system exists.
const CAMERA = new Vec3();
const FORWARD = new Vec3();
const VIEW: Mutable<ViewPoint> = { x: 0, z: 0, forwardX: 0, forwardZ: 1 };
const FOCUS = { x: 0, z: 0 };
const TRANSLATION = { x: 0, y: 0, z: 0 };
const ROTATION = { x: 0, y: 0, z: 0, w: 1 };
const VELOCITY = { x: 0, y: 0, z: 0 };
const SPIN = { x: 0, y: 0, z: 0 };
const NORMAL = { x: 0, y: 0, z: 0 };
const VEHICLE_BOX: MovingBox = {
  x: 0,
  z: 0,
  heading: 0,
  halfWidth: 0,
  halfLength: 0,
  vx: 0,
  vz: 0,
};
const CAR_BOX: MovingBox = { x: 0, z: 0, heading: 0, halfWidth: 0, halfLength: 0, vx: 0, vz: 0 };
const LAMP: LampFrame = { x: 0, y: 0, z: 0, dirX: 0, dirZ: 1 };
const LAMP_SKY = { dark: 0, rain: 0, fog: 0 };
const BODY_QUAT = new Quat();
const UP = new Vec3();
const AHEAD = new Vec3();
const PROJECTION = createProjection();
const POINT = createEdgePoint();
const NEIGHBORS: LaneNeighbors = { ahead: undefined, behind: undefined };

function wheelSourceOf(car: CarState): WheelSource {
  return {
    wheelSuspensionLength: () => null,
    // The front axle steers: the placements of a two axle car list its front wheels first.
    wheelSteering: (index) => (index < 2 ? car.steer : 0),
    wheelRotation: () => car.spin,
  };
}

/** The world point of a lamp of `car` at (`side`, `y`, `z`) in its frame. */
function lampAt(car: CarState, y: number, side: number, along: number, height: number): void {
  const fx = Math.sin(car.heading);
  const fz = Math.cos(car.heading);
  // The car's left: (cos h, -sin h).
  LAMP.x = car.x + fx * along + Math.cos(car.heading) * side;
  LAMP.z = car.z + fz * along - Math.sin(car.heading) * side;
  LAMP.y = y + height;
}

export function AmbientTraffic() {
  const { app } = useEngine();
  const parent = useParent();
  const { world, rapier, alive } = usePhysics();
  const network = useMemo(trafficNetwork, []);
  const roots = useRef<(Entity | null)[]>([]);

  const sim = useMemo(() => {
    const runtimes: CarRuntime[] = Array.from({ length: POOL_SIZE }, (_, index) => {
      const car = createCar(index, TRAFFIC_CAR_SPECS[POOL[index] ?? 'ambient-car-1']);
      return {
        paint: 0,
        painted: [],
        lamps: createCarLampState(),
        lampOffset: carLampOffset(index),
        car,
        body: undefined,
        loose: 0,
        wreck: false,
        pose: { y: 0, pitch: 0, roll: 0 },
        rotation: new Quat(),
        wheelSource: wheelSourceOf(car),
        wheels: undefined,
      };
    });
    const cars = runtimes.map((runtime) => runtime.car);
    const obstacles = createObstacleList(OBSTACLE_CAPACITY);
    const brainWorld: Mutable<TrafficWorld> = {
      network,
      time: 0,
      cars,
      obstacles: obstacles.items,
      obstacleCount: 0,
      random: seededRandom(0x7a4ff1c),
    };
    const events: CarEvents = { honk: false };
    // `limit` caps the cars in development checks (`window.deepPullTraffic.limit`).
    return {
      runtimes,
      cars,
      obstacles,
      brainWorld,
      events,
      checkIn: 0,
      held: false,
      limit: Infinity,
    };
  }, [network]);

  // The audio hears the cars where they drive (`systems/audio/traffic-audio.ts`).
  useEffect(() => {
    publishTrafficCars(sim.cars);
    return () => {
      publishTrafficCars([]);
    };
  }, [sim]);

  // One kinematic box per car, parked far below the world while the car is not out.
  useEffect(() => {
    for (const runtime of sim.runtimes) {
      const { spec } = runtime.car;
      const body = world.createRigidBody(
        rapier.RigidBodyDesc.kinematicPositionBased().setTranslation(0, PARKED_Y, 0),
      );
      const collider = rapier.ColliderDesc.cuboid(
        spec.halfWidth,
        spec.boxHeight / 2,
        spec.halfLength,
      )
        .setTranslation(0, spec.clearance + spec.boxHeight / 2, 0)
        .setCollisionGroups(solidGroups('thin'))
        .setFriction(BOX_FRICTION)
        .setMass(spec.mass);
      world.createCollider(collider, body);
      // A ball at each wheel: a knocked car rests on its wheels, not on its sills.
      const half = spec.track / 2;
      for (const axle of spec.axles) {
        for (let side = -1; side <= 1; side += 2) {
          const wheel = rapier.ColliderDesc.ball(spec.wheelRadius)
            .setTranslation(side * half, spec.wheelRadius, axle)
            .setCollisionGroups(solidGroups('thin'))
            .setFriction(BOX_FRICTION)
            .setMass(0);
          world.createCollider(wheel, body);
        }
      }
      setBodyEnabled(world, body, false);
      runtime.body = body;
    }
    return () => {
      for (const runtime of sim.runtimes) {
        const body = runtime.body;
        runtime.body = undefined;
        if (body !== undefined && alive()) {
          forgetBody(world, body);
          world.removeRigidBody(body);
        }
        parkCar(runtime.car);
      }
    };
  }, [world, rapier, alive, sim]);

  // The lamps of every car: three instanced draws.
  const lights = useRef<CarLights | null>(null);
  useLayoutEffect(() => {
    const made = new CarLights(app, POOL_SIZE);
    for (const entity of made.entities) parent.addChild(entity);
    lights.current = made;
    return () => {
      if (lights.current === made) lights.current = null;
      made.dispose();
    };
  }, [app, parent]);

  // The driver and passengers of every car: instanced seated people near the camera.
  const occupants = useCarOccupants(app, parent);

  /** Puts a car out on a lane, its body with it. */
  const launch = useCallback(
    (runtime: CarRuntime, edge: number, s: number, speed: number) => {
      const { car, body } = runtime;
      placeCar(car, network, edge, s, speed);
      runtime.loose = 0;
      runtime.wreck = false;
      // A fresh paint each time the car comes out, so a repeated model still looks different.
      runtime.paint = pickPaint(sim.brainWorld.random);
      setCarPaint(runtime.painted, runtime.paint);
      // Its lamps as the hour wants them now (the sky of the last frame), not as it left them.
      settleCarLamps(runtime.lamps, headlampDemand(LAMP_SKY), runtime.lampOffset);
      occupants.current?.seat(car.index, car.spec.slot);
      restPose(car.spec, car.x, car.z, car.heading, groundHeight, runtime.pose);
      quatFromEuler(runtime.rotation, runtime.pose.pitch, car.heading, runtime.pose.roll, 'YXZ');
      if (body !== undefined) {
        body.setBodyType(rapier.RigidBodyType.KinematicPositionBased, true);
        TRANSLATION.x = car.x;
        TRANSLATION.y = runtime.pose.y;
        TRANSLATION.z = car.z;
        body.setTranslation(TRANSLATION, true);
        body.setRotation(runtime.rotation, true);
        setBodyEnabled(world, body, true);
      }
    },
    [network, rapier, world, sim, occupants],
  );

  /** Takes a car away, its body back below the world. */
  const retire = useCallback(
    (runtime: CarRuntime) => {
      parkCar(runtime.car);
      runtime.wreck = false;
      const body = runtime.body;
      if (body === undefined) return;
      settleCarBody(rapier, body);
      TRANSLATION.x = 0;
      TRANSLATION.y = PARKED_Y;
      TRANSLATION.z = 0;
      body.setTranslation(TRANSLATION, false);
      setBodyEnabled(world, body, false);
      const root = roots.current[runtime.car.index];
      if (root !== null && root !== undefined) root.enabled = false;
    },
    [rapier, world],
  );

  // Development builds only: `window.deepPullTraffic` lists the cars and stages a car by hand
  // for a browser check. Nothing of it ships to players.
  useEffect(() => {
    if (!import.meta.env.DEV) return undefined;
    const holder = window as Window & { deepPullTraffic?: unknown };
    const cars = () =>
      sim.runtimes.map(({ car, wreck, paint }) => ({
        index: car.index,
        model: car.spec.slot,
        paint: PAINT_PALETTE[paint]?.name,
        active: car.active,
        mode: car.mode,
        wreck,
        edge: car.edge,
        at: [car.x, car.z].map((value) => Math.round(value * 10) / 10),
        heading: Math.round(car.heading * 100) / 100,
        speed: Math.round(car.speed * 10) / 10,
        braking: car.braking,
        blocker: car.blocker ?? null,
        // Seconds standing (`traffic-unstick.ts`), for a check that no car stays stuck.
        stuck: Math.round(car.stuckFor * 10) / 10,
      }));
    // Puts car `index` on the lane nearest (`x`, `z`) that runs along `heading`, at that point.
    const put = (index: number, x: number, z: number, heading: number, speed = 6): boolean => {
      const runtime = sim.runtimes[index];
      if (runtime === undefined) return false;
      let best = -1;
      let bestS = 0;
      let bestDistance = 6;
      for (const edge of network.edges) {
        if (edge.kind !== 'lane') continue;
        projectOnEdge(edge, x, z, PROJECTION);
        if (PROJECTION.s < 0 || PROJECTION.s > edge.length) continue;
        pointOnEdge(edge, PROJECTION.s, POINT, PROJECTION.segment);
        const along = Math.atan2(
          Math.sin(heading - POINT.heading),
          Math.cos(heading - POINT.heading),
        );
        if (Math.abs(along) > Math.PI / 2) continue;
        if (Math.abs(PROJECTION.lateral) < bestDistance) {
          best = edge.id;
          bestS = PROJECTION.s;
          bestDistance = Math.abs(PROJECTION.lateral);
        }
      }
      if (best < 0) return false;
      launch(runtime, best, bestS, speed);
      return true;
    };
    // Puts car `index` on the lane nearest the player, `back` meters before the player's place
    // along it, so it drives up to the player.
    const near = (index: number, back = 40, speed = 7): string => {
      const runtime = sim.runtimes[index];
      if (runtime === undefined) return 'no car';
      const px = playerState.onFoot ? playerState.x : vehicleTelemetry.x;
      const pz = playerState.onFoot ? playerState.z : vehicleTelemetry.z;
      let best = -1;
      let bestS = 0;
      let bestDistance = Infinity;
      for (const edge of network.edges) {
        if (edge.kind !== 'lane') continue;
        projectOnEdge(edge, px, pz, PROJECTION);
        const s = PROJECTION.s - back;
        if (s < 12 || PROJECTION.s > edge.length) continue;
        if (Math.abs(PROJECTION.lateral) < bestDistance) {
          best = edge.id;
          bestS = s;
          bestDistance = Math.abs(PROJECTION.lateral);
        }
      }
      if (best < 0) return 'no lane';
      launch(runtime, best, bestS, speed);
      return `edge ${String(best)} at ${bestS.toFixed(1)}, player ${bestDistance.toFixed(1)} m off the lane`;
    };
    const clear = () => {
      for (const runtime of sim.runtimes) if (runtime.car.active) retire(runtime);
    };
    // Holds the traffic away (for a measurement without it), or lets it come back.
    const hold = (on: boolean) => {
      sim.held = on;
      if (on) clear();
    };
    // Caps the cars around the player (a before and after check), or lifts the cap.
    const limit = (most?: number) => {
      sim.limit = most ?? Infinity;
    };
    // Knocks active car `index` loose the way a ram does (the same crash path: a dynamic body with
    // crash damping, then it settles and drives on), sliding at (`vx`, `vz`) m/s and spinning
    // `spin` rad/s; `at` first stands it at a place and heading (the middle of the junction).
    const knock = (
      index: number,
      vx: number,
      vz: number,
      spin = 0,
      at?: { x: number; z: number; heading: number },
    ): boolean => {
      const runtime = sim.runtimes[index];
      const body = runtime?.body;
      if (runtime === undefined || body === undefined || !runtime.car.active) return false;
      const { car } = runtime;
      if (at !== undefined) {
        car.x = at.x;
        car.z = at.z;
        car.heading = at.heading;
        restPose(car.spec, car.x, car.z, car.heading, groundHeight, runtime.pose);
        quatFromEuler(runtime.rotation, runtime.pose.pitch, car.heading, runtime.pose.roll, 'YXZ');
        body.setTranslation({ x: car.x, y: runtime.pose.y + 0.05, z: car.z }, true);
        body.setRotation(runtime.rotation, true);
      }
      body.setBodyType(rapier.RigidBodyType.Dynamic, true);
      body.setLinearDamping(CRASH_LINEAR_DAMPING);
      body.setAngularDamping(CRASH_ANGULAR_DAMPING);
      body.enableCcd(true);
      body.setLinvel({ x: vx, y: 0, z: vz }, true);
      body.setAngvel({ x: 0, y: spin, z: 0 }, true);
      car.mode = 'crash';
      car.speed = 0;
      car.braking = false;
      runtime.loose = 0;
      runtime.wreck = false;
      return true;
    };
    // Sends active car `index` across the junction by link `link` (one its lane leads to), for a
    // check of one turn.
    const route = (index: number, link: number): boolean => {
      const car = sim.runtimes[index]?.car;
      const lane = car?.active === true ? network.edges[car.edge] : undefined;
      if (car === undefined || lane?.next.includes(link) !== true) return false;
      car.next = link;
      return true;
    };
    const hook = { cars, put, near, clear, hold, limit, knock, route };
    holder.deepPullTraffic = hook;
    return () => {
      if (holder.deepPullTraffic === hook) delete holder.deepPullTraffic;
    };
  }, [sim, network, launch, retire, rapier]);

  // Before each step: the kinematic boxes move to the cars' poses; a car about to be rammed by
  // the player's vehicle turns dynamic first, so the two masses meet.
  useBeforePhysicsStep((stepWorld) => {
    const step = stepWorld.timestep;
    const vehicle = vehicleTelemetry;
    const driving = vehicle.present && !playerState.onFoot;
    if (driving) {
      const spec = VEHICLE_SPECS[useWorldStore.getState().vehicleClass];
      VEHICLE_BOX.x = vehicle.x;
      VEHICLE_BOX.z = vehicle.z;
      VEHICLE_BOX.heading = vehicle.heading;
      VEHICLE_BOX.halfWidth = spec.width / 2;
      VEHICLE_BOX.halfLength = spec.length / 2;
      VEHICLE_BOX.vx = Math.sin(vehicle.heading) * vehicle.speed;
      VEHICLE_BOX.vz = Math.cos(vehicle.heading) * vehicle.speed;
    }
    for (const runtime of sim.runtimes) {
      const { car, body } = runtime;
      if (!car.active || body === undefined || car.mode === 'crash') continue;
      if (driving) {
        CAR_BOX.x = car.x;
        CAR_BOX.z = car.z;
        CAR_BOX.heading = car.heading;
        CAR_BOX.halfWidth = car.spec.halfWidth;
        CAR_BOX.halfLength = car.spec.halfLength;
        CAR_BOX.vx = Math.sin(car.heading) * car.speed;
        CAR_BOX.vz = Math.cos(car.heading) * car.speed;
        const closing = ramClosing(VEHICLE_BOX, CAR_BOX, step);
        if (closing > 0) {
          knockLoose(runtime, body, closing);
          continue;
        }
      }
      TRANSLATION.x = car.x;
      TRANSLATION.y = runtime.pose.y;
      TRANSLATION.z = car.z;
      body.setNextKinematicTranslation(TRANSLATION);
      ROTATION.x = runtime.rotation.x;
      ROTATION.y = runtime.rotation.y;
      ROTATION.z = runtime.rotation.z;
      ROTATION.w = runtime.rotation.w;
      body.setNextKinematicRotation(ROTATION);
    }
  });

  function knockLoose(runtime: CarRuntime, body: RapierRigidBody, closing: number): void {
    const { car } = runtime;
    // Rapier exchanges the momentum of both masses, with the bounce of a car to car hit.
    loosenCarBody(rapier, body, closing);
    const severity = crashSeverity(closing);
    VELOCITY.x = Math.sin(car.heading) * car.speed;
    VELOCITY.y = 0;
    VELOCITY.z = Math.cos(car.heading) * car.speed;
    body.setLinvel(VELOCITY, true);
    // The car rocks away from the hit, as the vehicle's own crash does.
    NORMAL.x = car.x - vehicleTelemetry.x;
    NORMAL.y = 0;
    NORMAL.z = car.z - vehicleTelemetry.z;
    const jolt = joltSpin(NORMAL, severity);
    SPIN.x = -jolt.x;
    SPIN.y = 0;
    SPIN.z = -jolt.z;
    body.setAngvel(SPIN, true);
    car.mode = 'crash';
    car.speed = 0;
    car.braking = false;
    runtime.loose = 0;
  }

  // After each step: a knocked car settles, then drives on or stays a wreck.
  useAfterPhysicsStep((stepWorld) => {
    for (const runtime of sim.runtimes) {
      const { car, body } = runtime;
      if (!car.active || car.mode !== 'crash' || body === undefined || runtime.wreck) continue;
      runtime.loose += stepWorld.timestep;
      const velocity = body.linvel();
      const spin = body.angvel();
      const speed = Math.hypot(velocity.x, velocity.y, velocity.z);
      const turning = Math.hypot(spin.x, spin.y, spin.z);
      if (!settled(speed, turning, runtime.loose)) continue;
      readBodyPose(runtime, body);
      const rotation = body.rotation();
      BODY_QUAT.set(rotation.x, rotation.y, rotation.z, rotation.w);
      BODY_QUAT.transformVector(Vec3.UP, UP);
      if (resumeDriving(car, network, UP.y)) {
        settleCarBody(rapier, body);
        restPose(car.spec, car.x, car.z, car.heading, groundHeight, runtime.pose);
        quatFromEuler(runtime.rotation, runtime.pose.pitch, car.heading, runtime.pose.roll, 'YXZ');
        runtime.loose = 0;
      } else {
        runtime.wreck = true;
      }
    }
  });

  /** Reads where a loose body went into its car's brain. */
  function readBodyPose(runtime: CarRuntime, body: RapierRigidBody): void {
    const at = body.translation();
    const rotation = body.rotation();
    BODY_QUAT.set(rotation.x, rotation.y, rotation.z, rotation.w);
    // The car's front is its +Z (PlayCanvas' back).
    BODY_QUAT.transformVector(Vec3.BACK, AHEAD);
    runtime.car.x = at.x;
    runtime.car.z = at.z;
    runtime.car.heading = Math.atan2(AHEAD.x, AHEAD.z);
    runtime.pose.y = at.y;
  }

  /**
   * Puts out up to `missing` cars where the lanes around the player want them (all at once while
   * the loading screen still covers the world), each a model unlike the cars just ahead of and
   * behind it in its lane (`model-mix.ts`).
   */
  function spawnCars(missing: number): void {
    const covered = !useWorldLoadStore.getState().ready;
    const options = {
      covered,
      height: groundHeight,
      shares: laneShares(network, FOCUS.x, FOCUS.z),
      // Clear of the player, the parked vehicle, and the animals too.
      obstacles: sim.obstacles,
    };
    const most = Math.min(missing, covered ? COVERED_SPAWNS_PER_CHECK : SPAWNS_PER_CHECK);
    const { random } = sim.brainWorld;
    const freeOf = (slot: string) =>
      sim.runtimes.find((runtime) => !runtime.car.active && runtime.car.spec.slot === slot);
    for (let count = 0; count < most; count += 1) {
      const spot = findSpawn(network, FOCUS, VIEW, sim.cars, random, 16, options);
      if (spot === undefined) return;
      const neighbors = laneNeighbors(sim.cars, spot.edge, spot.s, NEIGHBORS);
      const model = pickModel(random, neighbors, (slot) => freeOf(slot) !== undefined);
      const free = model === undefined ? undefined : freeOf(model);
      if (free !== undefined) launch(free, spot.edge, spot.s, spot.speed);
    }
  }

  useFrame(({ camera }, delta) => {
    const dt = Math.min(delta, MAX_STEP_SECONDS);
    const { brainWorld, obstacles, events, runtimes } = sim;
    brainWorld.time += dt;

    CAMERA.copy(camera.getPosition());
    FORWARD.copy(camera.forward);
    VIEW.x = CAMERA.x;
    VIEW.y = CAMERA.y;
    VIEW.z = CAMERA.z;
    VIEW.forwardX = FORWARD.x;
    VIEW.forwardZ = FORWARD.z;
    const onFoot = playerState.onFoot;
    const vehicle = vehicleTelemetry;
    if (onFoot) {
      FOCUS.x = playerState.x;
      FOCUS.z = playerState.z;
    } else if (vehicle.present) {
      FOCUS.x = vehicle.x;
      FOCUS.z = vehicle.z;
    } else {
      FOCUS.x = CAMERA.x;
      FOCUS.z = CAMERA.z;
    }

    // Who the cars keep clear of.
    obstacles.count = 0;
    addCars(obstacles, sim.cars);
    if (onFoot) {
      addCircle(
        obstacles,
        playerState.x,
        playerState.z,
        CAPSULE_RADIUS + 0.2,
        playerState.speed,
        'player',
        PLAYER_GROUP,
      );
    }
    if (vehicle.present) {
      const spec = VEHICLE_SPECS[useWorldStore.getState().vehicleClass];
      addBox(
        obstacles,
        vehicle.x,
        vehicle.z,
        vehicle.heading,
        spec.width / 2,
        spec.length / 2,
        Math.abs(vehicle.speed),
        'vehicle',
        VEHICLE_GROUP,
      );
    }
    const animals = animalBodies();
    for (let index = 0; index < animals.length; index += 1) {
      const animal = animals[index];
      if (!animal?.active) continue;
      if (Math.abs(animal.x - FOCUS.x) + Math.abs(animal.z - FOCUS.z) > ANIMAL_METERS) continue;
      addBox(
        obstacles,
        animal.x,
        animal.z,
        animal.heading,
        animal.radius,
        Math.max(animal.radius, animal.halfLength),
        0,
        'animal',
        ANIMAL_GROUP_BASE - index,
      );
    }
    brainWorld.obstacleCount = obstacles.count;

    // Cars come and go out of view.
    sim.checkIn -= dt;
    if (sim.checkIn <= 0) {
      sim.checkIn = SPAWN_CHECK_SECONDS;
      const quality = useWorldStore.getState().quality;
      const target = sim.held
        ? 0
        : Math.min(sim.limit, trafficTarget(network, FOCUS.x, FOCUS.z, quality));
      let active = 0;
      for (const runtime of runtimes) if (runtime.car.active) active += 1;
      for (const runtime of runtimes) {
        const { car } = runtime;
        if (!car.active) continue;
        // A car whose body fell off the world goes at once.
        const lost =
          car.mode === 'crash' && runtime.pose.y < groundHeight(car.x, car.z) - LOST_DROP_METERS;
        if (lost || shouldDespawn(car, FOCUS, VIEW, active > target)) {
          retire(runtime);
          active -= 1;
          // One at a time, so a place emptying of cars thins out gradually.
          if (!lost) break;
        }
      }
      if (active < target) spawnCars(target - active);
    }

    // The drivers.
    for (const runtime of runtimes) {
      const { car } = runtime;
      if (!car.active) continue;
      stepCar(car, brainWorld, dt, events);
      // A honk is heard from the car itself (`systems/audio/traffic-audio.ts` reads `honkAt`).
      events.honk = false;
    }

    // The bodies drawn where they are, and the lamps: on in the dark, heavy rain, or dense fog,
    // as the player's vehicle (`vehicle-lights.ts`), each car at its own moment, and as bright
    // as the dark (`car-lamps.ts`).
    lightConditionsInto(SKY, LAMP_SKY);
    const demand = headlampDemand(LAMP_SKY);
    const light = lights.current;
    light?.setDarkness(LAMP_SKY.dark);
    light?.begin();
    const people = occupants.current;
    people?.begin(useWorldStore.getState().quality);
    for (const runtime of runtimes) {
      const { car, body } = runtime;
      const root = roots.current[car.index];
      if (root === null || root === undefined) continue;
      root.enabled = car.active;
      if (!car.active) continue;
      if (car.mode === 'crash' && body !== undefined) {
        readBodyPose(runtime, body);
        const rotation = body.rotation();
        runtime.rotation.set(rotation.x, rotation.y, rotation.z, rotation.w);
      } else {
        restPose(car.spec, car.x, car.z, car.heading, groundHeight, runtime.pose);
        quatFromEuler(runtime.rotation, runtime.pose.pitch, car.heading, runtime.pose.roll, 'YXZ');
      }
      root.setPosition(car.x, runtime.pose.y, car.z);
      root.setRotation(runtime.rotation);
      people?.place(car.index, car.spec.slot, root, CAMERA, FORWARD);
      runtime.wheels?.pose(car.spec, 0, runtime.wheelSource, car.spin);
      const level = stepCarLamps(runtime.lamps, demand, runtime.lampOffset, delta);
      if (light === null || car.mode === 'crash') continue;
      const { headlamps, taillamps } = car.spec;
      const fx = Math.sin(car.heading);
      const fz = Math.cos(car.heading);
      for (let side = -1; side <= 1; side += 2) {
        lampAt(car, runtime.pose.y, side * headlamps.x, headlamps.z, headlamps.y);
        LAMP.dirX = fx;
        LAMP.dirZ = fz;
        light.lamp(LAMP, CAMERA.x, CAMERA.y, CAMERA.z, false, level, false);
      }
      for (let side = -1; side <= 1; side += 2) {
        lampAt(car, runtime.pose.y, side * taillamps.x, taillamps.z, taillamps.y);
        LAMP.dirX = -fx;
        LAMP.dirZ = -fz;
        light.lamp(LAMP, CAMERA.x, CAMERA.y, CAMERA.z, true, level, car.braking);
      }
      const front = car.spec.halfLength;
      light.pool(car.x + fx * front, runtime.pose.y, car.z + fz * front, car.heading, level);
    }
    light?.end();
    people?.end();
  });

  return (
    <>
      {sim.runtimes.map((runtime) => (
        <Group
          key={runtime.car.index}
          name={`traffic-car-${runtime.car.index}`}
          ref={(entity) => {
            roots.current[runtime.car.index] = entity;
          }}
        >
          <ModelSlot
            id={runtime.car.spec.slot}
            castShadows
            coarseShadows
            levelScale={TRAFFIC_LEVEL_SCALE}
            onPlace={(root) => {
              const wheels = new ModelWheels(root, runtime.car.spec);
              runtime.wheels = wheels;
              const painted = preparePaint(app.graphicsDevice, root, runtime.car.spec.slot);
              runtime.painted = painted;
              setCarPaint(painted, runtime.paint);
              return () => {
                if (runtime.wheels === wheels) runtime.wheels = undefined;
                if (runtime.painted === painted) runtime.painted = [];
              };
            }}
          >
            {null}
          </ModelSlot>
        </Group>
      ))}
    </>
  );
}
