import { describe, expect, it, vi } from 'vitest';

import {
  EMPTY_READ_BUDGET_MS,
  EMPTY_READ_POLL_MS,
  SETTLED_WATCH,
  isClientSource,
  readSettled,
} from './settled-read.ts';

/** A file whose reads return `texts` one after another, then the last one again. */
function fileOf(...texts: string[]) {
  let index = 0;
  const read = vi.fn(() => {
    const text = texts[Math.min(index, texts.length - 1)] ?? '';
    index += 1;
    return Promise.resolve(text);
  });
  const wait = vi.fn(() => Promise.resolve());
  return { read, wait };
}

describe('a source file read in the middle of a write (bug 149)', () => {
  it('lets Vite load a file that has text at once', async () => {
    const file = fileOf('export const a = 1;\n');
    await expect(readSettled(file)).resolves.toBeUndefined();
    expect(file.read).toHaveBeenCalledTimes(1);
    expect(file.wait).not.toHaveBeenCalled();
  });

  it('waits for the text of a file that was emptied for a save', async () => {
    const file = fileOf('', '', 'export function spaceAction() {}\n');
    await expect(readSettled(file)).resolves.toBe('export function spaceAction() {}\n');
    expect(file.wait).toHaveBeenCalledTimes(2);
    expect(file.wait).toHaveBeenCalledWith(EMPTY_READ_POLL_MS);
  });

  it('gives up on a file that really is empty, within the budget', async () => {
    const file = fileOf('');
    await expect(readSettled(file)).resolves.toBe('');
    expect(file.wait).toHaveBeenCalledTimes(Math.ceil(EMPTY_READ_BUDGET_MS / EMPTY_READ_POLL_MS));
  });

  it('keeps the budget short and the watcher waiting for a settled size', () => {
    expect(EMPTY_READ_BUDGET_MS).toBeLessThanOrEqual(1_000);
    expect(SETTLED_WATCH.stabilityThreshold).toBeGreaterThanOrEqual(50);
    expect(SETTLED_WATCH.stabilityThreshold).toBeLessThanOrEqual(250);
  });
});

describe('the files the guard reads again', () => {
  const root = 'E:\\Game\\apps\\web\\src';

  it('covers the client modules and styles', () => {
    expect(isClientSource('E:/Game/apps/web/src/systems/input/space-key.ts', root)).toBe(true);
    expect(isClientSource('e:/game/apps/web/src/scenes/WorldCanvas.tsx', root)).toBe(true);
    expect(isClientSource('E:/Game/apps/web/src/app/app.css', root)).toBe(true);
  });

  it('leaves out other folders, variants, virtual modules, and other files', () => {
    expect(isClientSource('E:/Game/apps/web/node_modules/vite/x.js', root)).toBe(false);
    expect(isClientSource('E:/Game/apps/web/src-old/a.ts', root)).toBe(false);
    expect(isClientSource('E:/Game/apps/web/src/a.ts?raw', root)).toBe(false);
    expect(isClientSource('\0virtual:module', root)).toBe(false);
    expect(isClientSource('E:/Game/apps/web/src/data/table.json', root)).toBe(false);
  });
});
