import { useState, useSyncExternalStore } from 'react';

import {
  createTransactionMachine,
  type TransactionMachine,
  type TransactionState,
} from './transaction-machine.ts';

/** A transaction machine that lives as long as the component, with its current state. */
export function useTransactionMachine(): {
  readonly state: TransactionState;
  readonly machine: TransactionMachine;
} {
  const [machine] = useState(createTransactionMachine);
  const state = useSyncExternalStore(machine.subscribe, machine.getState);
  return { state, machine };
}
