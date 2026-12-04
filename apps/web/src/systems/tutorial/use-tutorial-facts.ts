import { seasonPhase } from '@deeppull/fhe-client';
import { CAST_RESULT, MAIN_PROGRESSION, shopItemBySku } from '@deeppull/game-data';
import { useMemo } from 'react';

import { useGame } from '../../app/GameContext.tsx';
import { usePlay } from '../../app/PlayContext.tsx';
import { useChainNow } from '../../chain/use-chain-now.ts';
import { useRecordBook } from '../../chain/use-record-book.ts';
import { useCargo, useCoins } from '../../chain/use-secrets.ts';
import { exhibitable } from '../../knowledge/museum.ts';
import type { OwnRecord } from '../../state/record-book.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { locationOf } from '../travel.ts';
import type { ResultsSeen, TutorialFacts } from './tutorial.ts';

/** The price of the first purchase of the main progression (PRD 9.2): the rope magnet level 2. */
export const FIRST_UPGRADE_PRICE = BigInt(
  MAIN_PROGRESSION[0] === undefined ? 0 : shopItemBySku(MAIN_PROGRESSION[0]).price,
);

const STUCK_RESULTS: ReadonlySet<number> = new Set([
  CAST_RESULT.stuckAlmost,
  CAST_RESULT.stuckHeavy,
  CAST_RESULT.stuckImmovable,
]);

/** Which results the records show. Holes of a book that is still filling are skipped. */
export function resultsSeen(records: readonly OwnRecord[]): ResultsSeen {
  return {
    caught: records.some((record) => record.result === CAST_RESULT.caught),
    empty: records.some((record) => record.result === CAST_RESULT.empty),
    stuck: records.some((record) => STUCK_RESULTS.has(record.result)),
  };
}

/**
 * True when the starter car holds a haul that, sold, pays for the first upgrade with the coins.
 * Without cargo there is nothing to sell (coins from a mission alone do not call for the sell
 * cue). Undefined while either is still being decrypted.
 */
export function affordsFirstUpgrade(
  coins: bigint | undefined,
  cargoValue: bigint | undefined,
): boolean | undefined {
  if (coins === undefined || cargoValue === undefined) return undefined;
  return cargoValue > 0n && coins + cargoValue >= FIRST_UPGRADE_PRICE;
}

/**
 * What the tutorial watches, from the public profile, the world, and the player's own records
 * and balances. Mount it below the permit gate: the balances are decrypted for the wallet, and
 * like everything decrypted they stay in memory.
 */
export function useTutorialFacts(): TutorialFacts {
  const { instance } = useGame();
  const { profile } = usePlay();
  const now = useChainNow();
  const book = useRecordBook();
  const coins = useCoins();
  // The first upgrade is bought with the starter car's first hauls.
  const cargo = useCargo(1);
  const mode = useWorldStore((state) => state.mode);
  const area = useWorldStore((state) => state.area);

  const live = seasonPhase(instance, now) === 'running';
  const location = locationOf(profile);
  const traveled = profile.trips > 0 || location !== 0 || profile.casts > 0;
  const onFoot = mode === 'onFoot';
  const results = useMemo(
    () => (book.ready ? resultsSeen(book.records) : undefined),
    [book.ready, book.records],
  );
  const hasFind = useMemo(
    () => exhibitable(book.records, profile).some((find) => find.status === 'ready'),
    [book.records, profile],
  );
  const affordable = affordsFirstUpgrade(coins.value, cargo.value?.value);

  return useMemo(
    () => ({
      live,
      traveled,
      inTown: onFoot && area === 0,
      atLake: onFoot && area !== 0 && area !== 'road',
      results,
      firstUpgradeAffordable: affordable,
      sold: profile.sales > 0,
      upgraded: profile.magnetLevel[0] >= 2,
      registered: profile.exhibits > 0,
      hasFind,
    }),
    [
      live,
      traveled,
      onFoot,
      area,
      results,
      affordable,
      profile.sales,
      profile.magnetLevel,
      profile.exhibits,
      hasFind,
    ],
  );
}
