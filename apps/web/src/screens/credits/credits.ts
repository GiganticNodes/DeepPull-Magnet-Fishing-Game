/**
 * The credits of PRD 14, read from `CREDITS.md`, the one list of every third party file that
 * ships with the game (CLAUDE.md section 10). The screen parses the table of that file, so the
 * game never keeps a second copy that could drift from it.
 */

/** A piece of a table cell: plain text, inline code, or a web link. */
export type CreditSegment =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'code'; readonly text: string }
  | { readonly kind: 'link'; readonly text: string; readonly href: string };

/** One row of the credits table. */
export interface Credit {
  readonly asset: readonly CreditSegment[];
  readonly usedFor: readonly CreditSegment[];
  readonly source: readonly CreditSegment[];
  readonly license: readonly CreditSegment[];
}

/** The columns the table must have, by their header text. */
const COLUMNS = {
  asset: 'asset',
  usedFor: 'used for',
  source: 'source',
  license: 'license',
} as const;

/** The cells of a table row, without the outer pipes. A `\|` stays a pipe inside its cell. */
export function tableCells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  const cells: string[] = [];
  let cell = '';
  for (let index = 0; index < trimmed.length; index += 1) {
    const char = trimmed[index];
    if (char === '\\' && trimmed[index + 1] === '|') {
      cell += '|';
      index += 1;
    } else if (char === '|') {
      cells.push(cell.trim());
      cell = '';
    } else {
      cell += char ?? '';
    }
  }
  cells.push(cell.trim());
  return cells;
}

function isSeparator(cells: readonly string[]): boolean {
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

/** Only web links become links; anything else stays text. */
function safeHref(href: string): string | undefined {
  try {
    const url = new URL(href);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}

const INLINE = /\[([^\]]+)\]\(([^)\s]+)\)|`([^`]+)`/g;

/** The segments of one cell: links `[text](url)` and code spans become their own segments. */
export function inlineSegments(cell: string): CreditSegment[] {
  const segments: CreditSegment[] = [];
  const text = (value: string): void => {
    if (value === '') return;
    const last = segments.at(-1);
    if (last?.kind === 'text')
      segments[segments.length - 1] = { kind: 'text', text: last.text + value };
    else segments.push({ kind: 'text', text: value });
  };
  let cursor = 0;
  for (const match of cell.matchAll(INLINE)) {
    text(cell.slice(cursor, match.index));
    const [whole, label, href, code] = match;
    if (code !== undefined) {
      segments.push({ kind: 'code', text: code });
    } else if (label !== undefined && href !== undefined) {
      const safe = safeHref(href);
      if (safe === undefined) text(label);
      else segments.push({ kind: 'link', text: label, href: safe });
    }
    cursor = match.index + whole.length;
  }
  text(cell.slice(cursor));
  return segments;
}

/**
 * The rows of the credits table of a Markdown text: the first table whose header names the
 * asset, its use, its source, and its license. Columns may come in any order. A file without
 * such a table gives no credits.
 */
export function parseCredits(markdown: string): Credit[] {
  const lines = markdown.split(/\r?\n/);
  for (let index = 0; index < lines.length - 1; index += 1) {
    const header = lines[index] ?? '';
    if (!header.trim().startsWith('|')) continue;
    const names = tableCells(header).map((cell) => cell.toLowerCase());
    const at = {
      asset: names.indexOf(COLUMNS.asset),
      usedFor: names.indexOf(COLUMNS.usedFor),
      source: names.indexOf(COLUMNS.source),
      license: names.indexOf(COLUMNS.license),
    };
    if (Object.values(at).some((position) => position === -1)) continue;
    if (!isSeparator(tableCells(lines[index + 1] ?? ''))) continue;
    const credits: Credit[] = [];
    for (const line of lines.slice(index + 2)) {
      if (!line.trim().startsWith('|')) break;
      const cells = tableCells(line);
      const cell = (position: number) => inlineSegments(cells[position] ?? '');
      const credit = {
        asset: cell(at.asset),
        usedFor: cell(at.usedFor),
        source: cell(at.source),
        license: cell(at.license),
      };
      if (credit.asset.length > 0) credits.push(credit);
    }
    return credits;
  }
  return [];
}

/**
 * The text of `CREDITS.md` from the result of an eager raw `import.meta.glob`: the one matched
 * file, or an empty string when the file is absent (a build from a clone, where it is untracked).
 */
export function creditsMarkdownFrom(files: Readonly<Record<string, string>>): string {
  const [text] = Object.values(files);
  return typeof text === 'string' ? text : '';
}

/** The plain text of segments, for names and tests. */
export function segmentText(segments: readonly CreditSegment[]): string {
  return segments.map((segment) => segment.text).join('');
}

/** The name of a license, without the notes after it: `CC0 1.0`, `SIL Open Font License 1.1`. */
export function licenseName(license: readonly CreditSegment[]): string {
  const text = segmentText(license);
  return (text.split(/[(;]/)[0] ?? text).trim();
}
