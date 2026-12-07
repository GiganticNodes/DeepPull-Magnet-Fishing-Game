import type { Entity } from 'playcanvas';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useFrame } from '../../engine/host/engine-context.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { playerState, requestSpawn } from '../player/player-state.ts';
import {
  CAB_LAYOUTS,
  boarding,
  boardingFrame,
  cameraHandoff,
  createBoardingFrame,
  exitEnd,
  figureHandoff,
  inputEnds,
  isBoarding,
  planEnter,
  planExit,
  releaseDoors,
  toVehicleFrame,
  toWorld,
  type CabLayout,
  type ExitRoute,
} from '../../systems/driving/boarding.ts';
import { useDriveStore } from '../../systems/driving/drive-store.ts';
import { BOARD_REACH_METERS, nearestBodyPoint } from '../../systems/driving/board-reach.ts';
import {
  exitArrival,
  placeExit,
  type ExitProbe,
  type ExitRefusal,
  type ExitSpot,
  type ExitVehicle,
} from '../../systems/driving/exit-placement.ts';
import { useGroundProbe } from '../../systems/driving/exit-probe.ts';
import { vehicleTelemetry } from '../../systems/driving/telemetry.ts';
import { cameraFollows, drivePhase } from '../../systems/driving/trip-machine.ts';
import { VEHICLE_SPECS } from '../../systems/driving/vehicle-specs.ts';
import { WadeEffects } from './WadeEffects.tsx';
import { GET_IN_LABEL } from '../../systems/driving/vehicle-door.ts';
import { canLeave, useLeaveOfferStore } from '../../systems/driving/leave-offer.ts';
import { createVehicleMachine } from '../../systems/driving/vehicle-step.ts';
import { readMove, useAction } from '../../systems/input/input.ts';
import { registerInteractable } from '../../systems/interaction/registry.ts';
import { ChaseCamera } from './ChaseCamera.tsx';
import { DrivenVehicle } from './DrivenVehicle.tsx';
import { TowTruck } from './TowTruck.tsx';

/** A vehicle tipped further than this (its up axis this low) is left unseen, not by a door. */
const DOOR_UPRIGHT = 0.5;
/** Movement axes below this length count as let go. */
const MOVE_DEAD_ZONE = 0.2;

// The frame of the sequence as it ends: one sequence at a time.
const ENDING = createBoardingFrame();

/** True while any movement key or stick is held. */
function moving(): boolean {
  const move = readMove();
  return Math.hypot(move.x, move.y) > MOVE_DEAD_ZONE;
}

/** The development trace of the last way out: `window.__deepPullExit` in development. */
function noteExitSpot(
  spot: ExitSpot,
  vehicle: ExitVehicle,
  refusals: readonly ExitRefusal[],
): void {
  if (!import.meta.env.DEV) return;
  (window as { __deepPullExit?: unknown }).__deepPullExit = { spot, vehicle, refusals };
}

/**
 * A development aid for the blocked driver's side: with `window.__deepPullBlockDriverDoor` set
 * in development, the probe reports the driver's door spot as taken, so the slide over to the
 * passenger's door can be seen anywhere. Production builds use the probe as it is.
 */
function developmentProbe(probe: ExitProbe, layout: CabLayout, vehicle: ExitVehicle): ExitProbe {
  if (!import.meta.env.DEV) return probe;
  if ((window as { __deepPullBlockDriverDoor?: boolean }).__deepPullBlockDriverDoor !== true) {
    return probe;
  }
  const door = toWorld(vehicle, layout.stand.x, layout.stand.z);
  return {
    ...probe,
    blocked: (x, y, z) => Math.hypot(x - door.x, z - door.z) < 0.3 || probe.blocked(x, y, z),
  };
}

/**
 * How the figure gets out to `spot`: by the driver's door, slid over to the passenger's door, or
 * unseen where no door leads there (behind, in front, onto the roof, a vehicle on its side).
 */
function exitRoute(spot: ExitSpot, upright: number): ExitRoute {
  if (upright < DOOR_UPRIGHT) return 'climb';
  if (spot.side === 'driver') return 'driver';
  if (spot.side === 'passenger') return 'passenger';
  return 'climb';
}

/**
 * Slot of Task 2 (vehicles and driving): the vehicle of the class the chain says, its chase
 * camera, and the tow truck (open world plan rulings 2 and 3, ADR 0006).
 *
 * While mounted it holds the arrival of a trip until the vehicle reaches the destination area
 * (`setArrivalGate('vehicle')`); unmounted (no WebGL, the world failed), the chain alone
 * decides again. Out of a trip, the player on foot gets in by walking up to the parked vehicle
 * and pressing the vehicle key (F, as in GTA V), and gets out with F once stopped, beside the
 * driver's door. E stays for characters, counters, and travel posts.
 */
export function VehicleRig() {
  const area = useWorldStore((state) => state.area);
  const trip = useWorldStore((state) => state.trip);
  const mode = useWorldStore((state) => state.mode);
  const chainClass = useWorldStore((state) => state.vehicleClass);
  const quality = useWorldStore((state) => state.quality);
  const departure = useDriveStore((state) => state.departure);
  const [machine] = useState(() => createVehicleMachine(useDriveStore.getState().rescues));
  const anchor = useRef<Entity | null>(null);
  const groundProbe = useGroundProbe();
  /** Where the player stands up out of the vehicle, found as getting out begins. */
  const exitSpot = useRef<{ spot: ExitSpot; vehicle: ExitVehicle } | undefined>(undefined);
  const drivingSince = useRef(0);
  /** True once the movement keys were let go since the sequence began (a fresh press ends it). */
  const moveReleased = useRef(false);

  const phase = drivePhase(area, trip, departure);
  // While a departure waits, the vehicle that sets off shows: in Town it may be another one.
  const vehicleClass = phase.kind === 'waiting' ? phase.departure.vehicleClass : chainClass;
  const animateWheels = quality !== 'low';

  useEffect(() => {
    useWorldStore.getState().setArrivalGate('vehicle');
    const unsubscribe = useWorldStore.subscribe((state, previous) => {
      if (state.mode === 'driving' && previous.mode !== 'driving') {
        drivingSince.current = performance.now();
      }
    });
    return () => {
      unsubscribe();
      useWorldStore.getState().setArrivalGate('chain');
      vehicleTelemetry.present = false;
      boarding.plan = undefined;
      useLeaveOfferStore.getState().setOffered(false);
    };
  }, []);

  // Getting out: one short clip opens the driver's door, steps out, and pushes the door shut,
  // and the player is on foot beside the door (`systems/driving/boarding.ts`); where the driver's
  // side is closed, the figure slides over and gets out of the passenger's door
  // (`systems/driving/exit-placement.ts`). Never a walk around the vehicle.
  const leave = useCallback(() => {
    const world = useWorldStore.getState();
    const leaving = canLeave({
      driving: world.mode === 'driving',
      onTrip: world.trip !== undefined,
      boarding: isBoarding(),
      speed: vehicleTelemetry.speed,
      sinceDrivingMs: performance.now() - drivingSince.current,
    });
    if (!leaving) return;
    const layout = CAB_LAYOUTS[vehicleClass];
    const { x, y, z, heading, upright } = vehicleTelemetry;
    const vehicle: ExitVehicle = { x, y, z, heading, upright };
    const refusals: ExitRefusal[] = [];
    const probe = developmentProbe(groundProbe.exit(vehicle), layout, vehicle);
    const spot = placeExit(layout, vehicle, probe, refusals);
    exitSpot.current = { spot, vehicle };
    noteExitSpot(spot, vehicle, refusals);
    const to = toVehicleFrame(vehicle, spot.x, spot.z);
    boarding.plan = planExit(layout, exitRoute(spot, upright), to, spot.y - y);
    boarding.startedAt = performance.now() / 1_000;
    moveReleased.current = !moving();
  }, [vehicleClass, groundProbe]);
  useAction('vehicle', leave);

  // Getting in: a prompt beside the parked vehicle while the player is on foot. Its position
  // follows the point of the body nearest to the player each frame (`board-reach.ts`); without
  // a vehicle in the world it is out of every reach.
  const door = useRef({ x: Infinity, z: Infinity });
  const parked = phase.kind === 'parked';
  useEffect(() => {
    if (!parked || mode !== 'onFoot') return;
    return registerInteractable({
      id: 'vehicle',
      position: door.current,
      radius: BOARD_REACH_METERS,
      anyFacing: true,
      key: 'vehicle',
      label: GET_IN_LABEL,
      onInteract: () => {
        const world = useWorldStore.getState();
        if (!vehicleTelemetry.present || world.mode !== 'onFoot' || world.trip !== undefined)
          return;
        // The figure walks (or runs) from where the player stands to the door and gets in; the
        // drive starts once the door is shut. The mode turns now, so the on foot figure hides.
        const layout = CAB_LAYOUTS[vehicleClass];
        const from = toVehicleFrame(vehicleTelemetry, playerState.x, playerState.z);
        const heading = playerState.heading - vehicleTelemetry.heading;
        const door = toWorld(vehicleTelemetry, layout.stand.x, layout.stand.z);
        const ground = groundProbe
          .exit(vehicleTelemetry)
          .ground(door.x, door.z, vehicleTelemetry.y + 1);
        const rise = playerState.y - vehicleTelemetry.y;
        const doorRise = ground === undefined ? 0 : ground.y - vehicleTelemetry.y;
        boarding.plan = planEnter(layout, from, heading, rise, doorRise);
        boarding.startedAt = performance.now() / 1_000;
        moveReleased.current = !moving();
        world.setMode('driving');
      },
    });
  }, [parked, mode, vehicleClass, groundProbe]);
  useFrame(({ camera }) => {
    const reach = vehicleTelemetry.present
      ? nearestBodyPoint(CAB_LAYOUTS[vehicleClass], vehicleTelemetry, playerState)
      : undefined;
    door.current.x = reach?.x ?? Infinity;
    door.current.z = reach?.z ?? Infinity;
    const now = performance.now() / 1_000;
    const world = useWorldStore.getState();
    // The "Get out" prompt at the wheel shows exactly while the vehicle key would get out.
    useLeaveOfferStore.getState().setOffered(
      canLeave({
        driving: world.mode === 'driving',
        onTrip: world.trip !== undefined,
        boarding: isBoarding(),
        speed: vehicleTelemetry.speed,
        sinceDrivingMs: now * 1_000 - drivingSince.current,
      }),
    );
    if (world.mode === 'onFoot') {
      // The on foot view, for the chase camera to start from when the player gets in.
      const at = camera.getPosition();
      const ahead = camera.forward;
      cameraHandoff.at = now;
      cameraHandoff.x = at.x;
      cameraHandoff.y = at.y;
      cameraHandoff.z = at.z;
      cameraHandoff.lookX = at.x + ahead.x * 10;
      cameraHandoff.lookY = at.y + ahead.y * 10;
      cameraHandoff.lookZ = at.z + ahead.z * 10;
    }
    const plan = boarding.plan;
    if (plan === undefined) return;
    if (world.mode !== 'driving') {
      boarding.plan = undefined;
      return;
    }
    const elapsed = now - boarding.startedAt;
    if (!moving()) moveReleased.current = true;
    // A movement key ends getting out once the figure stands, and calls off getting in before
    // the hip goes in (`inputEnds`), as in GTA.
    const early = elapsed < plan.seconds;
    if (early && !inputEnds(plan, elapsed, readMove(), moveReleased.current)) return;
    boarding.plan = undefined;
    const frame = boardingFrame(plan, elapsed, ENDING);
    // A door still open swings shut on its own.
    if (early) releaseDoors(frame, now);
    // The on foot figure starts from the pose the driver figure held and blends into its own
    // clip; a mirrored pose would not fit it, so it starts from the standing pose there.
    const clips = plan.layout.clips;
    if (plan.kind === 'exit' && plan.route === 'driver' && clips !== undefined) {
      figureHandoff.clip = clips.exit;
      figureHandoff.time = Math.min(elapsed, plan.clipSeconds);
    } else if (plan.kind === 'exit' || (early && frame.clipTime < 0)) {
      figureHandoff.clip = plan.kind === 'exit' || frame.groundSpeed <= 0 ? 'idle' : 'walk';
      figureHandoff.time = 0;
    } else if (early) {
      figureHandoff.clip = frame.clip;
      figureHandoff.time = frame.clipTime;
    }
    if (plan.kind === 'exit') {
      // Where the figure stands: beside the door, on the surface there (a deck, a slope), or
      // where it got out unseen, carried along if the vehicle rolled a little meanwhile.
      const found = exitSpot.current;
      exitSpot.current = undefined;
      requestSpawn(
        found === undefined
          ? placeExit(plan.layout, vehicleTelemetry, groundProbe.exit(vehicleTelemetry))
          : exitArrival(found.spot, found.vehicle, vehicleTelemetry, exitEnd(plan)),
      );
      world.setMode('onFoot');
    } else if (early) {
      // Called off on the way to the door or at it: on foot where the figure stands.
      const at = toWorld(vehicleTelemetry, frame.x, frame.z);
      requestSpawn({ x: at.x, z: at.z, heading: vehicleTelemetry.heading + frame.heading });
      world.setMode('onFoot');
    }
  });

  return (
    <>
      <DrivenVehicle
        key={vehicleClass}
        vehicleClass={vehicleClass}
        machine={machine}
        anchor={anchor}
        animateWheels={animateWheels}
      />
      <TowTruck towedClass={vehicleClass} animateWheels={animateWheels} />
      <WadeEffects spec={VEHICLE_SPECS[vehicleClass]} />
      {cameraFollows(phase, mode) ? (
        <ChaseCamera anchor={anchor} spec={VEHICLE_SPECS[vehicleClass]} />
      ) : null}
    </>
  );
}
