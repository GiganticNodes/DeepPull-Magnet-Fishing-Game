import { CHARACTER_IDS, type CharacterId } from '@deeppull/game-data';
import { afterEach, describe, expect, it } from 'vitest';

import { resetEdgeHints, showPlaceHint, useEdgeHintStore } from '../../state/edge-hint-store.ts';
import { COUNTER_HINT_SHOW_MS } from '../player/edge-hint.ts';
import { closedCounterHint, counterAccess } from './counter-access.ts';
import { CHARACTER_PANELS } from './talk.ts';

const IN_TOWN = { location: 0, onTheRoad: false, ended: false } as const;
const AT_POND = { location: 1, onTheRoad: false, ended: false } as const;
const COUNTER_KEEPERS = CHARACTER_IDS.filter(
  (id): id is Exclude<CharacterId, 'angler'> => id !== 'angler',
);

describe('counterAccess', () => {
  it('opens every counter of Town for a player the chain puts in Town', () => {
    for (const id of COUNTER_KEEPERS) {
      expect(counterAccess(id, IN_TOWN)).toEqual({ kind: 'open', panel: CHARACTER_PANELS[id] });
    }
    expect(counterAccess('streetVendor', IN_TOWN)).toEqual({ kind: 'open', panel: 'stall' });
  });

  it('keeps the counters shut, and says why, for a player whose last trip went to a lake', () => {
    // The open world lets the player drive into Town without a trip; the chain still says
    // Village Pond, and requestPurchase would revert with NotInTown.
    const stall = counterAccess('streetVendor', AT_POND);
    expect(stall).toEqual({
      kind: 'closed',
      panel: 'stall',
      reason: 'away',
      hint: 'Your last trip went to Village Pond. Travel to Town from the map to buy hats, vests, and boots.',
    });
    for (const id of COUNTER_KEEPERS) {
      const access = counterAccess(id, { ...AT_POND, location: 3 });
      expect(access.kind).toBe('closed');
      if (access.kind !== 'closed') continue;
      expect(access.reason).toBe('away');
      expect(access.hint).toMatch(
        /^Your last trip went to City River\. Travel to Town from the map to /,
      );
    }
  });

  it('waits for the arrival while a trip is under way', () => {
    const access = counterAccess('mechanic', { location: 0, onTheRoad: true, ended: false });
    expect(access).toMatchObject({ kind: 'closed', panel: 'workshop', reason: 'traveling' });
  });

  it('keeps only the museum open after the season end', () => {
    const ended = { location: 2, onTheRoad: false, ended: true } as const;
    expect(counterAccess('curator', ended)).toEqual({ kind: 'open', panel: 'museum' });
    expect(counterAccess('streetVendor', ended)).toMatchObject({
      kind: 'closed',
      reason: 'ended',
      hint: 'The season is over. Only the museum is still open.',
    });
  });

  it('gives the angler no counter anywhere', () => {
    expect(counterAccess('angler', IN_TOWN)).toEqual({ kind: 'none' });
    expect(counterAccess('angler', AT_POND)).toEqual({ kind: 'none' });
  });

  it('writes the hints without an em dash', () => {
    for (const id of COUNTER_KEEPERS) {
      for (const reason of ['away', 'traveling', 'ended'] as const) {
        expect(closedCounterHint(id, reason, 4)).not.toContain(String.fromCharCode(0x2014));
      }
    }
  });
});

describe('showPlaceHint', () => {
  afterEach(() => {
    resetEdgeHints();
  });

  it('shows a counter hint at once, for longer than an edge hint', () => {
    showPlaceHint(0, 'first', 1_000);
    showPlaceHint(0, 'second', 1_200);
    expect(useEdgeHintStore.getState().hint).toEqual({
      place: 0,
      text: 'second',
      shownAt: 1_200,
      holdMs: COUNTER_HINT_SHOW_MS,
    });
  });
});
