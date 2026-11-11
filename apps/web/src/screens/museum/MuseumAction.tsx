import { Badge } from '@deeppull/ui';

import { usePlay } from '../../app/PlayContext.tsx';
import { EXHIBIT_STATE } from '../../chain/exhibit.ts';
import { findOf } from '../../knowledge/museum.ts';
import type { OwnRecord } from '../../state/record-book.ts';
import { RegisterButton } from './RegisterButton.tsx';

export interface MuseumActionProps {
  readonly record: OwnRecord;
  /** What the record holds, as the player knows it. */
  readonly name: string;
}

/**
 * The museum part of a catch outside the museum: the register button when the catch can be
 * registered now, or how far its registration is. A closed container gets nothing here: it is
 * opened first (PRD 8.13).
 */
export function MuseumAction({ record, name }: MuseumActionProps) {
  const { profile } = usePlay();
  if (record.exhibitState === EXHIBIT_STATE.registered) {
    return <Badge tone="good">Registered at the museum</Badge>;
  }
  if (record.exhibitState !== EXHIBIT_STATE.none) {
    return <Badge tone="warning">Registration under way</Badge>;
  }
  return findOf(record, profile)?.status === 'ready' ? (
    <RegisterButton record={record} name={name} />
  ) : null;
}
