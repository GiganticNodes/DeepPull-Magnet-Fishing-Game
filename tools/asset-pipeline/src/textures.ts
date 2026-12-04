import { execFile } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ImageUtils, Material, type Document, type Texture } from '@gltf-transform/core';
import { KHRTextureBasisu } from '@gltf-transform/extensions';

/** Runs an executable without a shell and collects its output. */
export type CommandRunner = (
  command: string,
  args: readonly string[],
) => Promise<{ readonly code: number; readonly stdout: string; readonly stderr: string }>;

export const runCommand: CommandRunner = (command, args) =>
  new Promise((resolve) => {
    execFile(
      command,
      [...args],
      { windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout, stderr) => {
        const code = error === null ? 0 : typeof error.code === 'number' ? error.code : 1;
        resolve({ code, stdout, stderr: error !== null && stderr === '' ? error.message : stderr });
      },
    );
  });

export interface Toktx {
  readonly path: string;
  readonly version: string;
}

export type ToktxDetection =
  | { readonly available: true; readonly toktx: Toktx }
  | { readonly available: false; readonly reason: string };

function isExecutableFile(file: string): boolean {
  try {
    if (!statSync(file).isFile()) return false;
    if (process.platform !== 'win32') accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** The first `toktx` on PATH (with the PATHEXT extensions on Windows), or undefined. */
export function findOnPath(
  name: string,
  env: Readonly<Record<string, string | undefined>>,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  const pathValue = env.PATH ?? env.Path ?? '';
  const extensions =
    platform === 'win32'
      ? (env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';').filter((ext) => ext !== '')
      : [''];
  for (const directory of pathValue.split(path.delimiter)) {
    if (directory.trim() === '') continue;
    for (const extension of extensions) {
      const candidate = path.join(directory, `${name}${extension.toLowerCase()}`);
      if (isExecutableFile(candidate)) return candidate;
    }
  }
  return undefined;
}

/**
 * Finds KTX-Software's `toktx`: the explicit path (`--toktx` or `TOKTX_PATH`) or PATH. It must
 * run and report version 4 or later, the first with KTX2 and Basis Universal output.
 */
export async function detectToktx(
  explicit: string | undefined,
  env: Readonly<Record<string, string | undefined>>,
  runner: CommandRunner = runCommand,
): Promise<ToktxDetection> {
  const candidate = explicit ?? findOnPath('toktx', env);
  if (candidate === undefined) {
    return {
      available: false,
      reason: 'toktx was not found: TOKTX_PATH is not set and toktx is not on PATH',
    };
  }
  if (!isExecutableFile(candidate)) {
    return { available: false, reason: `toktx was not found at ${candidate}` };
  }
  const result = await runner(candidate, ['--version']);
  const output = `${result.stdout} ${result.stderr}`;
  const match = /v?(\d+)\.(\d+)(?:\.(\d+))?/.exec(output);
  if (result.code !== 0 || match?.[1] === undefined) {
    return { available: false, reason: `${candidate} --version failed: ${output.trim()}` };
  }
  if (Number(match[1]) < 4) {
    return {
      available: false,
      reason: `${candidate} is version ${match[0]}; KTX2 output needs toktx 4 or later`,
    };
  }
  return { available: true, toktx: { path: candidate, version: match[0] } };
}

/** Color textures are sRGB and go to ETC1S; normal and ORM data are linear and go to UASTC. */
export type TextureUse = 'color' | 'data';

/** How a texture is used by the materials of the document. */
export function textureUse(texture: Texture): TextureUse {
  for (const parent of texture.listParents()) {
    if (!(parent instanceof Material)) continue;
    if (parent.getBaseColorTexture() === texture || parent.getEmissiveTexture() === texture)
      return 'color';
  }
  return 'data';
}

/**
 * toktx arguments, following the glTF Transform CLI defaults: ETC1S (quality 128, compression
 * level 1) for sRGB color, UASTC (level 2, zstd 18) for linear data, mipmaps for both.
 */
export function toktxArguments(use: TextureUse, output: string, input: string): string[] {
  return ['--t2', '--genmipmap', ...encodingArguments(use), output, input];
}

/** The encoder settings of a texture use, shared with the impostor atlases (`impostor/`). */
export function encodingArguments(use: TextureUse): string[] {
  return use === 'color'
    ? ['--encode', 'etc1s', '--clevel', '1', '--qlevel', '128', '--assign_oetf', 'srgb']
    : [
        '--encode',
        'uastc',
        '--uastc_quality',
        '2',
        '--zcmp',
        '18',
        '--assign_oetf',
        'linear',
        '--assign_primaries',
        'none',
      ];
}

export interface TextureRecord {
  readonly name: string;
  readonly use: TextureUse;
  readonly mimeType: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
}

/** The textures of a document as they will be written. */
export function listTextureRecords(document: Document): TextureRecord[] {
  return document
    .getRoot()
    .listTextures()
    .map((texture) => {
      const image = texture.getImage();
      const size = image === null ? null : ImageUtils.getSize(image, texture.getMimeType());
      return {
        name: texture.getName() !== '' ? texture.getName() : texture.getURI(),
        use: textureUse(texture),
        mimeType: texture.getMimeType(),
        width: size?.[0] ?? 0,
        height: size?.[1] ?? 0,
        bytes: image?.byteLength ?? 0,
      };
    });
}

/**
 * Encodes every PNG or JPEG texture of the document as KTX2 (KHR_texture_basisu) with toktx.
 * Throws when an image cannot be encoded, so a file never ships half converted.
 */
export async function encodeTexturesKtx2(
  document: Document,
  toktx: Toktx,
  runner: CommandRunner = runCommand,
): Promise<void> {
  const textures = document
    .getRoot()
    .listTextures()
    .filter((texture) => ['image/png', 'image/jpeg'].includes(texture.getMimeType()));
  if (textures.length === 0) return;
  const directory = await mkdtemp(path.join(os.tmpdir(), 'deeppull-ktx2-'));
  try {
    for (const [index, texture] of textures.entries()) {
      const image = texture.getImage();
      if (image === null) continue;
      const size = ImageUtils.getSize(image, texture.getMimeType());
      if (size === null || size[0] % 4 !== 0 || size[1] % 4 !== 0) {
        throw new RangeError(
          `Texture ${texture.getName()} is ${size?.join(' x ') ?? 'of unknown size'}; KTX2 needs sides that are multiples of 4.`,
        );
      }
      const input = path.join(
        directory,
        `${index}${texture.getMimeType() === 'image/png' ? '.png' : '.jpg'}`,
      );
      const output = path.join(directory, `${index}.ktx2`);
      await writeFile(input, image);
      const result = await runner(toktx.path, toktxArguments(textureUse(texture), output, input));
      if (result.code !== 0) {
        throw new Error(`toktx failed on texture ${texture.getName()}: ${result.stderr.trim()}`);
      }
      const uri = texture.getURI();
      texture
        .setImage(new Uint8Array(await readFile(output)))
        .setMimeType('image/ktx2')
        .setURI(uri === '' ? '' : uri.replace(/\.(png|jpe?g)$/i, '.ktx2'));
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
  document.createExtension(KHRTextureBasisu).setRequired(true);
}
