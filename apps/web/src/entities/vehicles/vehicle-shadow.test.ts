import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * The player's vehicle casts its shadow. The driver seated inside (`DriverFigure`, the player
 * model with its shadows on) always casts; were the vehicle's own model left out of the shadow
 * map, the only shadow beside the car would be a person standing on the ground. The on foot
 * figure hangs under a group that is disabled while the player drives, so it casts nothing then.
 * This test reads the sources: the props live in JSX.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (file: string): string => readFileSync(path.resolve(HERE, file), 'utf8');

/** The opening tag of the first JSX element named `name` in `source`. */
function openingTag(source: string, name: string): string {
  const start = source.indexOf(`<${name}`);
  expect(start, `<${name}> in the source`).toBeGreaterThanOrEqual(0);
  const end = source.indexOf('>', start);
  return source.slice(start, end + 1);
}

describe('the shadow of the player in the vehicle', () => {
  it('casts the vehicle model, as the placeholder body does', () => {
    const tag = openingTag(read('VehicleModel.tsx'), 'ModelSlot');
    expect(tag).toMatch(/\bcastShadows\b(?!\s*=\s*\{false\})/);
  });

  it('casts the seated driver only with the vehicle around it', () => {
    // The driver is the player model, whose figure casts shadows.
    expect(read('../player/PlayerModel.tsx')).toMatch(/castShadows:\s*true/);
    expect(read('DriverFigure.tsx')).toMatch(/<PlayerModel\b/);
  });

  it('hides the on foot figure while the player drives', () => {
    const rig = read('../player/PlayerRig.tsx');
    expect(rig).toMatch(/const onFoot = mode === 'onFoot'/);
    expect(openingTag(rig, 'Group ref={figure}')).toContain('visible={onFoot}');
  });
});
