/** Types of `root-env.mjs` (the single root `.env`, docs/adr/0012-single-root-env.md). */

export declare const WORKSPACE_MARKER: 'pnpm-workspace.yaml';
export declare const ROOT_ENV_FILE_NAME: '.env';
export declare const CLIENT_ENV_PREFIX: 'VITE_';
export declare const SECRET_NAME: RegExp;

export declare function findRepoRoot(start: string): string | undefined;
export declare function rootEnvFile(start: string): string | undefined;
export declare function envEntriesToSet(
  text: string,
  current: Readonly<Record<string, string | undefined>>,
): Record<string, string>;
export declare function loadRootEnv(
  env?: Record<string, string | undefined>,
  file?: string,
  only?: readonly string[],
): readonly string[];
export declare function serverSecretValues(text: string): { name: string; value: string }[];
export declare function secretClientNames(names: Iterable<string>): string[];
