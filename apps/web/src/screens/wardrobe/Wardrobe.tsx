import { COSMETICS, type CosmeticSlot, type Seller } from '@deeppull/game-data';
import { Button, Card, Notice, Panel } from '@deeppull/ui';
import { useState } from 'react';

import { useGame } from '../../app/GameContext.tsx';
import { usePlay } from '../../app/PlayContext.tsx';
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

/** The id that empties a slot. */
const NOTHING = 0;

/** One equip the wardrobe sent: the slot and what goes into it. */
interface Change {
  readonly slot: number;
  readonly cosmeticId: number;
}

const WHERE_SOLD: Readonly<Record<Seller, string>> = {
  streetVendor: 'The street vendor here sells them.',
  mechanic: 'The mechanic at the workshop sells them.',
  merchant: 'The merchant sells them.',
  fuelAttendant: 'The fuel station sells them.',
};

/** Where the cosmetics of a slot are bought, for a slot the player has nothing for. */
function whereSold(slot: CosmeticSlot): string {
  const seller = COSMETICS.find((cosmetic) => cosmetic.category === slot.category)?.seller;
  return seller === undefined ? '' : WHERE_SOLD[seller];
}

/** The outcome of the last equip, shown in the card of its slot. */
function ChangeNotice({
  change,
  state,
}: {
  readonly change: Change;
  readonly state: TransactionState;
}) {
  if (state.phase === 'failed' && state.failure !== undefined) {
    return (
      <Notice tone="error">
        {state.failure.message} {state.failure.hint}
      </Notice>
    );
  }
  if (state.phase !== 'done') return null;
  const cosmetic = cosmeticById(change.cosmeticId);
  return (
    <Notice tone="success">
      {cosmetic === undefined ? 'Removed.' : `Now showing: ${cosmetic.name}.`}
    </Notice>
  );
}

/** One equip slot: what it shows now, and the owned cosmetics that fit it. */
function SlotCard({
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

  return (
    <Card title={label} subtitle={current === undefined ? 'Nothing' : current.name} level={4}>
      <div className="dp-stack">
        {choices.length === 1 && equippedId === NOTHING ? (
          <span>Nothing for this slot yet. {whereSold(slot)}</span>
        ) : (
          <div className="dp-row dp-wardrobe__choices" role="group" aria-label={label}>
            {choices.map((choice) => {
              const chosen = choice.id === equippedId;
              return (
                <Button
                  key={choice.id}
                  tone={chosen ? 'primary' : 'quiet'}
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
        )}
        {change === undefined ? null : <ChangeNotice change={change} state={state} />}
      </div>
    </Card>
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
    <Panel title="Wardrobe">
      <p>Change your look and dress up your vehicles. Everyone in town can see it.</p>
      <div className="dp-cards">
        {wardrobeSlots(profile).map((slot) => (
          <SlotCard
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
      </div>
    </Panel>
  );
}
