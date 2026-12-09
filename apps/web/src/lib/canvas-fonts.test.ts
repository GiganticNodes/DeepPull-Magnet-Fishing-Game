import { afterEach, describe, expect, it, vi } from 'vitest';

import { DISPLAY_FACE, canvasFont, loadCanvasFont } from './canvas-fonts.ts';

/** Gives `document` a font loading API whose `load` does what `load` does. */
function stubFonts(load: (font: string) => Promise<unknown>): void {
  Object.defineProperty(document, 'fonts', { configurable: true, value: { load } });
}

afterEach(() => {
  Reflect.deleteProperty(document, 'fonts');
  vi.useRealTimers();
});

describe('canvasFont', () => {
  it('writes a canvas font value', () => {
    expect(canvasFont(400, 13, DISPLAY_FACE)).toBe(
      "400 13px 'Lilita One', 'Fredoka', 'Arial Black', sans-serif",
    );
  });
});

describe('loadCanvasFont', () => {
  it('waits for the faces of the font', async () => {
    let finish: (() => void) | undefined;
    const load = vi.fn(
      () =>
        new Promise<unknown>((resolve) => {
          finish = () => {
            resolve([]);
          };
        }),
    );
    stubFonts(load);
    let loaded = false;
    const waiting = loadCanvasFont('400 13px Lilita One').then(() => {
      loaded = true;
    });
    await Promise.resolve();
    expect(load).toHaveBeenCalledWith('400 13px Lilita One');
    expect(loaded).toBe(false);
    finish?.();
    await waiting;
    expect(loaded).toBe(true);
  });

  it('resolves when a face fails to load', async () => {
    stubFonts(() => Promise.reject(new Error('network')));
    await expect(loadCanvasFont('400 13px Lilita One')).resolves.toBeUndefined();
  });

  it('stops waiting for a face that never arrives', async () => {
    vi.useFakeTimers();
    stubFonts(() => new Promise<unknown>(() => undefined));
    const waiting = loadCanvasFont('400 13px Lilita One', 500);
    vi.advanceTimersByTime(500);
    await expect(waiting).resolves.toBeUndefined();
  });
});
