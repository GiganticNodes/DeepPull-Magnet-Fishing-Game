import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { generateDrizzleJson, generateMigration } from 'drizzle-kit/api';
import { describe, expect, it } from 'vitest';

import * as schema from '../src/db/schema.ts';

// drizzle-kit/api types its snapshots with zod, which it bundles without the zod types, so the
// snapshot types resolve to nothing. The values pass through `unknown` instead.
const migrationBetween = generateMigration as (prev: unknown, cur: unknown) => Promise<string[]>;
const snapshotOf = generateDrizzleJson as (
  imports: Record<string, unknown>,
  prevId: string,
  schemaFilters: string[],
) => unknown;

/**
 * The committed migrations and the Drizzle schema must say the same: a schema change without
 * `pnpm --filter @deeppull/backend db:generate` fails here instead of on the next deployment.
 */
describe('the Drizzle schema', () => {
  it('has no change that the migrations of drizzle/ do not hold', async () => {
    const meta = path.join(import.meta.dirname, '..', 'drizzle', 'meta');
    const journal = JSON.parse(await readFile(path.join(meta, '_journal.json'), 'utf8')) as {
      entries: { idx: number }[];
    };
    const last = journal.entries.at(-1);
    if (last === undefined) throw new Error('The journal has no migration.');
    const snapshotFile = path.join(meta, `${String(last.idx).padStart(4, '0')}_snapshot.json`);
    const snapshot = JSON.parse(await readFile(snapshotFile, 'utf8')) as { readonly id: string };
    const current = snapshotOf(schema, snapshot.id, ['public']);
    expect(await migrationBetween(snapshot, current)).toEqual([]);
  });
});
