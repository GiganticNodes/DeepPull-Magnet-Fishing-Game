/**
 * Keeps the development server from serving a source file it read in the middle of a write
 * (bug 149). An editor or a tool that saves a file often empties it first and writes the new
 * text a few milliseconds later. On Windows the file watcher reported the empty file, the
 * browser asked for the module at once, Vite compiled and cached an empty module, and the
 * watcher dropped the second change as a repeat of the first. The cached module stayed empty
 * for hours: every later page load failed to import the 3D world ("does not provide an export
 * named ..."), and the world showed nothing behind the HUD.
 *
 * Two rules close the gap (the `deeppull:settled-source-read` plugin and `server.watch` of
 * `vite.config.ts`): the watcher reports a change only once the file's size has stopped
 * changing (`SETTLED_WATCH`), and a source file read empty is read again until its text
 * arrives (`readSettled`). Pure apart from the reads and waits it is given, so it is tested
 * without a server.
 */

/**
 * The file watcher's wait for a write to finish (chokidar's `awaitWriteFinish`): a change is
 * reported once the size held still this long. Short enough that a hot update still feels
 * immediate.
 */
export const SETTLED_WATCH = { stabilityThreshold: 120, pollInterval: 20 } as const;

/** How long a source file read empty is read again before it counts as really empty, ms. */
export const EMPTY_READ_BUDGET_MS = 600;
/** The pause between two reads of a file that was read empty, ms. */
export const EMPTY_READ_POLL_MS = 25;

/** The file extensions of the client's own modules that the guard reads again. */
const SOURCE_FILE = /\.(?:[cm]?[jt]sx?|css)$/i;

/** A file system path with forward slashes, in lower case. */
function normalized(file: string): string {
  return file.replace(/\\/g, '/').toLowerCase();
}

/**
 * True when the module `id` (as Vite resolves it, maybe with a query) is a source file of the
 * client below `sourceRoot`: a plain module, not a virtual one or a `?raw`-like variant.
 */
export function isClientSource(id: string, sourceRoot: string): boolean {
  if (id.includes('?') || id.startsWith('\0')) return false;
  const root = normalized(sourceRoot).replace(/\/+$/, '');
  const file = normalized(id);
  return file.startsWith(`${root}/`) && SOURCE_FILE.test(file);
}

/** What `readSettled` needs: a read of the file's text and a wait. */
export interface SettledReadDeps {
  readonly read: () => Promise<string>;
  readonly wait: (ms: number) => Promise<void>;
}

/**
 * Reads a source file, and when it is empty reads it again every `EMPTY_READ_POLL_MS` until it
 * holds text or `EMPTY_READ_BUDGET_MS` passed.
 *
 * @returns The file's text, `''` when it stayed empty (a file that really is empty), or
 *   undefined when the first read already had text (Vite then loads the file as usual).
 */
export async function readSettled(
  { read, wait }: SettledReadDeps,
  budgetMs: number = EMPTY_READ_BUDGET_MS,
  pollMs: number = EMPTY_READ_POLL_MS,
): Promise<string | undefined> {
  if ((await read()) !== '') return undefined;
  for (let waited = 0; waited < budgetMs; waited += pollMs) {
    await wait(pollMs);
    const text = await read();
    if (text !== '') return text;
  }
  return '';
}
