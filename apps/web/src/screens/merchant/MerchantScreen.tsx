import {
  SKU_FAMILY,
  cargoCapacityGrams,
  isLevel,
  vehicleByClass,
  type ToolClass,
} from '@deeppull/game-data';
import { Button, CargoIcon, Notice, Row, RowList, Sheet, Spinner, Tag } from '@deeppull/ui';
import { useState } from 'react';

import { useGame } from '../../app/GameContext.tsx';
import { vehicleThumbnail } from '../../assets/icons.ts';
import { usePlay } from '../../app/PlayContext.tsx';
import { describeFailure } from '../../chain/errors.ts';
import { isBusy, runTransaction } from '../../chain/transaction-machine.ts';
import { useChainNow } from '../../chain/use-chain-now.ts';
import { usePlayerRefresh } from '../../chain/use-player.ts';
import { useRecordBook } from '../../chain/use-record-book.ts';
import { useCargo, useCoins } from '../../chain/use-secrets.ts';
import { useTransactionMachine } from '../../chain/use-transaction.ts';
import { inventoryOf, saleWarnings, type SaleWarning } from '../../knowledge/inventory.ts';
import { formatCoins, formatDuration, formatWeight } from '../../lib/format.ts';
import { useMerchantStore } from '../../state/merchant-store.ts';
import { offersOf } from '../../systems/shop-offers.ts';
import { ownedVehicles, vehicleOf } from '../../systems/travel.ts';
import type { SheetPanelProps } from '../panels.ts';
import { OfferList } from '../shop/OfferList.tsx';
import { PurchaseStatus } from '../shop/PurchaseStatus.tsx';
import { ThingThumb } from '../thumbs.tsx';

type LastDay = Extract<SaleWarning, { readonly kind: 'lastDay' }>;

/** The last sale of this visit: a new key makes its tag swing. */
interface Sale {
  readonly key: number;
  readonly value: bigint;
}

/**
 * One hold at the merchant's scale: its load, its closed containers, and what it is worth. The
 * hold of the vehicle the player drives is sold from the foot of the sheet; another hold has its
 * own quiet button.
 */
function HoldRow({
  vehicleClass,
  closed,
  sellable,
  busy,
  onSell,
}: {
  readonly vehicleClass: ToolClass;
  /** Containers of this hold that are still closed. */
  readonly closed: number;
  /** False while the catches are read, or for the hold sold from the foot of the sheet. */
  readonly sellable: boolean;
  readonly busy: boolean;
  /** Undefined for the hold sold from the foot of the sheet. */
  readonly onSell: ((vehicleClass: ToolClass, value: bigint) => void) | undefined;
}) {
  const { profile } = usePlay();
  const cargo = useCargo(vehicleClass);
  const vehicle = vehicleByClass(vehicleClass);
  const level = profile.cargoLevel[vehicleClass - 1] ?? 0;
  const capacity = isLevel(level) ? cargoCapacityGrams(vehicleClass, level) : 0;
  const held = cargo.value;
  const empty = held?.grams === 0n && held.value === 0n;

  const load = cargo.isError
    ? 'could not be decrypted'
    : held === undefined
      ? 'decrypting'
      : `${formatWeight(Number(held.grams))} / ${formatWeight(capacity)}`;
  const meta = closed === 0 ? load : `${load}, ${closed} closed`;

  return (
    <Row
      media={
        <ThingThumb
          picture={vehicleThumbnail(vehicleClass)}
          alt={vehicle.name}
          fallback={<CargoIcon />}
        />
      }
      label={vehicle.name}
      meta={meta}
      value={held === undefined ? undefined : formatCoins(held.value)}
      unit={held === undefined ? undefined : 'coins'}
      action={
        onSell === undefined || empty ? undefined : (
          <Button
            tone="quiet"
            busy={busy}
            disabled={held === undefined || !sellable}
            aria-label={`Sell the cargo of the ${vehicle.name}`}
            onClick={() => {
              if (held !== undefined) onSell(vehicleClass, held.value);
            }}
          >
            Sell
          </Button>
        )
      }
    />
  );
}

/**
 * The scrap and antiques merchant (PRD 14): buys the cargo of every vehicle the player owns and
 * sells the lake permits. A sale is one transaction of the session key; its total hangs on a
 * catch tag.
 */
export function MerchantScreen({ open, onClose }: SheetPanelProps) {
  const { client, instance } = useGame();
  const { account, profile } = usePlay();
  const refresh = usePlayerRefresh();
  const coins = useCoins();
  const book = useRecordBook();
  const now = useChainNow();
  const { state, machine } = useTransactionMachine();
  const [sold, setSold] = useState<Sale>();

  const current = vehicleOf(profile);
  const vehicle = vehicleByClass(current);
  const cargo = useCargo(current);
  const held = cargo.value;
  const empty = held?.grams === 0n && held.value === 0n;
  const holds = inventoryOf(book.records, profile);
  const closedIn = (vehicleClass: ToolClass): number =>
    holds.find((hold) => hold.vehicleClass === vehicleClass)?.unopened.length ?? 0;
  const currentHold = holds.find((hold) => hold.vehicleClass === current);
  const lastDay =
    currentHold === undefined || held === undefined
      ? undefined
      : saleWarnings(currentHold, !empty, now, instance.seasonEnd).find(
          (warning): warning is LastDay => warning.kind === 'lastDay',
        );
  // A sale waits for the first read of the catches: it would hide a closed container. After a
  // failed read the sale is allowed with a warning, so a relayer outage never locks the cargo.
  const readingBook = !book.ready && !book.failed;
  const busy = isBusy(state);

  const sell = async (vehicleClass: ToolClass, value: bigint): Promise<void> => {
    // The merchant weighs the load at his counter while the sale goes through (decoration).
    useMerchantStore.getState().startWeigh();
    const outcome = await runTransaction(machine, {
      action: 'sell',
      submit: () => client.write(account, 'sellCargo', [vehicleClass]),
      confirm: (hash) => client.confirm(hash),
      describeFailure,
    });
    if (outcome.ok) setSold((previous) => ({ key: (previous?.key ?? 0) + 1, value }));
    await refresh();
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Merchant"
      help="Every sale counts toward your score on the Tycoon board."
      footer={
        <Button
          busy={busy}
          disabled={held === undefined || empty || readingBook}
          aria-label={`Sell the cargo of the ${vehicle.name}`}
          onClick={() => {
            if (held !== undefined) void sell(current, held.value);
          }}
        >
          Sell cargo
        </Button>
      }
    >
      <PurchaseStatus />
      {state.failure === undefined ? null : (
        <Notice tone="error">
          {state.failure.message} {state.failure.hint}
        </Notice>
      )}
      {sold === undefined ? null : (
        <div className="dp-tag-slot" role="status">
          <Tag key={sold.key} title="Sold" value={formatCoins(sold.value)} />
        </div>
      )}
      {cargo.isError ? <Notice tone="error">This cargo could not be decrypted.</Notice> : null}
      {closedIn(current) === 0 ? null : (
        <Notice tone="warning">
          {closedIn(current) === 1
            ? 'A closed container sells for nothing. Open it first.'
            : `${closedIn(current)} closed containers sell for nothing. Open them first.`}
        </Notice>
      )}
      {book.failed ? (
        <Notice tone="warning">
          Catches could not be read. Check your inventory for closed containers.
        </Notice>
      ) : null}
      {lastDay === undefined ? null : (
        <Notice tone="warning">
          The season ends in {formatDuration(lastDay.secondsLeft)}. Unsold cargo will not count.
        </Notice>
      )}
      {readingBook ? <Spinner label="Checking for closed containers" /> : null}

      <h3 className="dp-section">Cargo</h3>
      <RowList label="Cargo holds">
        {ownedVehicles(profile).map((vehicleClass) => (
          <HoldRow
            key={vehicleClass}
            vehicleClass={vehicleClass}
            closed={closedIn(vehicleClass)}
            sellable={!readingBook}
            busy={busy}
            onSell={
              vehicleClass === current
                ? undefined
                : (target, value) => {
                    void sell(target, value);
                  }
            }
          />
        ))}
      </RowList>

      <h3 className="dp-section">Lake permits</h3>
      <OfferList
        label="Lake permits"
        offers={offersOf(profile, [SKU_FAMILY.permit])}
        coins={coins.value}
      />
    </Sheet>
  );
}
