import { describe, expect, it } from 'vitest';

import { EXHIBIT_ACTION } from '../../chain/exhibit.ts';
import { OPEN_ACTION } from '../../chain/open-container.ts';
import { PURCHASE_ACTION } from '../../chain/purchase.ts';
import { RECORDS_ACTION, SCORES_ACTION, VERIFY_ACTION } from '../../chain/reveal.ts';
import { SCAN_ACTION } from '../../chain/scan.ts';
import { CAST_ACTION } from '../../systems/fishing-flow.ts';
import { chipReason, describeActivity } from './activity-text.ts';

describe('describeActivity', () => {
  it('follows the line of a cast through its phases', () => {
    expect(describeActivity(CAST_ACTION, 'preparing')).toBe('Casting: winding up');
    expect(describeActivity(CAST_ACTION, 'pending')).toBe('Casting: the magnet sinks');
    expect(describeActivity(CAST_ACTION, 'confirmed')).toBe('Casting: the line tightens');
    expect(describeActivity(CAST_ACTION, 'decrypting')).toBe('Casting: reeling in');
    expect(describeActivity(CAST_ACTION, 'done')).toBe('Casting: done');
  });

  it('names the check of a purchase', () => {
    expect(describeActivity(PURCHASE_ACTION, 'decrypting')).toBe('Buying: checking the payment');
  });

  it('asks for the wallet whatever the action', () => {
    expect(describeActivity('register', 'awaitingSignature')).toBe('Waiting for your wallet');
    expect(describeActivity('topUp', 'awaitingSignature')).toBe('Waiting for your wallet');
  });

  it('has words for the actions of the client', () => {
    for (const action of [
      CAST_ACTION,
      OPEN_ACTION,
      PURCHASE_ACTION,
      SCAN_ACTION,
      'travel',
      'tow',
      'sell',
      'map',
      'topUp',
      'register',
      'renew',
      'returnGas',
      'endSession',
      EXHIBIT_ACTION,
      'claimMission',
      'equip',
      SCORES_ACTION,
      RECORDS_ACTION,
      VERIFY_ACTION,
    ]) {
      expect(describeActivity(action, 'pending')).not.toMatch(/^Working/);
    }
  });

  it('says that a failed action did not go through', () => {
    expect(describeActivity('sell', 'failed')).toBe('Selling: did not go through');
  });

  it('falls back to plain words for an action it does not know', () => {
    expect(describeActivity('somethingNew', 'pending')).toBe('Working: waiting for the block');
  });
});

describe('the reason of a failure', () => {
  it('fits the chip: the first sentence, lower case, no full stop', () => {
    expect(chipReason('The line is still coming in. Cast again in a moment.')).toBe(
      'the line is still coming in',
    );
    expect(chipReason('  ')).toBe('');
    expect(describeActivity(CAST_ACTION, 'failed', 'The line is still coming in.')).toBe(
      'Casting: the line is still coming in',
    );
    expect(describeActivity(CAST_ACTION, 'failed', '')).toBe(
      describeActivity(CAST_ACTION, 'failed'),
    );
  });
});
