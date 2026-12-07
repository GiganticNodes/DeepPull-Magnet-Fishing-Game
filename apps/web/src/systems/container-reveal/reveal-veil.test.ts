import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  resetOpeningVeils,
  useHeldWhileVeiled,
  useOpeningVeiled,
  useVeiledRecords,
  veilOpening,
  veiledRecords,
} from './reveal-veil.ts';

afterEach(() => {
  resetOpeningVeils();
});

describe('opening veil', () => {
  it('veils a record until its veil lifts, each veil on its own', () => {
    expect(veiledRecords().size).toBe(0);
    const lift = veilOpening(3n);
    const again = veilOpening(3n);
    expect(veiledRecords().has(3n)).toBe(true);
    lift();
    expect(veiledRecords().has(3n)).toBe(true);
    // Lifting twice changes nothing.
    lift();
    again();
    expect(veiledRecords().size).toBe(0);
  });

  it('gives screens the same set until a veil changes', () => {
    const { result } = renderHook(() => ({
      records: useVeiledRecords(),
      veiled: useOpeningVeiled(),
    }));
    expect(result.current.veiled).toBe(false);
    let lift: () => void = () => undefined;
    act(() => {
      lift = veilOpening(9n);
    });
    expect(result.current.veiled).toBe(true);
    expect(result.current.records.has(9n)).toBe(true);
    expect(veiledRecords()).toBe(veiledRecords());
    act(() => {
      lift();
    });
    expect(result.current.veiled).toBe(false);
  });

  it('keeps the value shown when the veil fell, a new object each render too', () => {
    const { result, rerender } = renderHook(
      ({ value, veiled }: { value: { coins: bigint }; veiled: boolean }) =>
        useHeldWhileVeiled(value, veiled),
      { initialProps: { value: { coins: 10n }, veiled: false } },
    );
    expect(result.current.coins).toBe(10n);
    rerender({ value: { coins: 10n }, veiled: true });
    rerender({ value: { coins: 5_510n }, veiled: true });
    rerender({ value: { coins: 5_510n }, veiled: true });
    expect(result.current.coins).toBe(10n);
    rerender({ value: { coins: 5_510n }, veiled: false });
    expect(result.current.coins).toBe(5_510n);
  });
});
