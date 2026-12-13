import { describe, expect, it } from 'vitest';

import {
  aimLine,
  beginnerLuckLine,
  blockerLine,
  hintLine,
  hintParts,
  offerLine,
  reachLine,
  readyLine,
  refusalLine,
  settleWait,
  stageLine,
  waitLine,
} from './fishing-text.ts';

const KEYS = { throwKey: 'Space', magnetKey: 'Q', leaveKey: 'T' };

describe('the words of fishing in the world', () => {
  it('counts down the beginner luck of the first 15 casts, then says nothing', () => {
    expect(beginnerLuckLine(0)).toBe('Beginner luck: 15 casts left');
    expect(beginnerLuckLine(14)).toBe('Beginner luck: 1 cast left');
    expect(beginnerLuckLine(15)).toBe('');
    expect(beginnerLuckLine(400)).toBe('');
  });

  it('says why the throw at the marker cannot go, in one short line', () => {
    expect(blockerLine({ kind: 'noTool' }, 0)).toBe('None of your magnets works here');
    expect(blockerLine({ kind: 'offGrid' }, 0)).toBe('Aim at the open water');
    expect(blockerLine({ kind: 'reach', needed: 2 }, 0)).toBe(
      'Out of reach: Cable level 2 reaches further',
    );
    expect(blockerLine({ kind: 'reach', needed: undefined }, 0)).toBe(
      'Out of reach: walk along the bank',
    );
    expect(blockerLine({ kind: 'interval', readyAt: 20 }, 0)).toMatch(/^Line settling: /);
    expect(blockerLine({ kind: 'busy' }, 0)).toBe('');
  });

  it('names the keys as a row of key caps', () => {
    expect(hintParts(KEYS, { busy: false, tools: 1 })).toEqual([
      { keys: ['Mouse'], label: 'Aim' },
      { keys: ['Space', 'Click'], label: 'Throw' },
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
      'Mouse: Aim, Space or Click: Throw, T: Leave',
    );
  });

  it('says why a throw was refused and what to do about it', () => {
    expect(refusalLine({ kind: 'reach', needed: 3 }, 0)).toBe(
      'Out of reach: Cable level 3 reaches further',
    );
    expect(reachLine(undefined)).toBe('Out of reach: walk along the bank');
    expect(refusalLine({ kind: 'interval', readyAt: 20 }, 0)).toMatch(
      /^Line settling: throw again in /,
    );
    expect(refusalLine({ kind: 'offGrid' }, 0)).toBe('Aim at the open water');
    expect(refusalLine({ kind: 'noTool' }, 0)).toBe('None of your magnets works here');
    expect(refusalLine({ kind: 'busy' }, 0)).toBe('Wait for the line to come in');
  });

  it('counts the settling line down in whole seconds, rounded up, and never says "0 s"', () => {
    const settling = { kind: 'interval', readyAt: 100 } as const;
    expect(refusalLine(settling, 90)).toBe('Line settling: throw again in 10 s');
    expect(blockerLine(settling, 90)).toBe('Line settling: 10 s');
    // A chain time between whole seconds still has the rest of that second to wait.
    expect(refusalLine(settling, 99.2)).toBe('Line settling: throw again in 1 s');
    expect(blockerLine(settling, 99.999)).toBe('Line settling: 1 s');
    expect(settleWait(100, 98.5)).toBe('2 s');
    // The moment the chain allows the throw the line is gone, also for a refusal or a blocker
    // read a tick earlier that is still on screen.
    for (const now of [100, 100.4, 101, 130]) {
      expect(refusalLine(settling, now)).toBe('');
      expect(blockerLine(settling, now)).toBe('');
      expect(settleWait(100, now)).toBeUndefined();
    }
    for (let now = 80; now < 100; now += 0.1) {
      expect(refusalLine(settling, now)).not.toMatch(/ 0 s$/);
      expect(refusalLine(settling, now)).not.toBe('');
    }
  });

  it('names the zone and what the player knows of the aimed cell', () => {
    expect(aimLine(0, [])).toBe('Shore');
    expect(aimLine(5 * 12 + 5, ['stuck heavy'])).toBe('Deep · stuck heavy');
    expect(aimLine(undefined, ['x'])).toBe('');
  });

  it('says what a spot offers when fishing cannot start at once', () => {
    expect(offerLine({ kind: 'fish' }, 'Village Pond')).toBe('');
    // A trip started at the shore raises no banner: the fish prompt counts down (bug 132).
    expect(offerLine({ kind: 'trip', seconds: 36 }, 'Village Pond')).toBe('');
    expect(offerLine({ kind: 'setup', arrivalTime: 9 }, 'Village Pond')).toBe('');
    expect(offerLine({ kind: 'blocked', reason: 'vehicle' }, 'Forest Lake')).toBe(
      'Forest Lake is closed to your vehicle',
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

describe('the throw hint while the line settles (finding 6)', () => {
  it('counts down on the throw, and says throw once the interval has passed', () => {
    expect(hintParts(KEYS, { busy: false, tools: 1, settle: '3 s' })).toContainEqual({
      keys: [KEYS.throwKey, 'Click'],
      label: 'Throw in 3 s',
    });
    expect(hintParts(KEYS, { busy: false, tools: 1, settle: undefined })).toContainEqual({
      keys: [KEYS.throwKey, 'Click'],
      label: 'Throw',
    });
  });
});

describe('a press at the shore that came too early (New B)', () => {
  it('says once that the fish key works now, and starts nothing', () => {
    expect(readyLine()).toBe('You can fish now');
    expect(offerLine({ kind: 'sending' }, 'Village Pond')).toBe('');
  });
});
