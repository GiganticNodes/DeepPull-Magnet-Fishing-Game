import { tutorialCue } from '@deeppull/game-data';
import { beforeEach, describe, expect, it } from 'vitest';

import { useSubtitleStore } from '../interaction/subtitles.ts';
import type { TutorialFacts } from './tutorial.ts';
import { useTutorialStore } from './tutorial-store.ts';

const IN_TOWN: TutorialFacts = {
  live: true,
  traveled: false,
  inTown: true,
  atLake: false,
  results: undefined,
  firstUpgradeAffordable: undefined,
  sold: false,
  upgraded: false,
  registered: false,
  hasFind: false,
};

const NO_RESULTS = { caught: false, empty: false, stuck: false } as const;

let scopes = 0;

function texts(): string[] {
  return useSubtitleStore.getState().queue.map((line) => line.text);
}

describe('the tutorial store', () => {
  beforeEach(() => {
    useSubtitleStore.getState().clear();
    scopes += 1;
    useTutorialStore.getState().enter(`test:${String(scopes)}`, undefined);
  });

  it('calls the player to the pond from Town', () => {
    useTutorialStore.getState().observe(IN_TOWN);
    expect(texts()).toEqual(tutorialCue('drive').lines);
  });

  it('drops the call to the pond once the player traveled, and explains the grid at the lake', () => {
    const { observe } = useTutorialStore.getState();
    observe(IN_TOWN);
    observe({ ...IN_TOWN, traveled: true, inTown: false });
    expect(texts()).toEqual([]);
    observe({ ...IN_TOWN, traveled: true, inTown: false, atLake: true, results: NO_RESULTS });
    expect(texts()).toEqual(tutorialCue('firstCasts').lines);
  });

  it('keeps the result line said at the moment its step completes', () => {
    const { observe } = useTutorialStore.getState();
    const atLake = { ...IN_TOWN, traveled: true, inTown: false, atLake: true };
    observe({ ...atLake, results: NO_RESULTS });
    observe({ ...atLake, results: { ...NO_RESULTS, caught: true } });
    expect(texts()).toEqual([...tutorialCue('firstCasts').lines, ...tutorialCue('caught').lines]);
    // The first Empty completes step 6: the grid lines that still wait leave, the Empty line stays.
    observe({ ...atLake, results: { ...NO_RESULTS, caught: true, empty: true } });
    expect(texts()).toEqual(tutorialCue('empty').lines);
    expect(useTutorialStore.getState().progress.done).toEqual([5, 6]);
  });

  it('explains the strain at the first Stuck, which completes its step at once', () => {
    const { observe } = useTutorialStore.getState();
    const atLake = { ...IN_TOWN, traveled: true, inTown: false, atLake: true };
    observe({ ...atLake, results: NO_RESULTS });
    useSubtitleStore.getState().clear();
    observe({ ...atLake, results: { ...NO_RESULTS, stuck: true } });
    expect(texts()).toEqual(tutorialCue('strain').lines);
  });

  it('drops the call to the merchant once the cargo is sold', () => {
    const { observe } = useTutorialStore.getState();
    const done = {
      ...IN_TOWN,
      traveled: true,
      results: { caught: true, empty: true, stuck: true },
    };
    observe(done);
    observe({ ...done, firstUpgradeAffordable: true });
    expect(texts()).toEqual(tutorialCue('sell').lines);
    observe({ ...done, firstUpgradeAffordable: true, sold: true });
    expect(texts()).toEqual(tutorialCue('upgrade').lines);
  });
});
