import type { Zone } from '@deeppull/game-data';

import type { CellKnowledge } from '../../knowledge/cell-knowledge.ts';
import { formatCell, formatDuration, formatWeight } from '../../lib/format.ts';

/** What a cell shows, in words: for the label read out to a screen reader and the tooltip. */
export interface CellFacts {
  readonly cell: number;
  readonly zone: Zone;
  readonly reachable: boolean;
  /** Seconds the cell stays murky. 0 when it is clear. */
  readonly murkySeconds: number;
  readonly knowledge: CellKnowledge | undefined;
  /** The current chain time, for the age of a signal. */
  readonly now: number;
}

const SIGNAL_WORDS = ['nothing', 'metal', 'valuable'] as const;

/** The private part of a cell label: what the player learned about it. */
export function knowledgeText(knowledge: CellKnowledge | undefined, now: number): string[] {
  if (knowledge === undefined) return [];
  const parts: string[] = [];
  const { stuck, signal, treasure } = knowledge;
  if (stuck !== undefined) {
    const range =
      stuck.bound.atMostGrams === undefined
        ? `over ${formatWeight(stuck.bound.aboveGrams)}`
        : `${formatWeight(stuck.bound.aboveGrams)} to ${formatWeight(stuck.bound.atMostGrams)}`;
    let state = '';
    if (stuck.stale) state = ', may be gone';
    else if (stuck.liftable) state = ', liftable now';
    parts.push(`stuck ${stuck.strain}, ${range}${state}`);
  }
  if (signal !== undefined) {
    const word = SIGNAL_WORDS[signal.value] ?? 'unknown';
    const age = formatDuration(Math.max(0, now - signal.at));
    parts.push(`signal ${word}, ${age} ago${signal.stale ? ', may be old' : ''}`);
  }
  if (treasure !== undefined) parts.push('treasure map: an Epic or Legendary find');
  return parts;
}

/** The full label of a cell: name, zone, reach, murk, and what the player knows. */
export function cellLabel(facts: CellFacts): string {
  const parts = [formatCell(facts.cell), facts.zone.name];
  if (!facts.reachable) parts.push('out of reach');
  else if (facts.murkySeconds > 0) parts.push(`murky for ${formatDuration(facts.murkySeconds)}`);
  parts.push(...knowledgeText(facts.knowledge, facts.now));
  return parts.join(', ');
}
