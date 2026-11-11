import { Badge, Button, Notice, Tag } from '@deeppull/ui';

import { EXHIBIT_STATE } from '../../chain/exhibit.ts';
import { useExhibits } from '../../chain/ExhibitProvider.tsx';
import { useRecordBook } from '../../chain/use-record-book.ts';
import { findTag } from './exhibit-text.ts';

/**
 * What a sheet says about the registration flow. While one runs, the transaction chip shows it.
 * A finished one hangs its find on a catch tag with the points it earned; a failure says what
 * happened, with the way to finish a registration that waits between its two steps.
 */
export function ExhibitStatus() {
  const { state, recordId, last, resume } = useExhibits();
  const { records } = useRecordBook();
  const record = recordId === undefined ? undefined : records[Number(recordId)];

  if (state.phase === 'failed' && state.failure !== undefined) {
    const waiting =
      record !== undefined &&
      (record.exhibitState === EXHIBIT_STATE.requested ||
        record.exhibitState === EXHIBIT_STATE.requestedWithContent);
    return (
      <div className="dp-stack">
        <Notice tone="error">
          {state.failure.message} {state.failure.hint}
        </Notice>
        {waiting && recordId !== undefined ? (
          <Button
            tone="quiet"
            onClick={() => {
              resume(recordId);
            }}
          >
            Finish the registration
          </Button>
        ) : null}
      </div>
    );
  }
  if (state.phase !== 'done') return null;
  if (last?.code === 0) {
    return <Notice tone="warning">Nothing in this catch to register.</Notice>;
  }
  const tag = findTag(last);
  if (tag === undefined) return null;
  return (
    <div className="dp-tag-slot" role="status">
      <Tag
        key={last?.recordId.toString()}
        title={tag.title}
        value={`+${tag.points}`}
        unit={tag.points === 1 ? 'point' : 'points'}
        tier={tag.tier}
      />
      {tag.firstDiscovery ? <Badge tone="warning">First find</Badge> : null}
    </div>
  );
}
