import process from 'node:process';

import { loadRootEnv, rootEnvFile } from '@deeppull/config/env';
import { defineConfig } from 'drizzle-kit';

/**
 * Drizzle Kit settings of the Supabase helper backend (docs/runbooks/supabase.md).
 *
 * `pnpm --filter @deeppull/backend db:generate` writes migrations from `src/db/schema.ts`;
 * `pnpm --filter @deeppull/backend db:migrate` applies every migration of `drizzle/` in order,
 * the custom SQL ones included. The connection string is the server variable
 * `SUPABASE_DB_SECRET_URL` of the single root `.env` (docs/adr/0012-single-root-env.md). Its
 * name matches the secret rule of `@deeppull/config/env`, so the web build fails if its value
 * ever reaches the bundle. It is never a `VITE_` variable.
 */

export const DATABASE_URL_VARIABLE = 'SUPABASE_DB_SECRET_URL';

loadRootEnv(process.env, rootEnvFile(process.cwd()), [DATABASE_URL_VARIABLE]);

const url = process.env[DATABASE_URL_VARIABLE]?.trim() ?? '';
const needsDatabase = process.argv.some((argument) =>
  ['migrate', 'push', 'pull', 'studio', 'check'].includes(argument),
);
if (needsDatabase && url === '') {
  throw new Error(
    `${DATABASE_URL_VARIABLE} is not set. Put the session pooler connection string of the Supabase project in the root .env (docs/runbooks/supabase.md).`,
  );
}

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './drizzle',
  // Only the tables of this schema are managed; Supabase owns auth, storage, realtime, vault.
  schemaFilter: ['public'],
  // anon, authenticated, service_role, and the other Supabase roles exist already.
  entities: { roles: { provider: 'supabase' } },
  migrations: { schema: 'drizzle', table: '__drizzle_migrations' },
  dbCredentials: { url },
  strict: true,
  verbose: true,
});
