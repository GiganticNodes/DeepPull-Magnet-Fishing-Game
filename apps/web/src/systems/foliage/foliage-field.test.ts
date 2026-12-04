import { describe, expect, it } from 'vitest';

import {
  FoliageField,
  createContact,
  overlapShare,
  plantsOf,
  type FoliagePlant,
} from './foliage-field.ts';

const BUSH: FoliagePlant = { x: 10, y: 2, z: -4, radius: 0.8, height: 1.2, kind: 'bush' };
const REEDS: FoliagePlant = { x: 30, y: 0, z: 0, radius: 0.6, height: 1.8, kind: 'reeds' };

describe('how deep a body stands in a plant', () => {
  it('is whole inside the leaves, nothing beyond them, and falls off between', () => {
    expect(overlapShare(0, 0.8, 0.3)).toBe(1);
    expect(overlapShare(0.5, 0.8, 0.3)).toBe(1);
    expect(overlapShare(1.1, 0.8, 0.3)).toBe(0);
    expect(overlapShare(2, 0.8, 0.3)).toBe(0);
    const edge = overlapShare(0.8, 0.8, 0.3);
    expect(edge).toBeGreaterThan(0.3);
    expect(edge).toBeLessThan(0.7);
  });
});

describe('the foliage field', () => {
  it('finds the plant a body stands in, by kind and place', () => {
    const field = new FoliageField();
    field.set('a', plantsOf([BUSH, REEDS]));
    expect(field.size).toBe(2);
    const contact = field.contact(10.1, 2, -4, 0.3, createContact());
    expect(contact.kind).toBe('bush');
    expect(contact.share).toBe(1);
    expect(contact.height).toBeCloseTo(1.2);
    expect(field.contact(30, 0, 0.2, 0.3, createContact()).kind).toBe('reeds');
    expect(field.contact(20, 0, 0, 0.3, createContact()).kind).toBeUndefined();
  });

  it('finds plants across the cells of its grid', () => {
    const field = new FoliageField();
    // Just over a cell border from the body.
    field.set('a', plantsOf([{ ...BUSH, x: 3.9, z: 0 }]));
    expect(field.contact(4.3, 2, 0, 0.3, createContact()).share).toBeGreaterThan(0);
    expect(field.contact(-0.1, 2, 0, 0.3, createContact()).share).toBe(0);
  });

  it('ignores plants out of reach above or below the body', () => {
    const field = new FoliageField();
    field.set('a', plantsOf([BUSH]));
    // On a deck 3 m over the bush, and below its base.
    expect(field.contact(10, 6.5, -4, 0.3, createContact()).share).toBe(0);
    expect(field.contact(10, 0, -4, 0.3, createContact()).share).toBe(0);
  });

  it('takes a source out only while it still holds the same plants', () => {
    const field = new FoliageField();
    const releaseOld = field.set('scatter', plantsOf([BUSH]));
    field.set('scatter', plantsOf([BUSH, REEDS]));
    releaseOld();
    expect(field.size).toBe(2);
    field.set('location', plantsOf([REEDS]));
    field.clear('scatter');
    expect(field.size).toBe(1);
  });
});
