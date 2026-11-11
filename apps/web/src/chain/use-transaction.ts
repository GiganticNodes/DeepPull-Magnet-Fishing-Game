import { useState, useSyncExternalStore } from 'react';

import { useActivityStore } from '../state/activity-store.ts';
import {
  createTransactionMachine,
  type TransactionMachine,
  type TransactionState,
} from './transaction-machine.ts';

let machineCount = 0;

/**
 * A machine that reports every state to the activity store, for the transaction status chip.
 * The report outlives the component on purpose: a cast keeps running when the player opens
 * another panel, and the chip keeps showing it until it is done.
 */
function createReportingMachine(): TransactionMachine {
  machineCount += 1;
  const id = `transaction-${machineCount}`;
  const machine = createTransactionMachine();
  machine.subscribe(() => {
    useActivityStore.getState().report(id, machine.getState(), Date.now());
  });
  return machine;
}

/** A transaction machine that lives as long as the component, with its current state. */
export function useTransactionMachine(): {
  readonly state: TransactionState;
  readonly machine: TransactionMachine;
} {
  const [machine] = useState(createReportingMachine);
  const state = useSyncExternalStore(machine.subscribe, machine.getState);
  return { state, machine };
}
