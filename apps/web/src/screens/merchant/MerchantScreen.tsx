import {
  SKU_FAMILY,
  cargoCapacityGrams,
  isLevel,
  vehicleByClass,
  type ToolClass,
} from '@deeppull/game-data';
import { Button, Card, Meter, Notice, Panel, Spinner } from '@deeppull/ui';
import { useState } from 'react';

import { useGame } from '../../app/GameContext.tsx';
import { usePlay } from '../../app/PlayContext.tsx';
import { describeFailure } from '../../chain/errors.ts';
import { isBusy, runTransaction } from '../../chain/transaction-machine.ts';
import { usePlayerRefresh } from '../../chain/use-player.ts';
import { useChainNow } from '../../chain/use-chain-now.ts';
import { useRecordBook } from '../../chain/use-record-book.ts';
import { useCargo, useCoins } from '../../chain/use-secrets.ts';
import { useTransactionMachine } from '../../chain/use-transaction.ts';
import { inventoryOf, saleWarnings } from '../../knowledge/inventory.ts';
import { formatCoins, formatDuration, formatWeight } from '../../lib/format.ts';
import { offersOf } from '../../systems/shop-offers.ts';
import { ownedVehicles } from '../../systems/travel.ts';
import { OfferList } from '../shop/OfferList.tsx';

/** The hold of one vehicle at the merchant's scale, with the button that sells all of it. */
function CargoCard({ vehicleClass }: { readonly vehicleClass: ToolClass }) {
  const { client, instance } = useGame();
  const { account, profile } = usePlay();
  const refresh = usePlayerRefresh();
  const cargo = useCargo(vehicleClass);
  const book = useRecordBook();
  const now = useChainNow();
  const { state, machine } = useTransactionMachine();
  const [soldFor, setSoldFor] = useState<bigint>();

  const vehicle = vehicleByClass(vehicleClass);
  const level = profile.cargoLevel[vehicleClass - 1] ?? 0;
  const capacity = isLevel(level) ? cargoCapacityGrams(vehicleClass, level) : 0;
  const held = cargo.value;
  const empty = held?.grams === 0n && held.value === 0n;
  const hold = inventoryOf(book.records, profile).find(
    (candidate) => candidate.vehicleClass === vehicleClass,
  );
  const warnings =
    hold === undefined || held === undefined
      ? []
      : saleWarnings(hold, !empty, now, instance.seasonEnd);
  // A sale waits for the first read of the catches: it would hide a closed container. After a
  // failed read the sale is allowed with a warning, so a relayer outage never locks the cargo.
  const readingBook = !book.ready && !book.failed;

  const sell = async (): Promise<void> => {
    if (held === undefined) return;
    const value = held.value;
    const outcome = await runTransaction(machine, {
      action: 'sell',
      submit: () => client.write(account, 'sellCargo', [vehicleClass]),
      confirm: (hash) => client.confirm(hash),
      describeFailure,
    });
    if (outcome.ok) setSoldFor(value);
    await refresh();
  };

  return (
    <Card title={vehicle.name} subtitle="Cargo hold" level={4}>
      <div className="dp-stack">
        {cargo.isError ? (
          <Notice tone="error">This cargo could not be decrypted.</Notice>
        ) : held === undefined ? (
          <Spinner label="Decrypting the cargo" />
        ) : (
          <Meter
            label="Load"
            value={Number(held.grams)}
            max={capacity}
            valueText={`${formatWeight(Number(held.grams))} of ${formatWeight(capacity)}, worth ${formatCoins(held.value)} coins`}
          />
        )}
        {book.failed ? (
          <Notice tone="warning">
            Your catches could not be read, so a closed container in this hold may not show here. A
            closed container sells for nothing: check your inventory before you sell.
          </Notice>
        ) : null}
        {warnings.map((warning) => (
          <Notice key={warning.kind} tone="warning">
            {warning.kind === 'unopened'
              ? `${warning.count === 1 ? 'One container is' : `${warning.count} containers are`} still closed. A closed container sells for nothing: open it in your inventory first.`
              : `The season ends in ${formatDuration(warning.secondsLeft)}. Cargo that is not sold by then does not count.`}
          </Notice>
        ))}
        {readingBook ? <Spinner label="Checking for closed containers" /> : null}
        <Button
          busy={isBusy(state)}
          disabled={held === undefined || empty || readingBook}
          aria-label={`Sell the cargo of the ${vehicle.name}`}
          onClick={() => void sell()}
        >
          Sell cargo
        </Button>
        {empty && soldFor === undefined ? <span>The hold is empty.</span> : null}
        {soldFor === undefined ? null : (
          <Notice tone="success">Sold for {formatCoins(soldFor)} coins.</Notice>
        )}
        {state.failure === undefined ? null : (
          <Notice tone="error">
            {state.failure.message} {state.failure.hint}
          </Notice>
        )}
      </div>
    </Card>
  );
}

/**
 * The scrap and antiques merchant: buys the cargo of every vehicle the player owns and sells
 * the lake permits (PRD 14).
 */
export function MerchantScreen() {
  const { profile } = usePlay();
  const coins = useCoins();
  return (
    <Panel title="Scrap and antiques">
      <h3 className="dp-section">Sell your cargo</h3>
      <div className="dp-cards">
        {ownedVehicles(profile).map((vehicleClass) => (
          <CargoCard key={vehicleClass} vehicleClass={vehicleClass} />
        ))}
      </div>
      <h3 className="dp-section">Lake permits</h3>
      <OfferList offers={offersOf(profile, [SKU_FAMILY.permit])} coins={coins.value} />
    </Panel>
  );
}
