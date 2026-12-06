import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { findRepoRoot, serverSecretValues } from '@deeppull/config/env';
import { loadEnv } from 'vite';
import { describe, expect, it } from 'vitest';

import {
  clientNamesProblem,
  clientPrefixProblem,
  leakedSecretNames,
  viteEnvFileNames,
} from './client-env-guard.ts';

/** A root `.env` like the real one, with fake secrets. */
const ROOT_ENV = [
  'VITE_SEPOLIA_RPC_URL=',
  'VITE_DEFAULT_SEASON=showcase',
  'ELEVENLABS_API_KEY=sk_fake_elevenlabs_key',
  'TOKTX_PATH=C:/Program Files/KTX-Software/bin/toktx.exe',
  'SEPOLIA_RPC_URL=https://rpc.invalid/fake-key',
  `BOT_PRIVATE_KEYS=0x${'a'.repeat(64)},0x${'b'.repeat(64)}`,
  'BOT_TARGETS=rope',
].join('\n');

describe('the root .env seen by Vite', () => {
  it('exposes only the VITE_ variables to the client', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'deeppull-vite-env-'));
    writeFileSync(path.join(dir, '.env'), ROOT_ENV);
    // `loadEnv` lets a VITE_ variable of the process win over the file, and Vitest copies the
    // developer's own root `.env` into the process: read the fake file without them.
    const inherited = Object.entries(process.env).filter(([name]) => name.startsWith('VITE_'));
    for (const [name] of inherited) Reflect.deleteProperty(process.env, name);
    try {
      const env = loadEnv('production', dir, 'VITE_');
      expect(env).toEqual({ VITE_SEPOLIA_RPC_URL: '', VITE_DEFAULT_SEASON: 'showcase' });
    } finally {
      for (const [name, value] of inherited) process.env[name] = value;
    }
  });

  it('is read from the repository root', () => {
    const root = findRepoRoot(import.meta.dirname);
    expect(root).toBeDefined();
    expect(path.relative(root ?? '', import.meta.dirname)).toBe(
      path.join('apps', 'web', 'src', 'lib'),
    );
  });

  it('lists every file Vite reads for a mode', () => {
    expect(viteEnvFileNames('production')).toEqual([
      '.env',
      '.env.local',
      '.env.production',
      '.env.production.local',
    ]);
  });
});

describe('clientPrefixProblem', () => {
  it('accepts exactly VITE_', () => {
    expect(clientPrefixProblem('VITE_')).toBeUndefined();
    expect(clientPrefixProblem(['VITE_'])).toBeUndefined();
  });

  it('refuses an empty or a wider prefix', () => {
    expect(clientPrefixProblem('')).toBeDefined();
    expect(clientPrefixProblem(['VITE_', 'BOT_'])).toBeDefined();
  });
});

describe('clientNamesProblem', () => {
  it('accepts the client variables of the game', () => {
    expect(
      clientNamesProblem(['VITE_SEPOLIA_RPC_URL', 'VITE_DEFAULT_SEASON', 'MODE']),
    ).toBeUndefined();
  });

  it('refuses a client variable named like a secret, naming it', () => {
    expect(clientNamesProblem(['VITE_ELEVENLABS_API_KEY'])).toContain('VITE_ELEVENLABS_API_KEY');
  });
});

describe('leakedSecretNames', () => {
  const secrets = serverSecretValues(ROOT_ENV);

  it('finds the server secrets of the root .env, never a client value or a path', () => {
    expect(new Set(secrets.map((secret) => secret.name))).toEqual(
      new Set(['ELEVENLABS_API_KEY', 'BOT_PRIVATE_KEYS']),
    );
  });

  it('names a secret whose value appears in built code, without its value', () => {
    const code = `const k = "0x${'b'.repeat(64)}"; const season = "showcase";`;
    const leaked = leakedSecretNames(code, secrets);
    expect(leaked).toEqual(['BOT_PRIVATE_KEYS']);
    expect(leaked.join(' ')).not.toContain('0x');
  });

  it('passes clean code', () => {
    expect(leakedSecretNames('const season = "showcase";', secrets)).toEqual([]);
  });
});
