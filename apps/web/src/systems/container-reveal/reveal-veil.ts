import { useState, useSyncExternalStore } from 'react';

/**
 * The veil over an opening's content. The content of a container is decrypted, and the record
 * book and the cargo read again, a few seconds before the reveal on screen bursts open. While a
 * reveal is still in its anticipation it veils its record: the inventory and merchant rows keep
 * the container closed, the sheet's line keeps saying "Opening", and the HUD's cargo value and
 * map count keep what they showed. The veil lifts at the burst, or when the reveal closes or is
 * skipped. Presentation only: nothing decrypted is kept here, only the record id. Module state,
 * so every screen reads the same veil.
 */

/** Each veil by its own token: two holders of one record lift theirs separately. */
const veils = new Map<symbol, bigint>();
const listeners = new Set<() => void>();
let veiled: ReadonlySet<bigint> = new Set();

function publish(): void {
  veiled = new Set(veils.values());
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Veils the content of the record being opened.
 *
 * @returns The function that lifts this veil (others stay).
 */
export function veilOpening(recordId: bigint): () => void {
  const token = Symbol('opening veil');
  veils.set(token, recordId);
  publish();
  return () => {
    if (veils.delete(token)) publish();
  };
}

/** The records whose content is veiled now. The same set until a veil changes. */
export function veiledRecords(): ReadonlySet<bigint> {
  return veiled;
}

const NONE: ReadonlySet<bigint> = new Set();

/** The veiled records, for a screen. */
export function useVeiledRecords(): ReadonlySet<bigint> {
  return useSyncExternalStore(subscribe, veiledRecords, () => NONE);
}

/** True while any opening's content is veiled. */
export function useOpeningVeiled(): boolean {
  return useVeiledRecords().size > 0;
}

/**
 * The value a screen shows: the newest one, or while `veiled` the one it showed when the veil
 * fell. Any value works, a new object each render too: it is kept from the first veiled render.
 */
export function useHeldWhileVeiled<T>(value: T, veiled: boolean): T {
  const [held, setHeld] = useState<{ readonly value: T } | undefined>(undefined);
  if (veiled && held === undefined) setHeld({ value });
  if (!veiled && held !== undefined) setHeld(undefined);
  return veiled && held !== undefined ? held.value : value;
}

/** Lifts every veil. For tests. */
export function resetOpeningVeils(): void {
  if (veils.size === 0) return;
  veils.clear();
  publish();
}
