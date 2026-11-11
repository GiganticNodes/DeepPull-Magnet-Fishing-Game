import { useGameDecryption } from '@deeppull/fhe-client';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Address } from 'viem';

import { SHARED_LAKE_REFRESH_MS } from '../app/config.ts';
import { useGame } from '../app/GameContext.tsx';
import { usePlay } from '../app/PlayContext.tsx';
import type { RevealedValues } from '../knowledge/verify.ts';
import { describeFailure } from './errors.ts';
import type { GameClient } from './game-client.ts';
import {
  publishScores,
  recordHandles,
  revealNextBatch,
  revealScores,
  revealedValues,
  verifyOnChain,
  type RevealState,
  type ScoreSteps,
} from './reveal.ts';
import { isBusy, type TransactionState } from './transaction-machine.ts';
import { usePlayerRefresh } from './use-player.ts';
import { useTransactionMachine } from './use-transaction.ts';

/**
 * The season reveal for the screens. Everything read here is public: the reveal progress, the
 * final scores once they are published, and the cast records once they are revealed.
 */

/** The first element of the query keys of the reveal: a refresh after any move reads them again. */
export const REVEAL_QUERY_KEY = 'reveal';

async function readRevealState(client: GameClient): Promise<RevealState> {
  const [scoresRevealed, scoresPublished] = await client.read('revealState', []);
  return { scoresRevealed, scoresPublished };
}

/** Whether the scores are revealed and published. Anyone may move them on, so it is polled. */
export function useRevealState() {
  const { client, instance } = useGame();
  return useQuery({
    queryKey: [REVEAL_QUERY_KEY, 'state', instance.game],
    queryFn: () => readRevealState(client),
    refetchInterval: SHARED_LAKE_REFRESH_MS,
  });
}

/** How far the cast records of one player are revealed. */
export interface RecordProgress {
  readonly player: Address;
  /** Records 0 to `revealed - 1` are public. */
  readonly revealed: bigint;
  readonly total: bigint;
}

/** The record reveal progress of every player, in the order given. */
export function useRecordProgress(players: readonly Address[] | undefined) {
  const { client, instance } = useGame();
  return useQuery({
    queryKey: [REVEAL_QUERY_KEY, 'records', instance.game, players],
    queryFn: () =>
      Promise.all(
        (players ?? []).map(async (player): Promise<RecordProgress> => {
          const [revealed, total] = await Promise.all([
            client.read('recordsRevealedOf', [player]),
            client.read('recordCount', [player]),
          ]);
          return { player, revealed, total };
        }),
      ),
    enabled: players !== undefined,
    refetchInterval: SHARED_LAKE_REFRESH_MS,
  });
}

/**
 * The final earnings of every player, read only once the scores are published: before that the
 * contract holds no final score, and the earnings are nobody's business but their owner's.
 */
export function useFinalScores(players: readonly Address[] | undefined, published: boolean) {
  const { client, instance } = useGame();
  return useQuery({
    queryKey: [REVEAL_QUERY_KEY, 'scores', instance.game, players],
    queryFn: () =>
      Promise.all(
        (players ?? []).map(async (player) => ({
          player,
          earnings: await client.read('finalEarningsOf', [player]),
        })),
      ),
    enabled: published && players !== undefined,
    staleTime: 'static',
  });
}

/**
 * The score reveal as one action: `revealScores`, then the public decryption of the earnings,
 * then `publishScores`. A reveal that stopped between its steps, in this browser or in anyone
 * else's, is published once per visit as soon as it is seen.
 */
export function useScoreReveal(reveal: RevealState | undefined): {
  readonly state: TransactionState;
  readonly run: () => void;
} {
  const { client, instance } = useGame();
  const { account } = usePlay();
  const decryption = useGameDecryption(instance.game);
  const refresh = usePlayerRefresh();
  const { state, machine } = useTransactionMachine();
  /** True once this visit worked on the scores: the resume below runs at most once. */
  const attempted = useRef(false);

  const steps = useMemo<ScoreSteps>(
    () => ({
      reveal: () => client.write(account, 'revealScores', []),
      confirm: (hash) => client.confirm(hash),
      readState: () => readRevealState(client),
      earningsHandles: async () => {
        const count = Number(await client.read('playerCount', []));
        const players = await Promise.all(
          Array.from({ length: count }, (_, index) => client.read('playerAt', [BigInt(index)])),
        );
        return Promise.all(players.map((player) => client.read('lifetimeEarningsOf', [player])));
      },
      prove: (handles) => decryption.provePublicValues(handles),
      publish: async (abiEncodedCleartexts, decryptionProof) => {
        const hash = await client.write(account, 'publishScores', [
          abiEncodedCleartexts,
          decryptionProof,
        ]);
        await client.confirm(hash);
      },
      describeFailure,
    }),
    [client, account, decryption],
  );

  const run = useCallback(() => {
    if (reveal === undefined || reveal.scoresPublished || isBusy(machine.getState())) return;
    attempted.current = true;
    const flow = reveal.scoresRevealed
      ? publishScores(machine, steps)
      : revealScores(machine, steps);
    void flow.then(refresh);
  }, [reveal, machine, steps, refresh]);

  useEffect(() => {
    if (reveal?.scoresRevealed !== true || reveal.scoresPublished || attempted.current) return;
    run();
  }, [reveal, run]);

  return { state, run };
}

/** The record reveal: one batch at a time, for any player. */
export function useRecordReveal(): {
  readonly state: TransactionState;
  /** The player of the running or the last batch. */
  readonly player: Address | undefined;
  readonly reveal: (player: Address) => void;
} {
  const { client } = useGame();
  const { account } = usePlay();
  const refresh = usePlayerRefresh();
  const { state, machine } = useTransactionMachine();
  const [player, setPlayer] = useState<Address>();

  const reveal = useCallback(
    (target: Address) => {
      if (isBusy(machine.getState())) return;
      setPlayer(target);
      void revealNextBatch(machine, {
        readRevealed: () => client.read('recordsRevealedOf', [target]),
        send: (fromRecord, count) =>
          client.write(account, 'revealRecords', [target, fromRecord, count]),
        confirm: (hash) => client.confirm(hash),
        describeFailure,
      }).then(refresh);
    },
    [machine, client, account, refresh],
  );

  return { state, player, reveal };
}

/** The public fields and the handles of a revealed cast record of any player. */
export function usePublicRecord(player: Address | undefined, recordId: bigint | undefined) {
  const { client, instance } = useGame();
  return useQuery({
    queryKey: ['revealed-record', instance.game, player, recordId?.toString()],
    queryFn: () => {
      if (player === undefined || recordId === undefined) throw new Error('No record is picked.');
      return client.read('getRecord', [player, recordId]);
    },
    enabled: player !== undefined && recordId !== undefined,
    // After the season a record no longer changes.
    staleTime: 'static',
  });
}

export type PublicRecord = NonNullable<ReturnType<typeof usePublicRecord>['data']>;

/**
 * The revealed values of a record, decrypted publicly. Only a record that `revealRecords` made
 * public can be decrypted: the relayer refuses any other.
 */
export function useRevealedValues(
  player: Address | undefined,
  recordId: bigint | undefined,
  record: PublicRecord | undefined,
) {
  const { instance } = useGame();
  const decryption = useGameDecryption(instance.game);
  return useQuery({
    queryKey: ['revealed-values', instance.game, player, recordId?.toString()],
    queryFn: async (): Promise<RevealedValues> => {
      if (record === undefined) throw new Error('The record is not read yet.');
      const proof = await decryption.provePublicValues(recordHandles(record));
      return revealedValues(record.opened, proof.values);
    },
    enabled: record !== undefined,
    staleTime: 'static',
    // The decryption asks the relayer again by itself while a handle is still fresh.
    retry: false,
  });
}

/** The key of one record of one player. */
export function recordKey(player: Address, recordId: bigint): string {
  return `${player.toLowerCase()}:${recordId.toString()}`;
}

/** The on chain check of a revealed record, with the verdict of the last record it checked. */
export function useOnChainCheck(): {
  readonly state: TransactionState;
  /** The record of the running or the last check, with the verdict once it is known. */
  readonly checked: { readonly key: string; readonly consistent: boolean | undefined } | undefined;
  readonly check: (player: Address, recordId: bigint) => void;
} {
  const { client, instance } = useGame();
  const { account } = usePlay();
  const decryption = useGameDecryption(instance.game);
  const { state, machine } = useTransactionMachine();
  const [checked, setChecked] = useState<{
    readonly key: string;
    readonly consistent: boolean | undefined;
  }>();

  const check = useCallback(
    (player: Address, recordId: bigint) => {
      if (isBusy(machine.getState())) return;
      const key = recordKey(player, recordId);
      setChecked({ key, consistent: undefined });
      void verifyOnChain(machine, {
        handles: async () => recordHandles(await client.read('getRecord', [player, recordId])),
        prove: (handles) => decryption.provePublicValues(handles),
        send: (abiEncodedCleartexts, decryptionProof) =>
          client.write(account, 'verifyRecord', [
            player,
            recordId,
            abiEncodedCleartexts,
            decryptionProof,
          ]),
        receipt: (hash) => client.receipt(hash),
        describeFailure,
      }).then((outcome) => {
        setChecked({ key, consistent: outcome.ok ? outcome.value : undefined });
      });
    },
    [machine, client, account, decryption],
  );

  return { state, checked, check };
}
