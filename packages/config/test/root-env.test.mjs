import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  envEntriesToSet,
  findRepoRoot,
  loadRootEnv,
  rootEnvFile,
  secretClientNames,
  serverSecretValues,
} from '../src/root-env.mjs';

/** A throwaway repository: a root with `pnpm-workspace.yaml` and a nested workspace folder. */
function fakeRepo() {
  const root = mkdtempSync(path.join(tmpdir(), 'deeppull-root-env-'));
  writeFileSync(path.join(root, 'pnpm-workspace.yaml'), 'packages:\n  - tools/*\n');
  const workspace = path.join(root, 'tools', 'some-tool', 'src');
  mkdirSync(workspace, { recursive: true });
  return { root, workspace };
}

test('finds the repository root from a nested folder', () => {
  const { root, workspace } = fakeRepo();
  assert.equal(findRepoRoot(workspace), root);
  assert.equal(rootEnvFile(workspace), path.join(root, '.env'));
});

test('finds this repository root from this test', () => {
  const root = findRepoRoot(import.meta.dirname);
  assert.ok(root !== undefined);
  assert.equal(path.basename(path.relative(root, import.meta.dirname)), 'test');
});

test('returns undefined outside a repository', () => {
  const lonely = mkdtempSync(path.join(tmpdir(), 'deeppull-no-repo-'));
  // The temporary folder is not inside a pnpm workspace on any CI runner or developer machine.
  assert.equal(findRepoRoot(lonely), undefined);
});

test('skips empty values, so the empty template fields mean "not set"', () => {
  const text = 'ELEVENLABS_API_KEY=\nFFMPEG_PATH=   \nTOKTX_PATH=C:/tools/toktx.exe\n';
  assert.deepEqual(envEntriesToSet(text, {}), { TOKTX_PATH: 'C:/tools/toktx.exe' });
});

test('never lets an empty value with a trailing blank swallow the next line', () => {
  const text = 'ELEVENLABS_API_KEY= \r\nFFMPEG_PATH=\t\nTOKTX_PATH=C:/tools/toktx.exe\r\n';
  assert.deepEqual(envEntriesToSet(text, {}), { TOKTX_PATH: 'C:/tools/toktx.exe' });
});

test('keeps a value already set in the environment', () => {
  const text = 'TOKTX_PATH=C:/from-file/toktx.exe\nBLENDER_PATH=C:/from-file/blender.exe\n';
  assert.deepEqual(envEntriesToSet(text, { TOKTX_PATH: 'C:/shell/toktx.exe', BLENDER_PATH: '' }), {
    BLENDER_PATH: 'C:/from-file/blender.exe',
  });
});

test('reads comments and quoted paths with spaces', () => {
  const text =
    '# Blender\nBLENDER_PATH="C:/Program Files/Blender Foundation/Blender 5.3/blender.exe"\n';
  assert.deepEqual(envEntriesToSet(text, {}), {
    BLENDER_PATH: 'C:/Program Files/Blender Foundation/Blender 5.3/blender.exe',
  });
});

test('loads the root file and returns only the names it set', () => {
  const { root } = fakeRepo();
  const file = path.join(root, '.env');
  writeFileSync(file, 'ELEVENLABS_API_KEY=secret-value\nFFMPEG_PATH=\n');
  /** @type {Record<string, string | undefined>} */
  const env = {};
  assert.deepEqual(loadRootEnv(env, file), ['ELEVENLABS_API_KEY']);
  assert.deepEqual(env, { ELEVENLABS_API_KEY: 'secret-value' });
});

test('loads only the names a tool asks for', () => {
  const { root } = fakeRepo();
  const file = path.join(root, '.env');
  writeFileSync(file, 'TOKTX_PATH=C:/tools/toktx.exe\nBOT_PRIVATE_KEYS=0xabc\n');
  /** @type {Record<string, string | undefined>} */
  const env = {};
  assert.deepEqual(loadRootEnv(env, file, ['TOKTX_PATH', 'FFMPEG_PATH']), ['TOKTX_PATH']);
  assert.deepEqual(env, { TOKTX_PATH: 'C:/tools/toktx.exe' });
});

test('does nothing without a file', () => {
  /** @type {Record<string, string | undefined>} */
  const env = {};
  assert.deepEqual(loadRootEnv(env, path.join(tmpdir(), 'deeppull-no-such-dir', '.env')), []);
  assert.deepEqual(env, {});
});

test('lists the server secrets, one entry per comma separated key', () => {
  const text = [
    'VITE_DEFAULT_SEASON=live',
    'ELEVENLABS_API_KEY=sk_abcdefghijkl',
    'BOT_PRIVATE_KEYS=0xaaaaaaaaaa,0xbbbbbbbbbb',
    'BOT_TARGETS=rope,heavyTruck,craneDetector3',
    'TOKTX_PATH=C:/Program Files/KTX-Software/bin/toktx.exe',
    'SHORT_KEY=abc',
  ].join('\n');
  const found = serverSecretValues(text).sort((a, b) => a.value.localeCompare(b.value));
  assert.deepEqual(found, [
    { name: 'BOT_PRIVATE_KEYS', value: '0xaaaaaaaaaa' },
    { name: 'BOT_PRIVATE_KEYS', value: '0xbbbbbbbbbb' },
    { name: 'ELEVENLABS_API_KEY', value: 'sk_abcdefghijkl' },
  ]);
});

test('skips a secret value that a client variable also holds on purpose', () => {
  const text = 'VITE_SHARED=same-value-123\nSOME_API_KEY=same-value-123\n';
  assert.deepEqual(serverSecretValues(text), []);
});

test('flags client variables named like secrets', () => {
  assert.deepEqual(
    secretClientNames(['VITE_DEFAULT_SEASON', 'VITE_ELEVENLABS_API_KEY', 'BOT_PRIVATE_KEYS']),
    ['VITE_ELEVENLABS_API_KEY'],
  );
});
