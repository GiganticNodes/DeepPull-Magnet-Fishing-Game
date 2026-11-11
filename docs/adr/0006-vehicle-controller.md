# 0006: Vehicle controller

- Status: accepted
- Date: 2026-11-11

## Context

The player drives four vehicles (starter car, pickup, heavy truck, crane truck) between Town and the lakes, and a tow truck brings a vehicle home (PRD 8.2, 8.3). `CLAUDE.md` section 3.3 asked for one decision between the `ecctrl` vehicle controller and Rapier's `DynamicRayCastVehicleController`. The world already runs Rapier through `@react-three/rapier` 2.2.0 (`docs/adr/0003-lightweight-rendering.md`), and every new package needs a supply chain check.

## Decision

1. **Manual driving uses Rapier's `DynamicRayCastVehicleController`**, created from the physics world of `@react-three/rapier` (`world.createVehicleController`). One ray per wheel, springs, engine force, brakes, and tire grip per vehicle class, with the handling constants in `apps/web/src/systems/driving/vehicle-specs.ts` (client presentation, not game data). No extra package: `ecctrl` would add a dependency for a character controller the game does not need for vehicles.
2. **"Drive for me" is a kinematic road follower**, not physics: the chassis becomes kinematic and is placed on the road at the normal pace of `DRIVE_SECONDS_PER_KM`, on `terrainHeight`. It cannot crash, costs almost nothing per frame, and serves keyboard less play, phones, and accessibility.
3. **The chain stays the source of truth.** The trip state machine (`systems/driving/trip-machine.ts`) waits at the road start while `travel` is pending, drives once it is mined, shows the arrival only when the vehicle reached the area and the chain time passed `arrivalTime`, and resumes after a reload at the share of the trip the chain time gives (plan ruling 2). Towing is the tow truck pulling the vehicle home at the tow pace.
4. **Frame cost.** The controller steps in `useBeforePhysicsStep` without React state; telemetry for the HUD and the camera is read from refs. The vehicle bodies are low poly placeholders until the vehicle models of asset batches A and B arrive through the manifest.

## Consequences

- A vehicle that leaves the road far behind can be reset to the nearest road point; the chain never depends on where the vehicle is.
- On the low quality preset, or when the physics step would cost too much, "Drive for me" is the fallback that always works.
- Wheel rays exclude dynamic bodies and sensors, so the vehicle never drives on itself.
