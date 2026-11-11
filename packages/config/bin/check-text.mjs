#!/usr/bin/env node
/**
 * Repository text check: fails when a file that git tracks (or would track)
 * contains a forbidden character. Run from the repository root.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import { findForbiddenCharacters, isTextFile } from '../src/check-text.mjs';

const root = process.cwd();

let listing;
try {
  listing = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
} catch (error) {
  console.error('Text check could not list files with git. Run it inside the repository.');
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

const files = listing.split('\0').filter((file) => file !== '' && isTextFile(file));
let findingCount = 0;
let checkedCount = 0;

for (const file of files) {
  let text;
  try {
    text = readFileSync(path.join(root, file), 'utf8');
  } catch (error) {
    // A file that is deleted in the working tree is still listed by the index.
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') continue;
    throw error;
  }
  checkedCount += 1;
  for (const finding of findForbiddenCharacters(text)) {
    console.error(`${file}:${finding.line}:${finding.column} ${finding.name}`);
    findingCount += 1;
  }
}

if (findingCount > 0) {
  console.error(`\nText check failed: ${findingCount} forbidden character(s) found.`);
  console.error('Use a colon, a comma, or parentheses instead (CLAUDE.md section 11).');
  process.exit(1);
}

console.log(`Text check passed (${checkedCount} files).`);
