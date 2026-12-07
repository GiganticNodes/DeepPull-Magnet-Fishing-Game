import {
  CAST_RESULT,
  DIALOGUE,
  DIRECT_ITEMS,
  contentByCode,
  kidMissionLine,
  lakebedEntryByCode,
  unpackOutcomeWord,
  type CharacterId,
  type TierIndex,
} from '@deeppull/game-data';

import { EXHIBIT_STATE } from '../../chain/exhibit.ts';
import type { GamePanel } from '../../state/player-store.ts';
import type { OwnRecord } from '../../state/record-book.ts';

/**
 * What the characters say, picked from the lines of `@deeppull/game-data` (PRD 5.4). Every
 * choice depends on the player's own state only: public counters, and for the merchant's and
 * the curator's reactions the player's own decrypted records, which stay in memory. Pure
 * functions; the dialogue layer feeds them.
 */

/**
 * The counter each character keeps. The fuel station is a shelf of the workshop sheet today, so
 * the fuel attendant opens the workshop. The angler keeps no counter: talking to the angler is
 * the tutorial and the tips.
 */
export const CHARACTER_PANELS: Readonly<Record<CharacterId, GamePanel | undefined>> = {
  merchant: 'merchant',
  mechanic: 'workshop',
  fuelAttendant: 'workshop',
  curator: 'museum',
  streetVendor: 'stall',
  kid: 'board',
  angler: undefined,
};

/** Below this share of a full tank the fuel attendant warns first. */
export const LOW_FUEL_SHARE = 0.25;

/** The public facts a character's opening line depends on. */
export interface TalkFacts {
  /** Sales the player made so far (public counter). */
  readonly sales: number;
  /** How full the current vehicle's tank is, 0 to 1; 1 for a vehicle without a tank. */
  readonly tankShare: number;
  /** The ids of today's three missions. */
  readonly missionIds: readonly number[];
}

/** What the characters remember of this visit: whom they greeted and how often they spoke. */
export interface TalkMemory {
  readonly greeted: ReadonlySet<CharacterId>;
  readonly turns: Readonly<Partial<Record<CharacterId, number>>>;
}

export const EMPTY_TALK_MEMORY: TalkMemory = { greeted: new Set(), turns: {} };

/** The lines a character goes through after the greeting, one per talk, round and round. */
function rounds(id: CharacterId, facts: TalkFacts): readonly string[] {
  switch (id) {
    case 'merchant':
      return facts.sales === 0
        ? [DIALOGUE.merchant.firstSaleTip, ...DIALOGUE.merchant.idle]
        : DIALOGUE.merchant.idle;
    case 'kid': {
      const missions = facts.missionIds.flatMap((missionId) => {
        try {
          return [kidMissionLine(missionId)];
        } catch {
          return [];
        }
      });
      return missions.length > 0 ? missions : DIALOGUE.kid.idle;
    }
    case 'angler':
      return DIALOGUE.angler.tips.map((tip) => tip.text);
    case 'mechanic':
    case 'fuelAttendant':
    case 'curator':
    case 'streetVendor':
      return DIALOGUE[id].idle;
  }
}

/**
 * The line a character opens a talk with, and what the character remembers afterwards: the
 * greeting at the first talk of the visit, then the next line of its round. A low tank comes
 * first at the fuel station.
 */
export function openingLine(
  id: CharacterId,
  facts: TalkFacts,
  memory: TalkMemory,
): { readonly text: string; readonly memory: TalkMemory } {
  if (id === 'fuelAttendant' && facts.tankShare < LOW_FUEL_SHARE) {
    return { text: DIALOGUE.fuelAttendant.lowFuel, memory: greet(memory, id) };
  }
  if (!memory.greeted.has(id)) return { text: DIALOGUE[id].greeting, memory: greet(memory, id) };
  const lines = rounds(id, facts);
  const turn = memory.turns[id] ?? 0;
  const text = lines[turn % lines.length] ?? DIALOGUE[id].greeting;
  return { text, memory: { ...memory, turns: { ...memory.turns, [id]: turn + 1 } } };
}

function greet(memory: TalkMemory, id: CharacterId): TalkMemory {
  if (memory.greeted.has(id)) return memory;
  return { ...memory, greeted: new Set([...memory.greeted, id]) };
}

/** The tier of what a caught record brought up: the item, or the content of an opened container. */
export function recordTier(record: OwnRecord): TierIndex | undefined {
  if (record.result !== CAST_RESULT.caught) return undefined;
  const entry = lakebedEntryByCode(unpackOutcomeWord(record.outcome).code);
  if (entry.kind === 'item') return entry.tier;
  if (entry.kind === 'container' && record.opened && record.contentCode !== 0) {
    return contentByCode(record.contentCode).tier;
  }
  return undefined;
}

/** The public cargo facts of the player: the epoch of each vehicle's hold. */
export interface Holds {
  readonly cargoEpoch: readonly number[];
}

/**
 * The best tier of the cargo sold between two looks at the profile, for the merchant's
 * reaction. A hold whose epoch rose was sold whole, with the records of its old epoch still in
 * it; `itemsSold` are the records sold on their own (ADR 0019), which leave the epoch as it was.
 * Junk when what was sold had no tier (only closed containers), undefined when nothing was sold.
 */
export function bestTierSold(
  records: readonly OwnRecord[],
  before: Holds,
  after: Holds,
  itemsSold: ReadonlySet<bigint> = new Set(),
): TierIndex | undefined {
  const holdSold = (slot: number): boolean => {
    const epoch = before.cargoEpoch[slot];
    return epoch !== undefined && (after.cargoEpoch[slot] ?? epoch) > epoch;
  };
  const sold = itemsSold.size > 0 || before.cargoEpoch.some((_, slot) => holdSold(slot));
  let best: TierIndex | undefined;
  for (const record of records) {
    const slot = record.vehicleClass - 1;
    const inSoldHold =
      holdSold(slot) && record.cargoEpoch === before.cargoEpoch[slot] && !record.sold;
    if (!inSoldHold && !itemsSold.has(record.id)) continue;
    const tier = recordTier(record);
    if (tier !== undefined && (best === undefined || tier > best)) best = tier;
  }
  return sold ? (best ?? 0) : undefined;
}

/** The lakebed codes the player registered, from the own records, leaving one record out. */
export function registeredCodes(records: readonly OwnRecord[], except?: bigint): Set<number> {
  const codes = new Set<number>();
  for (const record of records) {
    if (record.id === except || record.exhibitState !== EXHIBIT_STATE.registered) continue;
    codes.add(unpackOutcomeWord(record.outcome).code);
  }
  return codes;
}

/**
 * True when registering `code` completes a tier set (PRD 8.13): every direct item of its tier is
 * registered with it, and was not before.
 */
export function completesTierSet(registered: ReadonlySet<number>, code: number): boolean {
  const item = DIRECT_ITEMS.find((candidate) => candidate.code === code);
  if (item === undefined || registered.has(code)) return false;
  return DIRECT_ITEMS.filter((candidate) => candidate.tier === item.tier).every(
    (candidate) => candidate.code === code || registered.has(candidate.code),
  );
}
