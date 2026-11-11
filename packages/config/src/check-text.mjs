import path from 'node:path';

/**
 * Characters that must never appear in repository text (CLAUDE.md section 11).
 * They are built from code points so that this file passes its own check.
 */
export const FORBIDDEN_CHARACTERS = [
  { char: String.fromCodePoint(0x2014), name: 'em dash (U+2014)' },
];

const BINARY_EXTENSIONS = new Set([
  '.blend',
  '.bin',
  '.gif',
  '.glb',
  '.ico',
  '.jpeg',
  '.jpg',
  '.ktx2',
  '.mp3',
  '.ogg',
  '.pdf',
  '.png',
  '.ttf',
  '.wav',
  '.webp',
  '.woff',
  '.woff2',
  '.zip',
]);

/**
 * @param {string} filePath Repository relative path.
 * @returns {boolean} True unless the extension marks a binary asset.
 */
export function isTextFile(filePath) {
  return !BINARY_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

/**
 * @param {string} text File contents.
 * @returns {{ line: number, column: number, name: string }[]} One finding per
 *   occurrence, in reading order, with 1 based line and column numbers.
 */
export function findForbiddenCharacters(text) {
  const findings = [];
  const lines = text.split('\n');
  for (const [index, line] of lines.entries()) {
    for (const { char, name } of FORBIDDEN_CHARACTERS) {
      let column = line.indexOf(char);
      while (column !== -1) {
        findings.push({ line: index + 1, column: column + 1, name });
        column = line.indexOf(char, column + 1);
      }
    }
  }
  return findings.sort((a, b) => a.line - b.line || a.column - b.column);
}
