import { CLIENT_ENV_PREFIX, secretClientNames } from '@deeppull/config/env';

/**
 * Build checks that keep the secrets of the single root `.env` out of the game client
 * (`deeppull:client-env-guard` in `vite.config.ts`, docs/adr/0012-single-root-env.md). Vite reads
 * the root `.env` because its `envDir` is the repository root, and exposes only the variables
 * whose name starts with `VITE_`. The ElevenLabs key and the bot wallet keys live in the same
 * file, so the build refuses anything that could widen that exposure. Pure.
 */

/** The files Vite reads from `envDir` for a mode, in Vite's order. */
export function viteEnvFileNames(mode: string): readonly string[] {
  return ['.env', '.env.local', `.env.${mode}`, `.env.${mode}.local`];
}

/**
 * A problem with the client prefix, or undefined when Vite exposes exactly `VITE_` variables. An
 * empty prefix or any extra prefix would put server variables (API and wallet keys) in the bundle.
 */
export function clientPrefixProblem(envPrefix: string | readonly string[]): string | undefined {
  const prefixes = typeof envPrefix === 'string' ? [envPrefix] : envPrefix;
  if (prefixes.length === 1 && prefixes[0] === CLIENT_ENV_PREFIX) return undefined;
  return `envPrefix must be exactly "${CLIENT_ENV_PREFIX}": any other prefix can expose the secrets of the root .env to the game client.`;
}

/**
 * A problem with the client variables, or undefined when none is named like a secret: a
 * `VITE_..._KEY` would be published in the bundle, so it belongs in a server variable instead.
 */
export function clientNamesProblem(names: Iterable<string>): string | undefined {
  const secret = secretClientNames(names);
  if (secret.length === 0) return undefined;
  return `${secret.join(', ')} would be published in the game client. Rename it without the ${CLIENT_ENV_PREFIX} prefix if it is a secret.`;
}

/**
 * The names of the secrets whose value appears in a piece of built code. Returns names only: the
 * build error must never print a value.
 */
export function leakedSecretNames(
  code: string,
  secrets: readonly { readonly name: string; readonly value: string }[],
): readonly string[] {
  const names = new Set<string>();
  for (const { name, value } of secrets) if (code.includes(value)) names.add(name);
  return [...names];
}
