import { describe, expect, it } from 'vitest';

/** Loading three, drei, and Rapier takes a few seconds while the whole pipeline runs. */
const IMPORT_TIMEOUT_MS = 30_000;

/**
 * The slots of the world canvas are the contract between the composition root and the tasks
 * of the open world plan: each task replaces the body of its slot and keeps the file and the
 * exported name. This test fails when one goes missing, and it loads every slot module, so a
 * module that throws on import shows here rather than as a blank world.
 */
describe('world slots', () => {
  it(
    'export the components the world canvas mounts, under their stable names',
    async () => {
      const slots = {
        WorldCanvas: (await import('./WorldCanvas.tsx')).WorldCanvas,
        WorldLayer: (await import('./WorldLayer.tsx')).WorldLayer,
        Region: (await import('./world/Region.tsx')).Region,
        VehicleRig: (await import('../entities/vehicles/VehicleRig.tsx')).VehicleRig,
        TownArea: (await import('./town/TownArea.tsx')).TownArea,
        PlayerRig: (await import('../entities/player/PlayerRig.tsx')).PlayerRig,
        LakeArea: (await import('./lake/LakeArea.tsx')).LakeArea,
        SkyRig: (await import('./sky/SkyRig.tsx')).SkyRig,
        Animals: (await import('../entities/animals/Animals.tsx')).Animals,
        AudioRig: (await import('../systems/audio/AudioRig.tsx')).AudioRig,
        DebugProbe: (await import('../screens/debug/DebugProbe.tsx')).DebugProbe,
        DebugOverlay: (await import('../screens/debug/DebugOverlay.tsx')).DebugOverlay,
      };
      for (const [name, slot] of Object.entries(slots)) {
        expect(typeof slot, name).toBe('function');
      }
    },
    IMPORT_TIMEOUT_MS,
  );
});
