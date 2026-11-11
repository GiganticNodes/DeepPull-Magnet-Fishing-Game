import { Button, Notice } from '@deeppull/ui';
import { useState } from 'react';

import { useExhibits } from '../../chain/ExhibitProvider.tsx';
import { isBusy } from '../../chain/transaction-machine.ts';
import type { OwnRecord } from '../../state/record-book.ts';
import { publicityWarning } from './exhibit-text.ts';

export interface RegisterButtonProps {
  readonly record: OwnRecord;
  /** What the record holds, as the player knows it. */
  readonly name: string;
}

/**
 * Registers a find at the museum after the player has read what becomes public: the find, the
 * lake, and the cell. Registering costs no coins but tells every rival where it came from.
 */
export function RegisterButton({ record, name }: RegisterButtonProps) {
  const { state, register } = useExhibits();
  const [confirming, setConfirming] = useState(false);
  const busy = isBusy(state);

  if (!confirming) {
    return (
      <Button
        tone="quiet"
        busy={busy}
        aria-label={`Register the ${name} at the museum`}
        onClick={() => {
          setConfirming(true);
        }}
      >
        Register
      </Button>
    );
  }
  return (
    <div className="dp-stack">
      <Notice tone="warning">{publicityWarning(name, record.lakeId, record.cell)}</Notice>
      <div className="dp-row">
        <Button
          busy={busy}
          onClick={() => {
            setConfirming(false);
            register(record.id);
          }}
        >
          Register publicly
        </Button>
        <Button
          tone="quiet"
          onClick={() => {
            setConfirming(false);
          }}
        >
          Keep it secret
        </Button>
      </div>
    </div>
  );
}
