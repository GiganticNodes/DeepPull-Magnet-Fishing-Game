/**
 * The names that only development builds may contain: the debug API's global and the names of
 * its implementation. A production build that still holds one of them shipped the debug API to
 * players, and the build fails (`deeppull:no-dev-debug` in `vite.config.ts`). Pure.
 */
export const DEV_ONLY_MARKERS = [
  '__deepPullDebug',
  'deepPullDebugInstalled',
  'Roadside lot driveway',
] as const;

/** The development-only names a piece of built code contains, in the order of the list. */
export function devOnlyMarkersIn(code: string): readonly string[] {
  return DEV_ONLY_MARKERS.filter((marker) => code.includes(marker));
}
