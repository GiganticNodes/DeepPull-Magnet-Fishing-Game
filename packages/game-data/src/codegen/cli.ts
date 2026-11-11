/**
 * Codegen entry point: validates the game data and writes the generated files.
 *
 *   node src/codegen/cli.ts [--out <directory>] [--contracts <directory>]
 *
 * Node 24 runs this file straight from source, so codegen never works from
 * stale build output. Without arguments the JSON files go to `dist/generated`
 * of this package and the Solidity files to `contracts/generated` of
 * `@deeppull/contracts`. A validation problem writes nothing and exits with
 * code 1, which fails the build.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { validateGameData } from '../validate.ts';
import { buildGeneratedFiles, type GeneratedFile } from './emit-json.ts';
import { buildSolidityFiles } from './emit-solidity.ts';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const USAGE = 'Usage: node src/codegen/cli.ts [--out <directory>] [--contracts <directory>]';

interface Options {
  /** Folder for the JSON files. */
  outDir: string;
  /** Folder for the Solidity files. */
  contractsDir: string;
}

function parseArguments(argv: readonly string[]): Options {
  const options: Options = {
    outDir: path.join(packageRoot, 'dist', 'generated'),
    contractsDir: path.resolve(packageRoot, '..', 'contracts', 'contracts', 'generated'),
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument !== '--out' && argument !== '--contracts') {
      throw new Error(`Unknown argument: ${String(argument)}`);
    }
    const value = argv[index + 1];
    if (value === undefined) {
      throw new Error(`${argument} needs a directory.`);
    }
    if (argument === '--out') {
      options.outDir = path.resolve(value);
    } else {
      options.contractsDir = path.resolve(value);
    }
    index += 1;
  }
  return options;
}

function writeFiles(directory: string, files: readonly GeneratedFile[]): void {
  mkdirSync(directory, { recursive: true });
  for (const file of files) {
    writeFileSync(path.join(directory, file.path), file.content, 'utf8');
  }
}

function main(argv: readonly string[]): number {
  let options: Options;
  try {
    options = parseArguments(argv);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error(USAGE);
    return 1;
  }

  const problems = validateGameData();
  if (problems.length > 0) {
    console.error(`Game data is invalid (${problems.length} problems). Nothing was written.`);
    for (const problem of problems) console.error(`- ${problem}`);
    return 1;
  }

  const jsonFiles = buildGeneratedFiles();
  const solidityFiles = buildSolidityFiles();
  writeFiles(options.outDir, jsonFiles);
  writeFiles(options.contractsDir, solidityFiles);
  console.log(`Wrote ${jsonFiles.length} JSON files to ${options.outDir}`);
  console.log(`Wrote ${solidityFiles.length} Solidity files to ${options.contractsDir}`);
  return 0;
}

process.exitCode = main(process.argv.slice(2));
