import { Button, Notice } from '@deeppull/ui';
import { isAddressEqual } from 'viem';

import { usePlay } from '../../app/PlayContext.tsx';
import { useExhibits } from '../../chain/ExhibitProvider.tsx';
import { isBusy } from '../../chain/transaction-machine.ts';
import { useRoster } from '../../chain/use-roster.ts';
import { findOf, freshPoints, type MuseumMasks } from '../../knowledge/museum.ts';
import type { OwnRecord } from '../../state/record-book.ts';
import { publicityWarning, registerLead } from './exhibit-text.ts';

/** A registration the player asked for and has not confirmed yet. */
export interface PendingRegistration {
  readonly record: OwnRecord;
  /** What the record holds, as the player knows it. */
  readonly name: string;
}

export interface RegisterButtonProps extends PendingRegistration {
  /** Asks the sheet to show what becomes public before anything is sent. */
  readonly onAsk: (pending: PendingRegistration) => void;
  /**
   * The words on the button. Inside the museum "Register" says enough; elsewhere, beside a coin
   * value, the button says "Museum" so nobody takes it for a sale.
   */
  readonly label?: string;
}

/** The olive button of a row that asks to register a find at the museum. */
export function RegisterButton({ record, name, onAsk, label = 'Register' }: RegisterButtonProps) {
  const { state } = useExhibits();
  const description = `Register the ${name} at the museum`;
  return (
    <Button
      tone="confirm"
      busy={isBusy(state)}
      aria-label={description}
      title={description}
      onClick={() => {
        onAsk({ record, name });
      }}
    >
      {label}
    </Button>
  );
}

/** A collection with nothing registered: a wallet the roster does not list yet. */
const NOTHING_REGISTERED: MuseumMasks = { itemMask: 0n, contentMask: 0 };

/**
 * The museum points a pending registration earns for the player's collection, from the public
 * museum state. Undefined while the roster is read.
 */
function usePendingPoints(record: OwnRecord): number | undefined {
  const { wallet, profile } = usePlay();
  const roster = useRoster();
  if (roster.data === undefined) return undefined;
  const find = findOf(record, profile);
  if (find === undefined) return undefined;
  const own = roster.data.find((entry) => isAddressEqual(entry.player, wallet));
  return freshPoints(find, own?.museum ?? NOTHING_REGISTERED);
}

/**
 * The foot of a sheet while a registration waits for the player's word: the find goes to the
 * museum for the points it earns, and what becomes public (the find, the lake, and the cell);
 * then register publicly or keep it secret. Registering costs no coins and keeps the find in its
 * hold, but tells every rival where it came from.
 */
export function RegisterConfirm({
  pending,
  onDone,
}: {
  readonly pending: PendingRegistration;
  readonly onDone: () => void;
}) {
  const { state, register } = useExhibits();
  const points = usePendingPoints(pending.record);
  return (
    <div className="dp-confirm">
      <Notice tone="warning">
        {registerLead(pending.name, points)}{' '}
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
        <Button tone="confirm" onClick={onDone}>
          Keep it secret
        </Button>
      </div>
    </div>
  );
}
