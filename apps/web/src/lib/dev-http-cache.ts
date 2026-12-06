/**
 * Rules of the development server's HTTP caching (the `deeppull:dev-http-cache` plugin of
 * `vite.config.ts`). Pure, so they are tested without a server.
 */

/**
 * The address at which the development server answers with `Clear-Site-Data: "cache"`. The boot
 * guard of `index.html` calls it before its one automatic reload and on "Reset local game data"
 * (CLEAR_CACHE_PATH there; `dev-http-cache.test.ts` keeps both equal).
 */
export const CLEAR_HTTP_CACHE_PATH = '/__deeppull/clear-http-cache';

/** A file system path with forward slashes, as Vite writes it in `/@fs/` addresses. */
function slashed(file: string): string {
  return file.replace(/\\/g, '/').replace(/\/+$/, '');
}

/**
 * True when `pathname` (decoded, no query) is a file of Vite's dependency cache: served from
 * `/node_modules/.vite/...` when the cache is inside the root, from `/@fs/<folder>/...` when not.
 */
export function isDependencyCachePath(pathname: string, root: string, cacheDir: string): boolean {
  const folder = slashed(cacheDir);
  const base = slashed(root);
  if (folder.toLowerCase().startsWith(`${base.toLowerCase()}/`)) {
    const inside = folder.slice(base.length);
    if (pathname.startsWith(`${inside}/`)) return true;
  }
  return pathname.toLowerCase().startsWith(`/@fs/${folder.toLowerCase()}/`);
}

/**
 * The `Cache-Control` the development server sends instead of `value`: a dependency file is sent
 * `no-cache` (the browser checks its ETag on every load) instead of Vite's year-long `immutable`,
 * because a later optimize run can serve another file at the same address.
 */
export function devCacheControl(value: string, dependency: boolean): string {
  return dependency ? 'no-cache' : value;
}
