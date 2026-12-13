import { useSecretValues } from '@deeppull/fhe-client';
import type { ToolClass } from '@deeppull/game-data';
import { useQueries, useQuery } from '@tanstack/react-query';

import { PLAYER_REFRESH_MS } from '../app/config.ts';
import { useGame } from '../app/GameContext.tsx';
import { usePlay } from '../app/PlayContext.tsx';

/**
 * The encrypted state of the player, decrypted for the wallet. These hooks read the handles
 * from the contract and decrypt them with the permit of the wallet, so they belong below the
 * permit gate. The values stay in memory.
 */

/** A decrypted value: undefined while it is read or decrypted. */
export interface Secret<T> {
  readonly value: T | undefined;
  readonly isError: boolean;
  /** True when the decryption failed because the Zama network did not answer in time. */
  readonly isSlow?: boolean;
  /** Decrypts again now instead of at the next automatic try. */
  readonly retry?: () => void;
}

/** The coin balance of the player. */
export function useCoins(): Secret<bigint> {
  const { client, instance } = useGame();
  const { wallet } = usePlay();
  const handle = useQuery({
    queryKey: ['coins-handle', instance.game, wallet],
    queryFn: () => client.read('coinsOf', [wallet]),
    refetchInterval: PLAYER_REFRESH_MS,
  });
  const secret = useSecretValues(instance.game, [handle.data]);
  return {
    value: secret.values?.[0],
    isError: secret.isError || handle.isError,
    isSlow: secret.isSlow,
    retry: secret.retry,
  };
}

/** What the hold of a vehicle carries. */
export interface Cargo {
  readonly grams: bigint;
  /** Sale value in coins. Unopened containers count as nothing. */
  readonly value: bigint;
}

/** The cargo of one vehicle of the player. */
export function useCargo(vehicleClass: ToolClass): Secret<Cargo> {
  const { client, instance } = useGame();
  const { wallet } = usePlay();
  const handles = useQuery({
    queryKey: ['cargo-handles', instance.game, wallet, vehicleClass],
    queryFn: () => client.read('cargoOf', [wallet, vehicleClass]),
    refetchInterval: PLAYER_REFRESH_MS,
  });
  const secret = useSecretValues(instance.game, [handles.data?.[0], handles.data?.[1]]);
  const [grams, value] = secret.values ?? [];
  return {
    value: grams === undefined || value === undefined ? undefined : { grams, value },
    isError: secret.isError || handles.isError,
    isSlow: secret.isSlow,
    retry: secret.retry,
  };
}

/**
 * The cargo of several vehicles at once, in the order given: one decryption for all of them.
 * It shares its reads with `useCargo`.
 */
export function useCargoes(vehicleClasses: readonly ToolClass[]): Secret<readonly Cargo[]> {
  const { client, instance } = useGame();
  const { wallet } = usePlay();
  const handles = useQueries({
    queries: vehicleClasses.map((vehicleClass) => ({
      queryKey: ['cargo-handles', instance.game, wallet, vehicleClass],
      queryFn: () => client.read('cargoOf', [wallet, vehicleClass]),
      refetchInterval: PLAYER_REFRESH_MS,
    })),
  });
  const secret = useSecretValues(
    instance.game,
    handles.flatMap((query) => [query.data?.[0], query.data?.[1]]),
  );
  const values = secret.values;
  return {
    value:
      values === undefined
        ? undefined
        : vehicleClasses.map((_, index) => ({
            grams: values[index * 2] ?? 0n,
            value: values[index * 2 + 1] ?? 0n,
          })),
    isError: secret.isError || handles.some((query) => query.isError),
    isSlow: secret.isSlow,
    retry: secret.retry,
  };
}
