import { describe, expect, it } from 'vitest';

import {
  CHARACTER_IDS,
  CHARACTERS,
  DIALOGUE,
  MAX_LINE_LENGTH,
  MISSIONS,
  SHOP_ITEMS,
  TIER_INDICES,
  TIP_IDS,
  TUTORIAL_SCRIPT,
  TUTORIAL_STEPS,
  isTutorialStep,
  kidMissionLine,
  mechanicFamilyOf,
  tutorialCue,
} from '../src/index.ts';

/** Every line of the dialogue and the tutorial, with where it comes from. */
function allLines(): { readonly where: string; readonly text: string }[] {
  const lines: { where: string; text: string }[] = [];
  const add = (where: string, value: unknown): void => {
    if (typeof value === 'string') {
      lines.push({ where, text: value });
    } else if (Array.isArray(value)) {
      value.forEach((entry, index) => {
        add(`${where}[${index}]`, entry);
      });
    } else if (typeof value === 'object' && value !== null) {
      for (const [key, entry] of Object.entries(value)) {
        if (key !== 'id') add(`${where}.${key}`, entry);
      }
    }
  };
  add('DIALOGUE', DIALOGUE);
  for (const cue of TUTORIAL_SCRIPT) add(`TUTORIAL_SCRIPT.${cue.id}`, cue.lines);
  return lines;
}

describe('characters', () => {
  it('lists the seven characters of PRD 5.4, each with a name and a place', () => {
    expect(CHARACTER_IDS).toEqual([
      'merchant',
      'mechanic',
      'fuelAttendant',
      'curator',
      'streetVendor',
      'kid',
      'angler',
    ]);
    for (const id of CHARACTER_IDS) {
      expect(CHARACTERS[id].id).toBe(id);
      expect(CHARACTERS[id].name.length).toBeGreaterThan(0);
      expect(CHARACTERS[id].place.length).toBeGreaterThan(0);
    }
  });

  it('gives every character a greeting and its idle lines', () => {
    for (const id of CHARACTER_IDS) {
      expect(DIALOGUE[id].greeting.length).toBeGreaterThan(0);
      expect(DIALOGUE[id].idle.length).toBeGreaterThan(0);
    }
    // PRD 5.4 counts the idle lines of the Town characters.
    expect(DIALOGUE.merchant.idle).toHaveLength(4);
    expect(DIALOGUE.mechanic.idle).toHaveLength(4);
    expect(DIALOGUE.fuelAttendant.idle).toHaveLength(3);
    expect(DIALOGUE.curator.idle).toHaveLength(4);
    expect(DIALOGUE.streetVendor.idle).toHaveLength(3);
  });

  it('gives the merchant a reaction to every tier sold and a first sale tip', () => {
    expect(DIALOGUE.merchant.tierSold).toHaveLength(TIER_INDICES.length);
    expect(new Set(DIALOGUE.merchant.tierSold).size).toBe(TIER_INDICES.length);
    expect(DIALOGUE.merchant.firstSaleTip.length).toBeGreaterThan(0);
  });

  it('gives the mechanic a line for every family the mechanic sells', () => {
    const mechanicItems = SHOP_ITEMS.filter((item) => item.seller === 'mechanic');
    expect(mechanicItems.length).toBeGreaterThan(0);
    for (const item of mechanicItems) {
      const family = mechanicFamilyOf(item.sku);
      expect(family, item.label).toBeDefined();
      if (family !== undefined) expect(DIALOGUE.mechanic.upgrade[family].length).toBeGreaterThan(0);
    }
  });

  it('leaves what others sell to them', () => {
    for (const item of SHOP_ITEMS.filter((candidate) => candidate.seller !== 'mechanic')) {
      expect(mechanicFamilyOf(item.sku), item.label).toBeUndefined();
    }
  });

  it('gives the fuel attendant the low fuel and tow lines, and the curator the museum lines', () => {
    expect(DIALOGUE.fuelAttendant.lowFuel.length).toBeGreaterThan(0);
    expect(DIALOGUE.fuelAttendant.tow.length).toBeGreaterThan(0);
    expect(DIALOGUE.curator.firstDiscovery.length).toBeGreaterThan(0);
    expect(DIALOGUE.curator.setCompleted.length).toBeGreaterThan(0);
  });

  it('gives the kid one line per mission and a claim line', () => {
    expect(DIALOGUE.kid.missions).toHaveLength(MISSIONS.length);
    for (const mission of MISSIONS) expect(kidMissionLine(mission.id).length).toBeGreaterThan(0);
    expect(() => kidMissionLine(MISSIONS.length)).toThrow(RangeError);
    expect(DIALOGUE.kid.claim.length).toBeGreaterThan(0);
  });

  it('gives the angler six different tips', () => {
    expect(DIALOGUE.angler.tips.map((tip) => tip.id)).toEqual([...TIP_IDS]);
    expect(new Set(DIALOGUE.angler.tips.map((tip) => tip.text)).size).toBe(6);
  });
});

describe('tutorial script', () => {
  it('covers steps 5 to 10 of PRD 8.19 in order', () => {
    expect(TUTORIAL_STEPS).toEqual([5, 6, 7, 8, 9, 10]);
    const steps = TUTORIAL_SCRIPT.map((cue) => cue.step);
    expect(new Set(steps)).toEqual(new Set(TUTORIAL_STEPS));
    expect([...steps].sort((a, b) => a - b)).toEqual(steps);
  });

  it('lets the angler lead, the mechanic sell the upgrade, and the curator invite', () => {
    expect(tutorialCue('drive').speaker).toBe('angler');
    expect(tutorialCue('strain').speaker).toBe('angler');
    expect(tutorialCue('upgrade').speaker).toBe('mechanic');
    expect(tutorialCue('museum').speaker).toBe('curator');
  });

  it('explains the grid, the reach from the bank, and the three strain levels, and no murky cells', () => {
    const firstCasts = tutorialCue('firstCasts').lines.join(' ');
    expect(firstCasts).toMatch(/grid/);
    // The cable reaches from where the player stands (ADR 0016), not by zone.
    expect(firstCasts).toMatch(/where you stand/);
    expect(firstCasts).toMatch(/Walk the bank/);
    expect(firstCasts).not.toMatch(/need a longer cable/);
    expect(firstCasts).not.toMatch(/murky|minutes/);
    expect(DIALOGUE.angler.tips.find((tip) => tip.id === 'drift')?.text).toMatch(/same spot/i);
    expect(tutorialCue('strain').lines.join(' ')).toMatch(/Almost, Heavy, Immovable/);
  });

  it('has unique cue ids with at least one line each', () => {
    expect(new Set(TUTORIAL_SCRIPT.map((cue) => cue.id)).size).toBe(TUTORIAL_SCRIPT.length);
    for (const cue of TUTORIAL_SCRIPT) expect(cue.lines.length).toBeGreaterThan(0);
  });

  it('knows its steps', () => {
    expect(isTutorialStep(5)).toBe(true);
    expect(isTutorialStep(10)).toBe(true);
    expect(isTutorialStep(4)).toBe(false);
    expect(isTutorialStep('6')).toBe(false);
  });
});

describe('every line', () => {
  it('is one short line of plain text', () => {
    const lines = allLines();
    expect(lines.length).toBeGreaterThan(50);
    for (const { where, text } of lines) {
      expect(text.trim(), where).toBe(text);
      expect(text.length, where).toBeGreaterThan(0);
      expect(text.length, where).toBeLessThanOrEqual(MAX_LINE_LENGTH);
      expect(text, where).not.toMatch(/\n/);
      expect(text.includes(String.fromCodePoint(0x2014)), where).toBe(false);
    }
  });
});
