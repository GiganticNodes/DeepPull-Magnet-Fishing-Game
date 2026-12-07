import { useGameDecryption } from '@deeppull/fhe-client';
import { contentByCode, type Container, type ContainerContent } from '@deeppull/game-data';
import { useState } from 'react';

import { useGame } from '../../app/GameContext.tsx';
import { usePlay } from '../../app/PlayContext.tsx';
import { describeFailure } from '../../chain/errors.ts';
import { openAndReveal } from '../../chain/open-container.ts';
import type { TransactionState } from '../../chain/transaction-machine.ts';
import { usePlayerRefresh } from '../../chain/use-player.ts';
import { useRecordRefresh } from '../../chain/use-record-book.ts';
import { useTransactionMachine } from '../../chain/use-transaction.ts';
import { noteSwimBlocked } from '../../state/swim-hint-store.ts';
import { isSwimming } from '../../systems/player/water-state.ts';

/** The opening on screen: a new key per opening makes its tag swing. */
export interface Opening {
  readonly key: number;
  readonly recordId: bigint;
  readonly container: Container;
  readonly content: ContainerContent | undefined;
}

/**
 * Opening a container (PRD 8.6) from any sheet that lists closed ones: the inventory, and the
 * merchant's counter, where a closed container would otherwise sell for nothing. One
 * transaction of the session key, then the content is decrypted and the cargo and records are
 * read again, so the hold's value rises at once.
 */
export function useContainerOpener(): {
  readonly opening: Opening | undefined;
  readonly state: TransactionState;
  readonly open: (recordId: bigint, container: Container) => Promise<void>;
} {
  const { client, instance } = useGame();
  const { wallet, account } = usePlay();
  const decryption = useGameDecryption(instance.game);
  const refreshRecords = useRecordRefresh();
  const refresh = usePlayerRefresh();
  const { state, machine } = useTransactionMachine();
  const [opening, setOpening] = useState<Opening>();

  const open = async (recordId: bigint, container: Container): Promise<void> => {
    // A swimmer has no hands free for a container: the hint says to get out first.
    if (isSwimming()) {
      noteSwimBlocked('inventory');
      return;
    }
    const key = (opening?.key ?? 0) + 1;
    setOpening({ key, recordId, container, content: undefined });
    const outcome = await openAndReveal(machine, {
      send: () => client.write(account, 'openContainer', [recordId]),
      confirm: (hash) => client.confirm(hash),
      readRecord: () => client.read('getRecord', [wallet, recordId]),
      decryptOwn: (handles) => decryption.decryptOwn(handles),
      describeFailure,
    });
    if (outcome.ok && outcome.value !== undefined) {
      setOpening({ key, recordId, container, content: contentByCode(outcome.value) });
    }
    // A failed read leaves the record as it was; the loader and the next refresh catch up.
    await Promise.all([
      refreshRecords([recordId], outcome.ok ? (raw) => raw.opened : undefined),
      refresh(),
    ]).catch(() => undefined);
  };

  return { opening, state, open };
}
