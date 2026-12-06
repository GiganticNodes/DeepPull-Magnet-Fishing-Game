import { readFileSync } from 'node:fs';
import path from 'node:path';

import { findRepoRoot, rootEnvFile } from '@deeppull/config/env';
import { describe, expect, it } from 'vitest';

import { BOT_ENV_NAMES } from '../src/config.ts';

describe('the bot settings file', () => {
  it('is the single .env at the repository root, found from the bot sources', () => {
    const sources = path.resolve(import.meta.dirname, '..', 'src');
    const root = findRepoRoot(sources);
    expect(root).toBeDefined();
    expect(path.relative(root ?? '', sources)).toBe(path.join('tools', 'demo-bot', 'src'));
    expect(rootEnvFile(sources)).toBe(path.join(root ?? '', '.env'));
  });
});

describe('BOT_ENV_NAMES', () => {
  it('lists every .env setting the bot reads, and nothing of the other tools', () => {
    const sources = path.resolve(import.meta.dirname, '..', 'src', 'config.ts');
    const read = new Set(
      [
        ...readFileSync(sources, 'utf8').matchAll(
          /(?:setting|parseFlag)\(environment, '([A-Z_]+)'\)/g,
        ),
      ].map((match) => match[1]),
    );
    expect(new Set(BOT_ENV_NAMES)).toEqual(read);
    expect(BOT_ENV_NAMES).not.toContain('ELEVENLABS_API_KEY');
  });
});
