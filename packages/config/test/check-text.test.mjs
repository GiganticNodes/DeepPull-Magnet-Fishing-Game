import assert from 'node:assert/strict';
import test from 'node:test';

import { findForbiddenCharacters, isTextFile } from '../src/check-text.mjs';

// Built from code points so that this file passes the check it tests.
const EM_DASH = String.fromCodePoint(0x2014);
const EN_DASH = String.fromCodePoint(0x2013);

test('reports an em dash with its position', () => {
  assert.deepEqual(findForbiddenCharacters(`ok\nbad ${EM_DASH} dash`), [
    { line: 2, column: 5, name: 'em dash (U+2014)' },
  ]);
});

test('accepts hyphens and en dashes', () => {
  assert.deepEqual(findForbiddenCharacters(`a - b, c-d, 1${EN_DASH}2`), []);
});

test('reports every occurrence on a line', () => {
  assert.deepEqual(
    findForbiddenCharacters(`${EM_DASH}a${EM_DASH}`).map((finding) => finding.column),
    [1, 3],
  );
});

test('counts lines correctly in files with CRLF line endings', () => {
  assert.deepEqual(findForbiddenCharacters(`one\r\ntwo\r\n${EM_DASH}`), [
    { line: 3, column: 1, name: 'em dash (U+2014)' },
  ]);
});

test('treats source and document files as text', () => {
  assert.equal(isTextFile('docs/PRD.md'), true);
  assert.equal(isTextFile('packages/game-data/src/index.ts'), true);
  assert.equal(isTextFile('.gitignore'), true);
});

test('skips binary assets whatever the letter case of the extension', () => {
  assert.equal(isTextFile('apps/web/public/assets/models/car.glb'), false);
  assert.equal(isTextFile('assets-src/audio/sfx/splash.MP3'), false);
});
