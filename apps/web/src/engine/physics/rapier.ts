import type * as RapierModule from '@dimforge/rapier3d-compat';

/**
 * Rapier, standalone (ADR 0010): the same `@dimforge/rapier3d-compat` 0.19.2 that
 * `@react-three/rapier` 2.2 ran before the migration, so the vehicle controller of ADR 0006 and
 * the character controller behave as they did. The compat build carries its WebAssembly inline;
 * `loadRapier` imports and initializes it once per page, in its own chunk.
 */

export type Rapier = typeof RapierModule;
export type RapierWorld = RapierModule.World;
export type RapierRigidBody = RapierModule.RigidBody;
export type RapierCollider = RapierModule.Collider;
export type RapierColliderDesc = RapierModule.ColliderDesc;
export type RapierVector = RapierModule.Vector;
export type RapierRotation = RapierModule.Rotation;

let loading: Promise<Rapier> | undefined;

/** Rapier, initialized. The first call starts the import; every call returns the same promise. */
export function loadRapier(): Promise<Rapier> {
  loading ??= import('@dimforge/rapier3d-compat').then(async (module) => {
    await module.init();
    return module;
  });
  return loading;
}

/**
 * The world settings of `@react-three/rapier` 2.2's `Physics` defaults, which the game ran with
 * before the migration. Changing one changes how the vehicles and the player move.
 */
export const WORLD_SETTINGS = {
  gravity: { x: 0, y: -9.81, z: 0 },
  numSolverIterations: 4,
  numInternalPgsIterations: 1,
  normalizedAllowedLinearError: 0.001,
  minIslandSize: 128,
  maxCcdSubsteps: 1,
  normalizedPredictionDistance: 0.002,
  lengthUnit: 1,
  contactNaturalFrequency: 30,
} as const;

/** A new physics world with the settings the game always used. */
export function createWorld(rapier: Rapier): RapierWorld {
  const world = new rapier.World({ ...WORLD_SETTINGS.gravity });
  const parameters = world.integrationParameters;
  parameters.numSolverIterations = WORLD_SETTINGS.numSolverIterations;
  parameters.numInternalPgsIterations = WORLD_SETTINGS.numInternalPgsIterations;
  parameters.normalizedAllowedLinearError = WORLD_SETTINGS.normalizedAllowedLinearError;
  parameters.minIslandSize = WORLD_SETTINGS.minIslandSize;
  parameters.maxCcdSubsteps = WORLD_SETTINGS.maxCcdSubsteps;
  parameters.normalizedPredictionDistance = WORLD_SETTINGS.normalizedPredictionDistance;
  parameters.contact_natural_frequency = WORLD_SETTINGS.contactNaturalFrequency;
  world.lengthUnit = WORLD_SETTINGS.lengthUnit;
  return world;
}
