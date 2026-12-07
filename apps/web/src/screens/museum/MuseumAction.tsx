import { Badge } from '@deeppull/ui';

import { usePlay } from '../../app/PlayContext.tsx';
import type { OwnRecord } from '../../state/record-book.ts';
import { IN_MUSEUM_LABEL, MUSEUM_BUTTON_LABEL, museumActionOf } from './museum-action.ts';
import { RegisterButton, type PendingRegistration } from './RegisterButton.tsx';

export interface MuseumActionProps {
  readonly record: OwnRecord;
  /** What the record holds, as the player knows it. */
  readonly name: string;
  /** Asks the sheet to confirm a registration. */
  readonly onAsk: (pending: PendingRegistration) => void;
}

/**
 * The museum part of a catch outside the museum: the "Museum" button when the catch can be
 * registered now, or how far its registration is. A closed container gets nothing here: it is
 * opened first (PRD 8.13). The button sits beside the coin value of the row, so it names the
 * museum rather than "Register", which reads like a listing for sale.
 */
export function MuseumAction({ record, name, onAsk }: MuseumActionProps) {
  const { profile } = usePlay();
  switch (museumActionOf(record, profile)) {
    case 'registered':
      return <Badge tone="good">{IN_MUSEUM_LABEL}</Badge>;
    case 'registering':
      return <Badge tone="warning">Registering</Badge>;
    case 'register':
      return (
        <RegisterButton record={record} name={name} onAsk={onAsk} label={MUSEUM_BUTTON_LABEL} />
      );
    case undefined:
      return null;
  }
}
