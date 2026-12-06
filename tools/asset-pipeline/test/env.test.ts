import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { findRepoRoot } from '@deeppull/config/env';
import { describe, expect, it } from 'vitest';

import { ENV_FILE, loadPipelineEnv } from '../src/env.ts';
import { REPO_ROOT } from '../src/paths.ts';

describe('the pipeline settings file', () => {
  it('is the single .env at the repository root', () => {
    expect(findRepoRoot(import.meta.dirname)).toBe(REPO_ROOT);
    expect(ENV_FILE).toBe(path.join(REPO_ROOT, '.env'));
  });
});

describe('loadPipelineEnv', () => {
  it('sets only the pipeline entries and returns only their names', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'deeppull-env-'));
    const file = path.join(dir, '.env');
    writeFileSync(
      file,
      'ELEVENLABS_API_KEY=secret-value\nFFMPEG_PATH=\nBOT_PRIVATE_KEYS=0xabc\nVITE_DEFAULT_SEASON=live\n',
    );
    const env: Record<string, string | undefined> = {};
    expect(loadPipelineEnv(env, file)).toEqual(['ELEVENLABS_API_KEY']);
    expect(env).toEqual({ ELEVENLABS_API_KEY: 'secret-value' });
  });

  it('lets a value set in the shell win over the file', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'deeppull-env-'));
    const file = path.join(dir, '.env');
    writeFileSync(file, 'TOKTX_PATH=C:/from-file/toktx.exe\n');
    const env: Record<string, string | undefined> = { TOKTX_PATH: 'C:/shell/toktx.exe' };
    expect(loadPipelineEnv(env, file)).toEqual([]);
    expect(env).toEqual({ TOKTX_PATH: 'C:/shell/toktx.exe' });
  });

  it('does nothing without a file', () => {
    const env: Record<string, string | undefined> = {};
    expect(loadPipelineEnv(env, path.join(tmpdir(), 'deeppull-no-such-dir', '.env'))).toEqual([]);
    expect(env).toEqual({});
  });
});
