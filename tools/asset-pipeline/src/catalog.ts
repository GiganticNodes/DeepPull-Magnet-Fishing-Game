import { readFile } from 'node:fs/promises';

/**
 * One asset of the generation manifest (`assets-src/reference/generation-manifest.json`): its
 * id, its title, and the folder the Blender lane writes it to,
 * `assets-src/asset for game/<category>/<slug>/<slug>.glb`.
 */
export interface SourceAsset {
  /** Stable asset id, for example `A-001` or `C-192`. */
  readonly id: string;
  /** Title without the id, for example `Village Pond jetty` or `Bottle Caps (code 1)`. */
  readonly title: string;
  readonly category: string;
  readonly slug: string;
}

const ASSET_ID = /^[ABC]-\d{3}$/;
const SHEET_FILE = /^assets-src\/reference\/([a-z0-9-]+)\/([a-z0-9-]+)(?:\/\2)?\.png$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Validates the generation manifest and returns its assets in file order. */
export function parseGenerationManifest(json: unknown): SourceAsset[] {
  if (!isRecord(json) || !Array.isArray(json.items)) {
    throw new TypeError('The generation manifest has no "items" array.');
  }
  const seen = new Set<string>();
  const folders = new Set<string>();
  return json.items.map((item: unknown, index): SourceAsset => {
    if (!isRecord(item)) throw new TypeError(`Generation manifest item ${index} is not an object.`);
    const { id, title, file } = item;
    if (typeof id !== 'string' || !ASSET_ID.test(id)) {
      throw new TypeError(`Generation manifest item ${index} has no valid id.`);
    }
    if (seen.has(id)) throw new TypeError(`Generation manifest lists ${id} twice.`);
    seen.add(id);
    if (typeof title !== 'string' || !title.startsWith(`${id} `)) {
      throw new TypeError(`Generation manifest item ${id} has no title starting with its id.`);
    }
    const match = typeof file === 'string' ? SHEET_FILE.exec(file) : null;
    const category = match?.[1];
    const slug = match?.[2];
    if (category === undefined || slug === undefined) {
      throw new TypeError(
        `Generation manifest item ${id} has no sheet path under assets-src/reference/.`,
      );
    }
    const folder = `${category}/${slug}`;
    if (folders.has(folder)) throw new TypeError(`Two assets share the folder ${folder}.`);
    folders.add(folder);
    return { id, title: title.slice(id.length + 1), category, slug };
  });
}

export async function readGenerationManifest(file: string): Promise<SourceAsset[]> {
  return parseGenerationManifest(JSON.parse(await readFile(file, 'utf8')) as unknown);
}

/** The catalog code a title names, as in `Bottle Caps (code 1)`, or undefined. */
export function titleCode(title: string): number | undefined {
  const match = /\(code (\d+)\)$/.exec(title);
  return match?.[1] === undefined ? undefined : Number(match[1]);
}

/** Kebab case slug of a display name: `Ammo Crate (steel, locked)` becomes `ammo-crate-steel-locked`. */
export function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
