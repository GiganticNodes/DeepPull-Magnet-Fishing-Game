import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

import {
  buildGeneratedFiles,
  type CatalogDocument,
  type ContainerTablesDocument,
  type LakeTablesDocument,
} from '../src/codegen/emit-json.ts';
import {
  SHOP_ITEMS,
  containerTables,
  entryWordValue,
  lakeZoneTables,
  lakebedEntryByCode,
  unpackOutcomeWord,
} from '../src/index.ts';

const cliPath = fileURLToPath(new URL('../src/codegen/cli.ts', import.meta.url));

function contentOf(fileName: string): string {
  const file = buildGeneratedFiles().find((candidate) => candidate.path === fileName);
  if (file === undefined) throw new Error(`${fileName} was not generated.`);
  return file.content;
}

describe('generated JSON', () => {
  it('emits the lake tables, the container tables, and the catalog', () => {
    expect(
      buildGeneratedFiles()
        .map((file) => file.path)
        .sort(),
    ).toEqual(['catalog.json', 'container-tables.json', 'lake-tables.json']);
  });

  it('emits identical content on every call', () => {
    expect(buildGeneratedFiles()).toEqual(buildGeneratedFiles());
  });

  it('uses LF line endings and ends every file with one newline', () => {
    for (const file of buildGeneratedFiles()) {
      expect(file.content.includes('\r'), file.path).toBe(false);
      expect(file.content.endsWith('\n'), file.path).toBe(true);
      expect(file.content.endsWith('\n\n'), file.path).toBe(false);
    }
  });

  it('emits 12 lake tables with the slots and thresholds of the in memory tables', () => {
    const document = JSON.parse(contentOf('lake-tables.json')) as LakeTablesDocument;
    expect(document.rollSlots).toBe(65_536);
    expect(
      document.tables.map((table) => ({
        lakeId: table.lakeId,
        zone: table.zone,
        tMetal: table.tMetal,
        tValuable: table.tValuable,
        tTreasure: table.tTreasure,
        bounds: table.entries.map((entry) => [entry.code, entry.lowerBound, entry.slots]),
      })),
    ).toEqual(
      lakeZoneTables().map((table) => ({
        lakeId: table.lakeId,
        zone: table.zone,
        tMetal: table.tMetal,
        tValuable: table.tValuable,
        tTreasure: table.tTreasure,
        bounds: table.entries.map((entry) => [entry.code, entry.lowerBound, entry.slots]),
      })),
    );
  });

  it('emits outcome words as hex strings that unpack to the catalog entry', () => {
    const document = JSON.parse(contentOf('lake-tables.json')) as LakeTablesDocument;
    for (const table of document.tables) {
      for (const entry of table.entries) {
        expect(entry.word).toMatch(/^0x[0-9a-f]+$/);
        if (entry.code === 0) {
          expect(entry.word).toBe('0x0');
          continue;
        }
        const catalogEntry = lakebedEntryByCode(entry.code);
        expect(unpackOutcomeWord(BigInt(entry.word))).toEqual({
          code: catalogEntry.code,
          grams: catalogEntry.grams,
          value: entryWordValue(catalogEntry),
        });
      }
    }
  });

  it('emits the container thresholds of the in memory tables', () => {
    const document = JSON.parse(contentOf('container-tables.json')) as ContainerTablesDocument;
    expect(document.thresholdBits).toBe(9);
    expect(document.treasureMapCode).toBe(116);
    expect(document.contentValues).toEqual([5, 25, 80, 300, 1_200, 5_000]);
    expect(
      document.containers.map((container) => [
        container.code,
        container.thresholds,
        BigInt(container.packedThresholds),
      ]),
    ).toEqual(
      containerTables().map((table) => [table.code, [...table.thresholds], table.packedThresholds]),
    );
  });

  it('emits every shop item with its SKU and price', () => {
    const document = JSON.parse(contentOf('catalog.json')) as CatalogDocument;
    expect(document.shop.items.map((item) => [item.sku, item.price])).toEqual(
      SHOP_ITEMS.map((item) => [item.sku, item.price]),
    );
  });

  it('emits all 85 collection entries with their museum points', () => {
    const document = JSON.parse(contentOf('catalog.json')) as CatalogDocument;
    expect(document.museum.entryPoints).toHaveLength(85);
    expect(document.museum.completeCollectionPoints).toBe(3_312);
  });
});

describe('codegen CLI', () => {
  const temporaryRoots: string[] = [];

  afterAll(() => {
    for (const root of temporaryRoots) rmSync(root, { recursive: true, force: true });
  });

  function runCli(...args: string[]): void {
    execFileSync(process.execPath, [cliPath, ...args], { stdio: 'pipe' });
  }

  /** Two output folders inside a fresh temporary folder, both with spaces in their path. */
  function temporaryDirs(): { outDir: string; contractsDir: string } {
    const root = mkdtempSync(path.join(tmpdir(), 'deep pull '));
    temporaryRoots.push(root);
    return {
      outDir: path.join(root, 'generated files'),
      contractsDir: path.join(root, 'generated contracts'),
    };
  }

  it('writes into output folders whose paths contain spaces', () => {
    const { outDir, contractsDir } = temporaryDirs();
    runCli('--out', outDir, '--contracts', contractsDir);
    expect(readdirSync(outDir).sort()).toEqual([
      'catalog.json',
      'container-tables.json',
      'lake-tables.json',
    ]);
    expect(readdirSync(contractsDir).sort()).toEqual([
      'Catalog.sol',
      'ContainerTables.sol',
      'LakeTables.sol',
    ]);
  });

  it('writes exactly the bytes that buildGeneratedFiles returns', () => {
    const { outDir, contractsDir } = temporaryDirs();
    runCli('--out', outDir, '--contracts', contractsDir);
    for (const file of buildGeneratedFiles()) {
      expect(readFileSync(path.join(outDir, file.path), 'utf8'), file.path).toBe(file.content);
    }
  });

  it('fails when --contracts has no value', () => {
    expect(() => {
      runCli('--contracts');
    }).toThrow();
  });

  it('fails when --out has no value', () => {
    expect(() => {
      runCli('--out');
    }).toThrow();
  });

  it('fails on an unknown argument', () => {
    expect(() => {
      runCli('--nope');
    }).toThrow();
  });
});
