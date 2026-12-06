import { ZONES } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import {
  aimLine,
  blockerLine,
  hintLine,
  hintParts,
  offerLine,
  refusalLine,
  stageLine,
  waitLine,
} from './fishing-text.ts';

const KEYS = { throwKey: 'Space', magnetKey: 'Q', leaveKey: 'T' };

describe('the words of fishing in the world', () => {
  it('says why the throw at the marker cannot go, in one short line', () => {
    expect(blockerLine({ kind: 'noTool' }, 0)).toBe('None of your magnets works here');
    expect(blockerLine({ kind: 'offGrid' }, 0)).toBe('Aim at the open water');
    expect(blockerLine({ kind: 'cable', zone: ZONES[1] }, 0)).toBe('Mid zone: needs cable level 2');
    expect(blockerLine({ kind: 'cooldown', readyAt: 600 }, 0)).toMatch(/^Murky here for /);
    expect(blockerLine({ kind: 'interval', readyAt: 20 }, 0)).toMatch(/^Line settling: /);
    expect(blockerLine({ kind: 'busy' }, 0)).toBe('');
  });

  it('names the keys as a row of key caps', () => {
    expect(hintParts(KEYS, { busy: false, tools: 1 })).toEqual([
      { keys: ['Mouse'], label: 'Aim' },
      { keys: ['Space', 'Click'], label: 'Hold, let go to throw' },
      { keys: ['T'], label: 'Leave' },
    ]);
    expect(hintParts(KEYS, { busy: false, tools: 2 })).toContainEqual({
      keys: ['Q'],
      label: 'Magnet',
    });
    expect(hintParts(KEYS, { busy: true, tools: 2 })).toEqual([
      { keys: ['Space', 'Click'], label: 'Tap to pull' },
    ]);
    expect(hintLine(KEYS, { busy: false, tools: 1 })).toBe(
      'Mouse: Aim, Space or Click: Hold, let go to throw, T: Leave',
    );
  });

  it('says why a throw was refused and what to do about it', () => {
    expect(refusalLine({ kind: 'cooldown', readyAt: 600 }, 0)).toMatch(
      /^Murky here for .+: aim at clear water$/,
    );
    expect(refusalLine({ kind: 'cable', zone: ZONES[1] }, 0)).toBe(
      'Mid zone needs cable level 2: aim nearer',
    );
    expect(refusalLine({ kind: 'interval', readyAt: 20 }, 0)).toMatch(
      /^Line settling: throw again in /,
    );
    expect(refusalLine({ kind: 'offGrid' }, 0)).toBe('Aim at the open water');
    expect(refusalLine({ kind: 'noTool' }, 0)).toBe('None of your magnets works here');
    expect(refusalLine({ kind: 'busy' }, 0)).toBe('Wait for the line to come in');
  });

  it('names the zone and what the player knows of the aimed cell', () => {
    expect(aimLine(0, [])).toBe('Shore');
    expect(aimLine(5 * 12 + 5, ['stuck heavy'])).toBe('Deep · stuck heavy');
    expect(aimLine(undefined, ['x'])).toBe('');
  });

  it('says what a spot offers when fishing cannot start at once', () => {
    expect(offerLine({ kind: 'fish' }, 'Village Pond')).toBe('');
    expect(offerLine({ kind: 'trip', seconds: 36 }, 'Village Pond')).toContain('Village Pond');
    expect(offerLine({ kind: 'setup', arrivalTime: 9 }, 'Village Pond')).toBe(
      'Setting up your gear',
    );
    expect(offerLine({ kind: 'blocked', reason: 'permit' }, 'Forest Lake')).toBe(
      'Forest Lake needs its permit (the Merchant sells it)',
    );
    expect(offerLine({ kind: 'blocked', reason: 'fuel' }, 'Forest Lake')).toBe(
      'Not enough fuel to come here',
    );
    expect(offerLine({ kind: 'away', reason: 'ended' }, 'x')).toBe('The season is over');
    expect(waitLine()).toBe('Wait for the line to come in');
  });

  it('names the line at work without naming an outcome before it is known', () => {
    expect(stageLine('sink', 'hand')).toBe('Sinking');
    expect(stageLine('pull', 'hand')).toBe('Pulling in');
    expect(stageLine('pull', 'winch')).toBe('Winding in');
    expect(stageLine('flight', 'hand')).toBe('');
    expect(stageLine('show', 'hand')).toBe('');
  });
});
