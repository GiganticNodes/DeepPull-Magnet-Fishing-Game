import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { formatGameModule } from './format-game-module.ts';
import { GENERATED_FILE } from './emit-game-module.ts';

/**
 * Writes `supabase/functions/index-events/generated/game.ts` from what `@deeppull/fhe-client`
 * publishes (the game ABI and the recorded season deployments). Run it after a new season is
 * deployed or the game ABI changed, then deploy the function again (docs/runbooks/supabase.md).
 */

const workspaceRoot = path.join(import.meta.dirname, '..');
const target = path.join(workspaceRoot, GENERATED_FILE);

await mkdir(path.dirname(target), { recursive: true });
await writeFile(target, await formatGameModule(target), 'utf8');

console.log(`Wrote ${path.relative(workspaceRoot, target)}`);
