import { useGameDecryption } from '@deeppull/fhe-client';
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

import { useGame } from '../app/GameContext.tsx';
import { usePlay } from '../app/PlayContext.tsx';
import { waitingExhibits } from '../knowledge/museum.ts';
import { describeFailure } from './errors.ts';
import {
  EXHIBIT_STATE,
  exhibitRecord,
  exhibitedAward,
  resumeExhibit,
  type ExhibitResult,
  type FinalizeSteps,
} from './exhibit.ts';
import { isBusy, type TransactionOutcome, type TransactionState } from './transaction-machine.ts';
import { usePlayerRefresh } from './use-player.ts';
import { useRecordBook, useRecordRefresh } from './use-record-book.ts';
import { useTransactionMachine } from './use-transaction.ts';

/** The museum registrations of the player: one at a time, each one action with one progress. */
export interface Exhibits {
  /** Where the running registration is. One state for both steps: one progress indicator. */
  readonly state: TransactionState;
  /** The record of the running registration, or of the last one of this visit. */
  readonly recordId: bigint | undefined;
  /** The registration that was finished last during this visit. */
  readonly last: ExhibitResult | undefined;
  /** Requests the public reveal of a record and registers it. Does nothing while one runs. */
  readonly register: (recordId: bigint) => void;
  /** Finishes a requested registration. Does nothing while one runs. */
  readonly resume: (recordId: bigint) => void;
}

const ExhibitContext = createContext<Exhibits | undefined>(undefined);

export function useExhibits(): Exhibits {
  const exhibits = use(ExhibitContext);
  if (exhibits === undefined) {
    throw new Error('useExhibits was called outside the exhibit provider.');
  }
  return exhibits;
}

/**
 * Runs the museum registrations of the player (PRD 8.13) and, at load, finishes every one that
 * an earlier visit left between its two steps, one after the other. The session key sends both
 * transactions, so no wallet popup appears. Mount it below the permit gate.
 */
export function ExhibitProvider({ children }: { readonly children: ReactNode }) {
  const { client, instance } = useGame();
  const { wallet, account } = usePlay();
  const decryption = useGameDecryption(instance.game);
  const refresh = usePlayerRefresh();
  const refreshRecords = useRecordRefresh();
  const book = useRecordBook();
  const { state, machine } = useTransactionMachine();
  const [recordId, setRecordId] = useState<bigint>();
  const [last, setLast] = useState<ExhibitResult>();
  /** Records this visit has worked on: none of them is resumed by itself a second time. */
  const attempted = useRef(new Set<bigint>());
  // `useRecordRefresh` returns a new function on every render; the latest one is used.
  const refreshRecordsRef = useRef(refreshRecords);
  useEffect(() => {
    refreshRecordsRef.current = refreshRecords;
  });

  const settleSteps = useCallback(
    (id: bigint): FinalizeSteps => ({
      recordId: id,
      readRecord: async () => {
        const record = await client.read('getRecord', [wallet, id]);
        return {
          exhibitState: record.exhibitState,
          outcome: record.outcome,
          contentCode: record.contentCode,
        };
      },
      prove: (handles) => decryption.provePublicValues(handles),
      finalize: async (proof) => {
        const hash = await client.write(account, 'finalizeExhibit', [
          wallet,
          id,
          proof.abiEncodedCleartexts,
          proof.decryptionProof,
        ]);
        return exhibitedAward(await client.receipt(hash));
      },
      describeFailure,
    }),
    [client, wallet, account, decryption],
  );

  const finish = useCallback(
    async (id: bigint, run: Promise<TransactionOutcome<ExhibitResult | undefined>>) => {
      const outcome = await run;
      if (outcome.ok) setLast(outcome.value);
      try {
        // The exhibit state of the record changed in place: a finished registration shows it
        // registered, so a read from a node behind the receipt is not kept.
        await refreshRecordsRef.current(
          [id],
          outcome.ok ? (raw) => raw.exhibitState === EXHIBIT_STATE.registered : undefined,
        );
      } catch {
        // The record is read again at the next load; the contract refuses a second request.
      }
      await refresh();
    },
    [refresh],
  );

  const start = useCallback(
    (id: bigint, run: () => Promise<TransactionOutcome<ExhibitResult | undefined>>) => {
      if (isBusy(machine.getState())) return;
      // From here on this visit owns the record: the resume at load leaves it alone.
      attempted.current.add(id);
      setRecordId(id);
      setLast(undefined);
      void finish(id, run());
    },
    [machine, finish],
  );

  const register = useCallback(
    (id: bigint) => {
      start(id, () =>
        exhibitRecord(machine, {
          ...settleSteps(id),
          request: () => client.write(account, 'exhibit', [id]),
          confirm: (hash) => client.confirm(hash),
        }),
      );
    },
    [start, machine, settleSteps, client, account],
  );

  const resume = useCallback(
    (id: bigint) => {
      start(id, () => resumeExhibit(machine, settleSteps(id)));
    },
    [start, machine, settleSteps],
  );

  // Registrations that an earlier visit left between their two steps are finished at load,
  // one at a time: the next one starts when the machine is free again.
  const waiting = useMemo(
    () => waitingExhibits(book.records).map((record) => record.id),
    [book.records],
  );
  useEffect(() => {
    if (!book.ready || isBusy(state)) return;
    const next = waiting.find((id) => !attempted.current.has(id));
    if (next !== undefined) resume(next);
  }, [book.ready, waiting, state, resume]);

  const exhibits = useMemo<Exhibits>(
    () => ({ state, recordId, last, register, resume }),
    [state, recordId, last, register, resume],
  );

  return <ExhibitContext value={exhibits}>{children}</ExhibitContext>;
}
