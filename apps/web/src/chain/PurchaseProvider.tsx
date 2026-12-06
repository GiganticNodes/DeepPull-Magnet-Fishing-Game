import { useGameDecryption } from '@deeppull/fhe-client';
import { useQuery } from '@tanstack/react-query';
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { PLAYER_REFRESH_MS } from '../app/config.ts';
import { useGame } from '../app/GameContext.tsx';
import { usePlay } from '../app/PlayContext.tsx';
import { purchaseCue } from '../systems/audio/cues.ts';
import { emitSound } from '../systems/audio/sound-bus.ts';
import { describeFailure } from './errors.ts';
import { requestedPurchaseId } from './events.ts';
import {
  buy,
  resumePurchase,
  type PendingPurchase,
  type PurchaseResult,
  type SettleSteps,
} from './purchase.ts';
import { isBusy, type TransactionOutcome, type TransactionState } from './transaction-machine.ts';
import { usePlayerRefresh } from './use-player.ts';
import { useTransactionMachine } from './use-transaction.ts';

/** The one purchase flow of the player: a player has at most one pending purchase. */
export interface Purchases {
  /** Where the running purchase is. One state for both steps: one progress indicator. */
  readonly state: TransactionState;
  /** The purchase that was settled last during this visit. */
  readonly last: PurchaseResult | undefined;
  /** True when a purchase waits on chain and the last try to finish it failed. */
  readonly stuck: boolean;
  /** Requests a purchase and settles it. Does nothing while another purchase runs. */
  readonly buy: (sku: number, quantity: number) => void;
  /** Settles the pending purchase. Does nothing while a purchase runs. */
  readonly resume: () => void;
}

const PurchaseContext = createContext<Purchases | undefined>(undefined);

export function usePurchases(): Purchases {
  const purchases = use(PurchaseContext);
  if (purchases === undefined) {
    throw new Error('usePurchases was called outside the purchase provider.');
  }
  return purchases;
}

/**
 * Runs the purchases of the player and finishes one that an earlier visit left between its two
 * steps (PRD 8.8). The session key sends both transactions, so no wallet popup appears.
 */
export function PurchaseProvider({ children }: { readonly children: ReactNode }) {
  const { client, instance } = useGame();
  const { wallet, account } = usePlay();
  const decryption = useGameDecryption(instance.game);
  const refresh = usePlayerRefresh();
  const { state, machine } = useTransactionMachine();
  const [last, setLast] = useState<PurchaseResult>();
  /** The purchase this visit has already worked on: it is not resumed a second time. */
  const attempted = useRef<bigint | undefined>(undefined);

  const readPending = useCallback(async (): Promise<PendingPurchase | undefined> => {
    const [exists, purchaseId, sku, quantity, okHandle] = await client.read('pendingPurchaseOf', [
      wallet,
    ]);
    return exists ? { purchaseId, sku, quantity, okHandle } : undefined;
  }, [client, wallet]);

  const pending = useQuery({
    queryKey: ['pending-purchase', instance.game, wallet],
    // The query cache holds no undefined, so "nothing pending" is null here.
    queryFn: async () => (await readPending()) ?? null,
    refetchInterval: PLAYER_REFRESH_MS,
  });

  const settleSteps = useMemo<SettleSteps>(
    () => ({
      readPending,
      prove: (okHandle) => decryption.provePublicFlag(okHandle),
      finalize: async (purchase, proof) => {
        const hash = await client.write(account, 'finalizePurchase', [
          wallet,
          purchase.purchaseId,
          proof.abiEncodedCleartexts,
          proof.decryptionProof,
        ]);
        await client.confirm(hash);
      },
      describeFailure,
    }),
    [readPending, decryption, client, account, wallet],
  );

  const finish = useCallback(
    async (run: Promise<TransactionOutcome<PurchaseResult | undefined>>) => {
      const outcome = await run;
      if (outcome.ok && outcome.value !== undefined) {
        setLast(outcome.value);
        for (const sound of purchaseCue(outcome.value.sku, outcome.value.paid)) {
          emitSound(sound.id, { delay: sound.delay });
        }
      }
      await refresh();
    },
    [refresh],
  );

  const buyItem = useCallback(
    (sku: number, quantity: number) => {
      if (isBusy(machine.getState())) return;
      setLast(undefined);
      void finish(
        buy(machine, {
          ...settleSteps,
          request: () => client.write(account, 'requestPurchase', [sku, quantity]),
          confirm: async (hash) => {
            // From here on this visit owns the purchase: the resume below leaves it alone.
            attempted.current = requestedPurchaseId(await client.receipt(hash));
          },
        }),
      );
    },
    [machine, finish, settleSteps, client, account],
  );

  const resume = useCallback(() => {
    if (isBusy(machine.getState())) return;
    void finish(resumePurchase(machine, settleSteps));
  }, [machine, finish, settleSteps]);

  // A purchase that was interrupted between its two steps is finished at the next load.
  const pendingId = pending.data?.purchaseId;
  useEffect(() => {
    if (pendingId === undefined || attempted.current === pendingId) return;
    if (isBusy(machine.getState())) return;
    attempted.current = pendingId;
    resume();
  }, [pendingId, machine, resume]);

  const purchases = useMemo<Purchases>(
    () => ({
      state,
      last,
      stuck: pendingId !== undefined && state.phase === 'failed',
      buy: buyItem,
      resume,
    }),
    [state, last, pendingId, buyItem, resume],
  );

  return <PurchaseContext value={purchases}>{children}</PurchaseContext>;
}
