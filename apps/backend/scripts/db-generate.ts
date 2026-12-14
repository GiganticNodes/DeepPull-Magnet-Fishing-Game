import { spawnSync } from 'node:child_process';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

import { format, resolveConfig } from 'prettier';

/**
 * `pnpm --filter @deeppull/backend db:generate [drizzle-kit generate options]`: runs
 * `drizzle-kit generate` with the given options (for example `--custom --name <name>` for a
 * custom SQL migration), then formats the JSON that Drizzle Kit writes to `drizzle/meta` with the
 * repository's Prettier config, so `pnpm lint` passes without a separate format step.
 */

const workspaceRoot = path.join(import.meta.dirname, '..');
const drizzleKit = path.join(workspaceRoot, 'node_modules', 'drizzle-kit', 'bin.cjs');

const run = spawnSync(process.execPath, [drizzleKit, 'generate', ...process.argv.slice(2)], {
  cwd: workspaceRoot,
  stdio: 'inherit',
});
if (run.status !== 0) process.exit(run.status ?? 1);

const metaDirectory = path.join(workspaceRoot, 'drizzle', 'meta');
for (const name of await readdir(metaDirectory)) {
  if (!name.endsWith('.json')) continue;
  const file = path.join(metaDirectory, name);
  const config = (await resolveConfig(file)) ?? {};
  const text = await readFile(file, 'utf8');
  const formatted = await format(text, { ...config, filepath: file });
  if (formatted !== text) await writeFile(file, formatted, 'utf8');
}
