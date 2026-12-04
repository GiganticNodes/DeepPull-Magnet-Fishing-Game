import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import * as prettier from 'prettier';

import { REPO_ROOT } from './paths.ts';

export function sha256(bytes: Uint8Array | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

let prettierOptions: Promise<prettier.Options> | undefined;

/**
 * JSON in the repository's Prettier style, so `prettier --check .` passes on every generated
 * file. The configuration is resolved from the repository root, wherever the file goes.
 */
export async function formatJson(value: unknown): Promise<string> {
  prettierOptions ??= prettier
    .resolveConfig(path.join(REPO_ROOT, 'package.json'))
    .then((options) => options ?? {});
  const options = await prettierOptions;
  return prettier.format(JSON.stringify(value), { ...options, parser: 'json' });
}

async function readIfExists(file: string): Promise<Uint8Array | undefined> {
  try {
    return new Uint8Array(await readFile(file));
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
    throw error;
  }
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.byteLength === b.byteLength && Buffer.compare(a, b) === 0;
}

/**
 * Writes a file only when its content changes (so unchanged outputs keep their timestamps and
 * git sees no churn), through a temporary file and a rename so a reader never sees half of it.
 * Returns true when the file was written.
 */
export async function writeIfChanged(file: string, content: Uint8Array | string): Promise<boolean> {
  const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
  const existing = await readIfExists(file);
  if (existing !== undefined && sameBytes(existing, bytes)) return false;
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, bytes);
  try {
    await rename(temporary, file);
  } catch (error) {
    // Windows refuses the rename while another process holds the target open.
    await rm(temporary, { force: true });
    if (
      error instanceof Error &&
      'code' in error &&
      (error.code === 'EPERM' || error.code === 'EBUSY')
    ) {
      await writeFile(file, bytes);
    } else {
      throw error;
    }
  }
  return true;
}

/** The sha256 of a file, or undefined when it does not exist. */
export async function fileSha256(file: string): Promise<string | undefined> {
  const bytes = await readIfExists(file);
  return bytes === undefined ? undefined : sha256(bytes);
}

/** True when the path lies inside the directory (never the directory itself). */
export function isInside(directory: string, file: string): boolean {
  const relative = path.relative(path.resolve(directory), path.resolve(file));
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}
