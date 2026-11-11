import { readFileSync } from 'node:fs';
import path from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SOURCE = path.resolve(import.meta.dirname, '..', 'src');

/** Packages that need React or a browser. A Node script must be able to load its entry without them. */
const BROWSER_ONLY = [
  /^react(\/|$)/,
  /^react-dom(\/|$)/,
  /^wagmi(\/|$)/,
  /^@wagmi\//,
  /^@tanstack\/react-query(\/|$)/,
  /^@zama-fhe\/react-sdk(\/|$)/,
  /^@zama-fhe\/sdk\/web$/,
];

/** Every package a module of this workspace reaches through its imports, followed through its own modules. */
function packagesReachedFrom(entry: string): Set<string> {
  const packages = new Set<string>();
  const seen = new Set<string>();
  const queue = [path.join(SOURCE, entry)];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    const { importedFiles } = ts.preProcessFile(readFileSync(file, 'utf8'), true, true);
    for (const { fileName } of importedFiles) {
      if (fileName.startsWith('.')) queue.push(path.resolve(path.dirname(file), fileName));
      else packages.add(fileName);
    }
  }
  return packages;
}

function browserOnly(packages: Set<string>): string[] {
  return [...packages].filter((name) => BROWSER_ONLY.some((pattern) => pattern.test(name)));
}

describe('Node entry', () => {
  it('reaches neither React, wagmi, nor the browser relayer', () => {
    const packages = packagesReachedFrom('node.ts');
    expect(packages).toContain('@zama-fhe/sdk/node');
    expect(browserOnly(packages)).toEqual([]);
  });

  it('is checked by a walk that does see the React parts of the main entry', () => {
    expect(browserOnly(packagesReachedFrom('index.ts'))).toEqual(
      expect.arrayContaining(['react', '@zama-fhe/react-sdk', '@zama-fhe/sdk/web']),
    );
  });
});
