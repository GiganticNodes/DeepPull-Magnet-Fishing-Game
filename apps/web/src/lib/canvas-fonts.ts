/**
 * The interface faces for text painted on a 2D canvas (the world map, the signposts of the
 * world). A canvas draws with whatever face is loaded at that moment and never redraws on its
 * own, so a painter waits for `loadCanvasFont` first. The faces are the ones of the interface
 * (`@deeppull/ui` styles: Lilita One for display text, Fredoka for body text), self-hosted.
 */

/** Lilita One, the display face. It has one weight: ask for 400, never a bold. */
export const DISPLAY_FACE = "'Lilita One', 'Fredoka', 'Arial Black', sans-serif";
/** Fredoka, the body face, at 500 or 600. */
export const TEXT_FACE = "'Fredoka', 'Trebuchet MS', sans-serif";

/** How long a painter waits for a face at most, in ms: past it, it paints with the fallback. */
export const FONT_WAIT_MS = 3_000;

/** A canvas `font` value: `400 13px 'Lilita One', ...`. */
export function canvasFont(weight: number, pixels: number, face: string): string {
  return `${String(weight)} ${String(pixels)}px ${face}`;
}

/**
 * Resolves once the faces `font` needs are loaded, or after `FONT_WAIT_MS` when a download hangs
 * or fails, or at once where the browser has no font loading API. It never rejects: a painter
 * paints with the fallback face rather than not at all.
 */
export function loadCanvasFont(font: string, waitMs = FONT_WAIT_MS): Promise<void> {
  if (typeof document === 'undefined' || !('fonts' in document)) return Promise.resolve();
  const fonts = document.fonts;
  if (typeof fonts.load !== 'function') return Promise.resolve();
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, waitMs);
    const done = (): void => {
      clearTimeout(timer);
      resolve();
    };
    fonts.load(font).then(done, done);
  });
}
