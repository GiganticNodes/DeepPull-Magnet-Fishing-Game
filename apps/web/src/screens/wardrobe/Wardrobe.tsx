import { COSMETICS, type CosmeticSlot, type Seller } from '@deeppull/game-data';
import { Button, Notice, Row, RowList } from '@deeppull/ui';
import { useState } from 'react';

import { useGame } from '../../app/GameContext.tsx';
import { usePlay } from '../../app/PlayContext.tsx';
import { cosmeticThumbnail, vehicleThumbnail } from '../../assets/icons.ts';
import { describeFailure } from '../../chain/errors.ts';
import { isBusy, runTransaction, type TransactionState } from '../../chain/transaction-machine.ts';
import { usePlayerRefresh } from '../../chain/use-player.ts';
import { useTransactionMachine } from '../../chain/use-transaction.ts';
import {
  cosmeticById,
  equippedOf,
  slotLabel,
  slotOptions,
  wardrobeSlots,
} from '../../knowledge/cosmetics.ts';
import { StallIcon, StickerIcon } from '../icons.tsx';
import { ThingThumb } from '../thumbs.tsx';

/** The id that empties a slot. */
const NOTHING = 0;

/** One equip the wardrobe sent: the slot and what goes into it. */
interface Change {
  readonly slot: number;
  readonly cosmeticId: number;
}

const WHERE_SOLD: Readonly<Record<Seller, string>> = {
  streetVendor: 'Sold here',
  mechanic: 'Sold at the workshop',
  merchant: 'Sold by the merchant',
  fuelAttendant: 'Sold at the fuel station',
};

/** Where the cosmetics of a slot are bought, for a slot the player has nothing for. */
function whereSold(slot: CosmeticSlot): string | undefined {
  const seller = COSMETICS.find((cosmetic) => cosmetic.category === slot.category)?.seller;
  return seller === undefined ? undefined : WHERE_SOLD[seller];
}

/** One equip slot: what it shows now, and the owned cosmetics that fit it behind a disclosure. */
function SlotRow({
  slot,
  equippedId,
  ownedMask,
  busy,
  change,
  state,
  onEquip,
}: {
  readonly slot: CosmeticSlot;
  readonly equippedId: number;
  readonly ownedMask: bigint;
  readonly busy: boolean;
  /** The last equip of the wardrobe, when it was for this slot. */
  readonly change: Change | undefined;
  readonly state: TransactionState;
  readonly onEquip: (slot: number, cosmeticId: number) => void;
}) {
  const label = slotLabel(slot);
  const current = cosmeticById(equippedId);
  const choices = [
    { id: NOTHING, name: 'Nothing' },
    ...slotOptions(slot.slot, ownedMask).map(({ id, name }) => ({ id, name })),
  ];
  const bare = choices.length === 1 && equippedId === NOTHING;
  const failure = change !== undefined && state.phase === 'failed' ? state.failure : undefined;

  // What the slot shows now; an empty paint or sticker slot shows its vehicle, quieter.
  const picture =
    current !== undefined
      ? cosmeticThumbnail(current)
      : slot.vehicleClass === undefined
        ? undefined
        : vehicleThumbnail(slot.vehicleClass);
  return (
    <Row
      media={
        <ThingThumb
          picture={picture}
          alt={current === undefined ? label : current.name}
          fallback={slot.category === 'sticker' ? <StickerIcon /> : <StallIcon />}
          dimmed={current === undefined}
        />
      }
      label={label}
      value={current === undefined ? 'Nothing' : current.name}
      meta={bare ? whereSold(slot) : undefined}
      details={
        bare ? undefined : (
          <div className="dp-stack">
            <div className="dp-segments" role="group" aria-label={label}>
              {choices.map((choice) => {
                const chosen = choice.id === equippedId;
                return (
                  <Button
                    key={choice.id}
                    tone="quiet"
                    aria-pressed={chosen}
                    busy={busy && change?.cosmeticId === choice.id}
                    disabled={busy}
                    onClick={() => {
                      if (!chosen) onEquip(slot.slot, choice.id);
                    }}
                  >
                    {choice.name}
                  </Button>
                );
              })}
            </div>
            {failure === undefined ? null : (
              <Notice tone="error">
                {failure.message} {failure.hint}
              </Notice>
            )}
          </div>
        )
      }
    />
  );
}

/**
 * The wardrobe: the twelve equip slots of PRD 8.18 with what each shows. A change is one session
 * key transaction, `equipCosmetic(slot, cosmeticId)`, so no wallet popup appears. Everything here
 * is public: other players see what a player wears.
 */
export function Wardrobe() {
  const { client } = useGame();
  const { account, profile } = usePlay();
  const refresh = usePlayerRefresh();
  const { state, machine } = useTransactionMachine();
  const [change, setChange] = useState<Change>();
  /** True from the click until the profile shows the change. */
  const [settling, setSettling] = useState(false);

  const equipped = equippedOf(profile.cosmeticsEquipped);
  const busy = settling || isBusy(state);

  const equip = async (slot: number, cosmeticId: number): Promise<void> => {
    if (isBusy(machine.getState())) return;
    setChange({ slot, cosmeticId });
    setSettling(true);
    try {
      await runTransaction(machine, {
        action: 'equip',
        submit: () => client.write(account, 'equipCosmetic', [slot, cosmeticId]),
        confirm: (hash) => client.confirm(hash),
        describeFailure,
      });
      await refresh();
    } finally {
      setSettling(false);
    }
  };

  return (
    <section className="dp-shelf" aria-label="Wardrobe">
      <h3 className="dp-section">Wardrobe</h3>
      <RowList label="Wardrobe">
        {wardrobeSlots(profile).map((slot) => (
          <SlotRow
            key={slot.slot}
            slot={slot}
            equippedId={equipped[slot.slot] ?? NOTHING}
            ownedMask={profile.cosmeticsOwned}
            busy={busy}
            change={change?.slot === slot.slot ? change : undefined}
            state={state}
            onEquip={(target, cosmeticId) => void equip(target, cosmeticId)}
          />
        ))}
      </RowList>
    </section>
  );
}
