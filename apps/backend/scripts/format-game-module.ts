import { deepPullGameAbi, seasonInstances } from '@deeppull/fhe-client/node';
import { format, resolveConfig } from 'prettier';

import { emitGameModule } from './emit-game-module.ts';

/**
 * The generated module as codegen writes it: built from the published ABI and deployments of
 * `@deeppull/fhe-client`, formatted with the Prettier config that applies to `file`.
 */
export async function formatGameModule(file: string): Promise<string> {
  const source = emitGameModule(deepPullGameAbi, seasonInstances);
  const config = (await resolveConfig(file)) ?? {};
  return format(source, { ...config, filepath: file });
}
