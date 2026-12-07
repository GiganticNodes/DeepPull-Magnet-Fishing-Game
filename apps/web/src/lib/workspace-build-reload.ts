/**
 * The development server reloads the whole page, instead of sending a hot update, when a build
 * of a workspace package changes (`packages/<name>/dist`). Such a build holds values the client
 * keeps for the life of the page: the season instances of `@deeppull/fhe-client` (address, chain,
 * dates) and the tables of `@deeppull/game-data`. A hot update would run the new module, but React
 * Fast Refresh keeps the state that was made from the old one (`useState(openSeason)` in
 * `App.tsx`, the game client in `Providers.tsx`), so a page opened before `pnpm dev:local`
 * rebuilt the bindings kept calling the previous season address (bug 136).
 */

/** A file system path with forward slashes and no trailing slash, in lower case. */
function normalized(file: string): string {
  return file.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

/**
 * True when `file` is part of the build of a workspace package: a file below
 * `<repository root>/packages/<package>/dist/`.
 *
 * @param file The changed file, as the file watcher reports it.
 * @param repositoryRoot The folder of `pnpm-workspace.yaml`.
 */
export function isWorkspaceBuildFile(file: string, repositoryRoot: string): boolean {
  const packages = `${normalized(repositoryRoot)}/packages/`;
  const path = normalized(file);
  if (!path.startsWith(packages)) return false;
  const [name, folder, ...rest] = path.slice(packages.length).split('/');
  return name !== undefined && name !== '' && folder === 'dist' && rest.length > 0;
}
