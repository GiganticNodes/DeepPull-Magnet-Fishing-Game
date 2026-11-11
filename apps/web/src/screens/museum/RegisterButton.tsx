import { Button, Notice } from '@deeppull/ui';

import { useExhibits } from '../../chain/ExhibitProvider.tsx';
import { isBusy } from '../../chain/transaction-machine.ts';
import type { OwnRecord } from '../../state/record-book.ts';
import { publicityWarning } from './exhibit-text.ts';

/** A registration the player asked for and has not confirmed yet. */
export interface PendingRegistration {
  readonly record: OwnRecord;
  /** What the record holds, as the player knows it. */
  readonly name: string;
}

export interface RegisterButtonProps extends PendingRegistration {
  /** Asks the sheet to show what becomes public before anything is sent. */
  readonly onAsk: (pending: PendingRegistration) => void;
}

/** The quiet button of a row that asks to register a find at the museum. */
export function RegisterButton({ record, name, onAsk }: RegisterButtonProps) {
  const { state } = useExhibits();
  return (
    <Button
      tone="quiet"
      busy={isBusy(state)}
      aria-label={`Register the ${name} at the museum`}
      onClick={() => {
        onAsk({ record, name });
      }}
    >
      Register
    </Button>
  );
}

/**
 * The foot of a sheet while a registration waits for the player's word: what becomes public
 * (the find, the lake, and the cell), then register publicly or keep it secret. Registering
 * costs no coins but tells every rival where the find came from.
 */
export function RegisterConfirm({
  pending,
  onDone,
}: {
  readonly pending: PendingRegistration;
  readonly onDone: () => void;
}) {
  const { state, register } = useExhibits();
  return (
    <div className="dp-confirm">
      <Notice tone="warning">
        {publicityWarning(pending.name, pending.record.lakeId, pending.record.cell)}
      </Notice>
      <div className="dp-confirm__actions">
        <Button
          busy={isBusy(state)}
          onClick={() => {
            onDone();
            register(pending.record.id);
          }}
        >
          Register publicly
        </Button>
        <Button tone="quiet" onClick={onDone}>
          Keep it secret
        </Button>
      </div>
    </div>
  );
}
