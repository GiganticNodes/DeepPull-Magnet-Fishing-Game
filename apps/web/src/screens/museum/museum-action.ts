import { EXHIBIT_STATE } from '../../chain/exhibit.ts';
import { findOf, type Holder } from '../../knowledge/museum.ts';
import type { OwnRecord } from '../../state/record-book.ts';

/**
 * What the museum part of a catch outside the museum shows: the button that asks to register it
 * (`register`), a registration on its way (`registering`), a find on show (`registered`), or
 * nothing (undefined) when the record has nothing to register now, for example a closed
 * container that has to be opened first (PRD 8.13).
 */
export type MuseumActionKind = 'register' | 'registering' | 'registered';

/** The museum part of a catch, from its record and the player's public facts. */
export function museumActionOf(record: OwnRecord, holder: Holder): MuseumActionKind | undefined {
  if (record.exhibitState === EXHIBIT_STATE.registered) return 'registered';
  if (record.exhibitState !== EXHIBIT_STATE.none) return 'registering';
  return findOf(record, holder)?.status === 'ready' ? 'register' : undefined;
}

/** The label of the row button that registers a catch at the museum, beside its coin value. */
export const MUSEUM_BUTTON_LABEL = 'Museum';

/** The badge of a catch that is on show in the museum. */
export const IN_MUSEUM_LABEL = 'In museum';

/**
 * The one line over the catches that says what the museum button does, so nobody takes it for a
 * sale: registering shows the find to everybody for museum points, and the find stays in its hold.
 */
export const MUSEUM_HINT =
  'Museum shows a find to everyone for points. It is not a sale: you keep it.';

/**
 * Whether the inventory shows the museum hint: while a row offers the museum button or a
 * registration is on its way. Rows whose finds are all on show say so on their badge already.
 */
export function showsMuseumHint(kinds: Iterable<MuseumActionKind | undefined>): boolean {
  for (const kind of kinds) {
    if (kind === 'register' || kind === 'registering') return true;
  }
  return false;
}
