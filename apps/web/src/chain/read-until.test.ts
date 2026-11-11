import { describe, expect, it, vi } from 'vitest';

import { readUntil } from './read-until.ts';

const noWait = () => Promise.resolve();

describe('readUntil', () => {
  it('returns the first read when it already shows the change', async () => {
    const read = vi.fn(() => Promise.resolve(3));
    expect(await readUntil(read, (value) => value === 3, { sleep: noWait })).toBe(3);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('reads again while the node lags behind the receipt', async () => {
    const values = [0, 0, 5];
    const read = vi.fn(() => Promise.resolve(values.shift() ?? 9));
    const sleep = vi.fn(noWait);
    expect(await readUntil(read, (value) => value !== 0, { sleep, delayMs: 250 })).toBe(5);
    expect(read).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledWith(250);
  });

  it('gives up after the last attempt and returns what it read', async () => {
    const read = vi.fn(() => Promise.resolve(0));
    expect(await readUntil(read, (value) => value !== 0, { attempts: 4, sleep: noWait })).toBe(0);
    expect(read).toHaveBeenCalledTimes(4);
  });

  it('passes a failed read on', async () => {
    const read = vi.fn(() => Promise.reject(new Error('rpc down')));
    await expect(readUntil(read, () => true, { sleep: noWait })).rejects.toThrow('rpc down');
  });
});
