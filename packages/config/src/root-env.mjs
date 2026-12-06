import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { parseEnv } from 'node:util';

/**
 * The single settings file of the repository (docs/adr/0012-single-root-env.md): every
 * workspace reads the git ignored `.env` at the repository root, whose template is the
 * committed `.env.example` next to it. Contract deployment secrets are not in it: they stay in
 * the encrypted Hardhat keystore (CLAUDE.md sections 3.2 and 14).
 */

/** The file that marks the repository root. */
export const WORKSPACE_MARKER = 'pnpm-workspace.yaml';

/** The name of the settings file at the repository root. */
export const ROOT_ENV_FILE_NAME = '.env';

/**
 * Walks up from `start` to the first folder that holds `pnpm-workspace.yaml`. Returns undefined
 * when no folder up to the file system root has one (for example a deployment that copied one
 * workspace only).
 *
 * @param {string} start A file or folder inside the repository.
 * @returns {string | undefined}
 */
export function findRepoRoot(start) {
  let folder = path.resolve(start);
  for (;;) {
    if (existsSync(path.join(folder, WORKSPACE_MARKER))) return folder;
    const parent = path.dirname(folder);
    if (parent === folder) return undefined;
    folder = parent;
  }
}

/**
 * The path of the root `.env` seen from `start`, or undefined outside the repository.
 *
 * @param {string} start
 * @returns {string | undefined}
 */
export function rootEnvFile(start) {
  const root = findRepoRoot(start);
  return root === undefined ? undefined : path.join(root, ROOT_ENV_FILE_NAME);
}

/**
 * The entries of a `.env` text that should be set: an empty value means "not set" (the template
 * ships empty fields), and a variable already set to a non-empty value in the environment wins,
 * so `$env:TOKTX_PATH = ...` in the shell still overrides the file.
 *
 * @param {string} text
 * @param {Readonly<Record<string, string | undefined>>} current
 * @returns {Record<string, string>}
 */
export function envEntriesToSet(text, current) {
  /** @type {Record<string, string>} */
  const entries = {};
  // Node's parser reads `KEY= ` (a trailing blank after an empty value) as the next line's text,
  // so trailing blanks go first: a key pasted with a stray space must not swallow a path.
  // Lines may end in CRLF when the file was saved with Notepad.
  const cleaned = text.replace(/[ \t]+(?=\r?$)/gm, '');
  for (const [name, raw] of Object.entries(parseEnv(cleaned))) {
    const value = raw.trim();
    if (value === '') continue;
    const existing = current[name];
    if (existing !== undefined && existing.trim() !== '') continue;
    entries[name] = value;
  }
  return entries;
}

/**
 * Loads the root `.env` into `env` when the file exists (Node's own parser, no dependency).
 * Returns the names it set, never the values: the file holds API and wallet keys.
 *
 * A tool passes the names it reads in `only`, so it never holds (or hands to the programs it
 * starts) the secrets of another tool: the asset pipeline never sees a wallet key.
 *
 * @param {Record<string, string | undefined>} [env] Defaults to `process.env`.
 * @param {string | undefined} [file] Defaults to the root `.env` found from the working folder.
 * @param {readonly string[]} [only] The names to load. Omitted: every name of the file.
 * @returns {readonly string[]}
 */
export function loadRootEnv(env = process.env, file = rootEnvFile(process.cwd()), only) {
  if (file === undefined || !existsSync(file)) return [];
  const entries = envEntriesToSet(readFileSync(file, 'utf8'), env);
  const names = Object.keys(entries).filter((name) => only === undefined || only.includes(name));
  for (const name of names) env[name] = entries[name];
  return names;
}

/**
 * The prefix of the variables that Vite exposes to the game client. Everything else in the root
 * `.env` (API keys, wallet keys) must stay out of the browser bundle.
 */
export const CLIENT_ENV_PREFIX = 'VITE_';

/** Variable names that hold a secret: API keys, wallet keys, tokens, passwords. */
export const SECRET_NAME = /KEY|SECRET|TOKEN|PASSWORD|MNEMONIC|PRIVATE/i;

/** Shorter values (such as `0` or a stage name) could match bundle text by chance. */
const MIN_SECRET_LENGTH = 8;

/**
 * The secret values of a `.env` text that must never reach the browser bundle: the values of
 * every variable without the client prefix whose name marks a secret, split at commas (one entry
 * of `BOT_PRIVATE_KEYS` is a secret on its own). A value that a client variable also holds is
 * public by choice and skipped. Used by the build check of `apps/web`; the result names the
 * variable so an error can say which one leaked without printing it.
 *
 * @param {string} text
 * @returns {{ name: string, value: string }[]}
 */
export function serverSecretValues(text) {
  const entries = Object.entries(envEntriesToSet(text, {}));
  const clientValues = new Set(
    entries.filter(([name]) => name.startsWith(CLIENT_ENV_PREFIX)).map(([, value]) => value),
  );
  return entries
    .filter(([name]) => !name.startsWith(CLIENT_ENV_PREFIX) && SECRET_NAME.test(name))
    .flatMap(([name, value]) =>
      value
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part.length >= MIN_SECRET_LENGTH && !clientValues.has(part))
        .map((part) => ({ name, value: part })),
    );
}

/**
 * Client variable names that look like secrets (`VITE_..._KEY` and the like): Vite would put
 * their values into the public bundle, so the build refuses them.
 *
 * @param {Iterable<string>} names
 * @returns {string[]}
 */
export function secretClientNames(names) {
  return [...names].filter((name) => name.startsWith(CLIENT_ENV_PREFIX) && SECRET_NAME.test(name));
}
