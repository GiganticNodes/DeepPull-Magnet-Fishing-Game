/**
 * Codegen entry point: validates the game data and writes the generated files.
 *
 *   node src/codegen/cli.ts [--out <directory>]
 *
 * Node 24 runs this file straight from source, so codegen never works from
 * stale build output. Without `--out` the files go to `dist/generated` of this
 * package. A validation problem writes nothing and exits with code 1, which
 * fails the build.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { validateGameData } from '../validate.ts';
import { buildGeneratedFiles } from './emit-json.ts';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function parseOutDir(argv: readonly string[]): string {
  let outDir = path.join(packageRoot, 'dist', 'generated');
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument !== '--out') {
      throw new Error(`Unknown argument: ${String(argument)}`);
    }
    const value = argv[index + 1];
    if (value === undefined) {
      throw new Error('--out needs a directory.');
    }
    outDir = path.resolve(value);
    index += 1;
  }
  return outDir;
}

function main(argv: readonly string[]): number {
  let outDir: string;
  try {
    outDir = parseOutDir(argv);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error('Usage: node src/codegen/cli.ts [--out <directory>]');
    return 1;
  }

  const problems = validateGameData();
  if (problems.length > 0) {
    console.error(`Game data is invalid (${problems.length} problems). Nothing was written.`);
    for (const problem of problems) console.error(`- ${problem}`);
    return 1;
  }

  const files = buildGeneratedFiles();
  mkdirSync(outDir, { recursive: true });
  for (const file of files) {
    writeFileSync(path.join(outDir, file.path), file.content, 'utf8');
  }
  console.log(`Wrote ${files.length} generated files to ${outDir}`);
  return 0;
}

process.exitCode = main(process.argv.slice(2));
