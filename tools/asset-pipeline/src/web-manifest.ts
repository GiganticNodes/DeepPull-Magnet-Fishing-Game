import { readFile } from 'node:fs/promises';

import ts from 'typescript';

/**
 * The model slots of the game, read from `apps/web/src/assets/manifest.ts` as data. The manifest
 * is parsed with the TypeScript parser and never imported, so the web app stays the only owner
 * of its slots (CLAUDE.md 2.4) and the pipeline follows every slot it adds or renames.
 */
export interface WebManifestData {
  /** Named model slots per group, in manifest order (`NAMED_MODELS`). */
  readonly namedModels: ReadonlyMap<string, readonly string[]>;
  /** Group of each catalog prefix: `item` to `items`, `cosmetic` to `cosmetics`, and so on. */
  readonly catalogGroups: ReadonlyMap<string, string>;
  /** Cosmetic categories that are models of their own (`WEARABLE_CATEGORIES`). */
  readonly wearableCategories: readonly string[];
  /** Model slots the game draws far away as baked pictures (`IMPOSTOR_MODELS`); may be empty. */
  readonly impostorModels: readonly string[];
}

/** One model slot with the path its file has under the public asset folder. */
export interface ModelSlotRef {
  readonly id: string;
  readonly group: string;
  /** Site path of the GLB, `/assets/models/<group>/<id>.glb` (the rule of `modelSlot`). */
  readonly url: string;
}

/** The catalog of `@deeppull/game-data` that the manifest builds its catalog slots from. */
export interface CatalogData {
  readonly DIRECT_ITEMS: readonly { readonly code: number; readonly name: string }[];
  readonly CONTAINERS: readonly { readonly code: number; readonly name: string }[];
  readonly HAZARDS: readonly { readonly code: number; readonly name: string }[];
  readonly CONTAINER_CONTENTS: readonly { readonly code: number; readonly name: string }[];
  readonly COSMETICS: readonly {
    readonly id: number;
    readonly name: string;
    readonly category: string;
  }[];
}

/** The path template of `modelSlot` in the manifest; the pipeline writes files where it points. */
export const MODEL_PATH_TEMPLATE = '`/assets/models/${group}/${id}.glb`';

function unwrap(node: ts.Expression): ts.Expression {
  let current = node;
  while (
    ts.isSatisfiesExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isParenthesizedExpression(current) ||
    ts.isTypeAssertionExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

function propertyName(name: ts.PropertyName): string | undefined {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name)) return name.text;
  return undefined;
}

function stringArray(node: ts.Expression, what: string): string[] {
  const array = unwrap(node);
  if (!ts.isArrayLiteralExpression(array)) throw new TypeError(`${what} is not an array literal.`);
  return array.elements.map((element) => {
    if (!ts.isStringLiteral(element))
      throw new TypeError(`${what} holds a value that is not a string.`);
    return element.text;
  });
}

function findConst(source: ts.SourceFile, name: string): ts.Expression {
  const found = findOptionalConst(source, name);
  if (found === undefined) throw new TypeError(`The web manifest has no constant ${name}.`);
  return found;
}

function findOptionalConst(source: ts.SourceFile, name: string): ts.Expression | undefined {
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name) && declaration.name.text === name) {
        if (declaration.initializer === undefined) break;
        return declaration.initializer;
      }
    }
  }
  return undefined;
}

/** Reads the slot data out of the manifest source text. Throws when its shape changed. */
export function parseWebManifest(text: string, fileName = 'manifest.ts'): WebManifestData {
  const source = ts.createSourceFile(
    fileName,
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );

  const named = unwrap(findConst(source, 'NAMED_MODELS'));
  if (!ts.isObjectLiteralExpression(named))
    throw new TypeError('NAMED_MODELS is not an object literal.');
  const namedModels = new Map<string, readonly string[]>();
  for (const property of named.properties) {
    if (!ts.isPropertyAssignment(property))
      throw new TypeError('NAMED_MODELS has a computed entry.');
    const group = propertyName(property.name);
    if (group === undefined) throw new TypeError('NAMED_MODELS has an entry without a plain name.');
    namedModels.set(group, stringArray(property.initializer, `NAMED_MODELS.${group}`));
  }

  const wearable = unwrap(findConst(source, 'WEARABLE_CATEGORIES'));
  const firstArgument = ts.isNewExpression(wearable) ? wearable.arguments?.[0] : undefined;
  if (firstArgument === undefined)
    throw new TypeError('WEARABLE_CATEGORIES is not a new Set([...]).');
  const wearableCategories = stringArray(firstArgument, 'WEARABLE_CATEGORIES');

  // `modelSlot('items', \`item-${...}\`)`: a literal group and a template whose head is the prefix.
  const catalogGroups = new Map<string, string>();
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'modelSlot'
    ) {
      const [group, id] = node.arguments;
      if (
        group !== undefined &&
        id !== undefined &&
        ts.isStringLiteral(group) &&
        ts.isTemplateExpression(id)
      ) {
        const prefix = id.head.text.replace(/-$/, '');
        catalogGroups.set(prefix, group.text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  for (const prefix of ['item', 'container', 'hazard', 'content', 'cosmetic']) {
    if (!catalogGroups.has(prefix)) {
      throw new TypeError(`The web manifest has no modelSlot call for the ${prefix} catalog.`);
    }
  }
  if (!text.includes(MODEL_PATH_TEMPLATE)) {
    throw new TypeError(`The web manifest no longer builds slot paths as ${MODEL_PATH_TEMPLATE}.`);
  }

  const impostors = findOptionalConst(source, 'IMPOSTOR_MODELS');
  const impostorModels = impostors === undefined ? [] : stringArray(impostors, 'IMPOSTOR_MODELS');
  const namedIds = new Set([...namedModels.values()].flat());
  for (const id of impostorModels) {
    if (!namedIds.has(id))
      throw new TypeError(`IMPOSTOR_MODELS names ${id}, which is no named slot.`);
  }

  return { namedModels, catalogGroups, wearableCategories, impostorModels };
}

export async function readWebManifest(file: string): Promise<WebManifestData> {
  return parseWebManifest(await readFile(file, 'utf8'), file);
}

/** Three digit catalog code, as the manifest writes it (`item-007`). */
export function code3(value: number): string {
  return String(value).padStart(3, '0');
}

function slotRef(group: string, id: string): ModelSlotRef {
  return { id, group, url: `/assets/models/${group}/${id}.glb` };
}

function groupOf(manifest: WebManifestData, prefix: string): string {
  const group = manifest.catalogGroups.get(prefix);
  if (group === undefined) throw new TypeError(`No group for the ${prefix} catalog.`);
  return group;
}

/** Every model slot of the manifest, in manifest order (`MODEL_SLOTS`). */
export function listModelSlots(manifest: WebManifestData, catalog: CatalogData): ModelSlotRef[] {
  const wearable = new Set(manifest.wearableCategories);
  return [
    ...[...manifest.namedModels].flatMap(([group, ids]) => ids.map((id) => slotRef(group, id))),
    ...catalog.COSMETICS.filter((cosmetic) => wearable.has(cosmetic.category)).map((cosmetic) =>
      slotRef(groupOf(manifest, 'cosmetic'), `cosmetic-${code3(cosmetic.id)}`),
    ),
    ...catalog.DIRECT_ITEMS.map((item) =>
      slotRef(groupOf(manifest, 'item'), `item-${code3(item.code)}`),
    ),
    ...catalog.CONTAINERS.map((container) =>
      slotRef(groupOf(manifest, 'container'), `container-${code3(container.code)}`),
    ),
    ...catalog.HAZARDS.map((hazard) =>
      slotRef(groupOf(manifest, 'hazard'), `hazard-${code3(hazard.code)}`),
    ),
    ...catalog.CONTAINER_CONTENTS.map((content) =>
      slotRef(groupOf(manifest, 'content'), `content-${code3(content.code)}`),
    ),
  ];
}
