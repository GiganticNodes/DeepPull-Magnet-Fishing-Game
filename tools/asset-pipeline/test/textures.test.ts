import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  detectToktx,
  encodeTexturesKtx2,
  findOnPath,
  listTextureRecords,
  toktxArguments,
  type CommandRunner,
} from '../src/textures.ts';
import { createModelDocument, makePng } from './fixtures.ts';

let directory: string;
let fakeToktx: string;

beforeEach(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), 'deeppull-textures-'));
  fakeToktx = path.join(directory, process.platform === 'win32' ? 'toktx.exe' : 'toktx');
  await writeFile(fakeToktx, 'not a real executable');
  if (process.platform !== 'win32') await chmod(fakeToktx, 0o755);
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

/** A runner that answers --version and writes a placeholder KTX2 file for each encode. */
function fakeRunner(version: string, calls: (readonly string[])[] = []): CommandRunner {
  return async (_command, args) => {
    calls.push(args);
    if (args[0] === '--version') return { code: 0, stdout: `toktx ${version}\n`, stderr: '' };
    const output = args.at(-2);
    if (output === undefined) return { code: 1, stdout: '', stderr: 'no output' };
    await writeFile(output, new Uint8Array([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb]));
    return { code: 0, stdout: '', stderr: '' };
  };
}

describe('toktx detection', () => {
  it('finds toktx on PATH, with the PATHEXT extensions on Windows', () => {
    const env = { PATH: ['/nowhere', directory].join(path.delimiter), PATHEXT: '.COM;.EXE' };
    expect(findOnPath('toktx', env)).toBe(fakeToktx);
    expect(findOnPath('toktx', { PATH: '' })).toBeUndefined();
  });

  it('reports a clear reason when toktx is missing or too old', async () => {
    const missing = await detectToktx(undefined, { PATH: '' });
    expect(missing).toEqual({
      available: false,
      reason: 'toktx was not found: TOKTX_PATH is not set and toktx is not on PATH',
    });
    const wrongPath = await detectToktx(path.join(directory, 'missing.exe'), {});
    expect(wrongPath.available).toBe(false);
    const old = await detectToktx(fakeToktx, {}, fakeRunner('v3.9.0'));
    expect(old.available).toBe(false);
    const failing = await detectToktx(fakeToktx, {}, () =>
      Promise.resolve({ code: 1, stdout: '', stderr: 'crash' }),
    );
    expect(failing.available).toBe(false);
  });

  it('accepts toktx 4 or later and records its version', async () => {
    const found = await detectToktx(fakeToktx, {}, fakeRunner('v4.3.2'));
    expect(found).toEqual({ available: true, toktx: { path: fakeToktx, version: 'v4.3.2' } });
  });
});

describe('KTX2 encoding', () => {
  it('uses ETC1S for sRGB color and UASTC for linear data', () => {
    expect(toktxArguments('color', 'out.ktx2', 'in.png')).toEqual([
      '--t2',
      '--genmipmap',
      '--encode',
      'etc1s',
      '--clevel',
      '1',
      '--qlevel',
      '128',
      '--assign_oetf',
      'srgb',
      'out.ktx2',
      'in.png',
    ]);
    const data = toktxArguments('data', 'out.ktx2', 'in.png');
    expect(data).toContain('uastc');
    expect(data).toEqual(expect.arrayContaining(['--assign_oetf', 'linear', '--zcmp', '18']));
  });

  it('replaces every PNG texture with KTX2 and requires KHR_texture_basisu', async () => {
    const document = createModelDocument({ slot: 'safe' });
    const calls: (readonly string[])[] = [];
    await encodeTexturesKtx2(
      document,
      { path: fakeToktx, version: 'v4.3.2' },
      fakeRunner('v4.3.2', calls),
    );
    const records = listTextureRecords(document);
    expect(records.every((record) => record.mimeType === 'image/ktx2')).toBe(true);
    const extension = document
      .getRoot()
      .listExtensionsUsed()
      .find((used) => used.extensionName === 'KHR_texture_basisu');
    expect(extension?.isRequired()).toBe(true);
    const encodings = calls.map((args) => args[args.indexOf('--encode') + 1]).sort();
    expect(encodings).toEqual(['etc1s', 'uastc', 'uastc']);
  });

  it('refuses a texture whose sides are not multiples of 4', async () => {
    const document = createModelDocument({ slot: 'odd', texture: false });
    const texture = document.createTexture('odd').setImage(makePng(6, 6)).setMimeType('image/png');
    document.getRoot().listMaterials()[0]?.setBaseColorTexture(texture);
    await expect(
      encodeTexturesKtx2(document, { path: fakeToktx, version: 'v4.3.2' }, fakeRunner('v4.3.2')),
    ).rejects.toThrow(/multiples of 4/);
  });
});
