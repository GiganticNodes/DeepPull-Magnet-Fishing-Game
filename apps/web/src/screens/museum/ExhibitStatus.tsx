import { Button, Notice, Spinner } from '@deeppull/ui';

import { EXHIBIT_STATE } from '../../chain/exhibit.ts';
import { useExhibits } from '../../chain/ExhibitProvider.tsx';
import { isBusy } from '../../chain/transaction-machine.ts';
import { useRecordBook } from '../../chain/use-record-book.ts';
import { recordName, registeredText } from './exhibit-text.ts';

/**
 * The one progress indicator of a registration. It takes two transactions and a public
 * decryption in between; the player sees one action that runs and then succeeds or not.
 */
export function ExhibitStatus() {
  const { state, recordId, last, resume } = useExhibits();
  const { records } = useRecordBook();
  const record = recordId === undefined ? undefined : records[Number(recordId)];
  const name = record === undefined ? undefined : recordName(record);
  const find = name === undefined ? 'your find' : `the ${name}`;

  if (isBusy(state)) {
    const asking = state.phase === 'preparing' || state.phase === 'pending';
    return (
      <Spinner label={asking ? `Showing ${find} to the curator` : `The curator checks ${find}`} />
    );
  }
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
  if (state.phase === 'done') return <Notice tone="success">{registeredText(last)}</Notice>;
  return null;
}
