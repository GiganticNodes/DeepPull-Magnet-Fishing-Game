import {
  cargoCapacityGrams,
  isLevel,
  vehicleByClass,
  type Container,
  type ToolClass,
} from '@deeppull/game-data';
import { Button, CargoIcon, Notice, Row, RowList, Sheet, Spinner, Tag } from '@deeppull/ui';
import { useEffect, useRef, useState } from 'react';

import { useGame } from '../../app/GameContext.tsx';
import { vehicleThumbnail } from '../../assets/icons.ts';
import { usePlay } from '../../app/PlayContext.tsx';
import { describeFailure } from '../../chain/errors.ts';
import { isBusy, runTransaction } from '../../chain/transaction-machine.ts';
import { useChainNow } from '../../chain/use-chain-now.ts';
import { usePlayerRefresh } from '../../chain/use-player.ts';
import { useRecordBook } from '../../chain/use-record-book.ts';
import { useCargo } from '../../chain/use-secrets.ts';
import { useTransactionMachine } from '../../chain/use-transaction.ts';
import {
  inventoryOf,
  saleWarnings,
  type HeldItem,
  type SaleWarning,
} from '../../knowledge/inventory.ts';
import { formatCoins, formatDuration, formatWeight } from '../../lib/format.ts';
import { secondsUntil } from '../../lib/time.ts';
import { useMerchantStore } from '../../state/merchant-store.ts';
import { ownedVehicles, vehicleOf } from '../../systems/travel.ts';
import { ContainerOpening } from '../inventory/ContainerOpening.tsx';
import { useContainerOpener } from '../inventory/use-container-opener.ts';
import type { SheetPanelProps } from '../panels.ts';
import { CatalogThumb, ThingThumb } from '../thumbs.tsx';
import {
  ARRIVAL_MARGIN_MS,
  closedContainersLine,
  retriesOnArrival,
  saleGate,
} from './sale-gate.ts';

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

/** A sale the chain refused before the arrival in Town, sent again once it is due. */
interface ArmedSale {
  readonly vehicleClass: ToolClass;
  readonly value: bigint;
}

/** One closed container at the counter, with the button that opens it there. */
function ClosedRow({
  held,
  busy,
  disabled,
  onOpen,
}: {
  readonly held: Extract<HeldItem, { readonly kind: 'container' }>;
  readonly busy: boolean;
  readonly disabled: boolean;
  readonly onOpen: (recordId: bigint, container: Container) => void;
}) {
  return (
    <Row
      media={<CatalogThumb code={held.container.code} name={held.container.name} />}
      label={held.container.name}
      meta={`Closed, ${formatWeight(held.grams)}`}
      action={
        <Button
          tone="quiet"
          busy={busy}
          disabled={disabled}
          aria-label={`Open the ${held.container.name}`}
          onClick={() => {
            onOpen(held.record.id, held.container);
          }}
        >
          Open
        </Button>
      }
    />
  );
}

/**
 * The scrap and antiques merchant (PRD 14): buys the cargo of every vehicle the player owns. Every
 * lake is open without a permit (ADR 0014), so the merchant sells nothing. A sale is one
 * transaction of the session key; its total hangs on a catch tag. Closed containers, which sell
 * for nothing, open right at the counter, so the player never leaves it to sell a whole haul.
 * When the sale cannot go through, one line says why and what to do (`sale-gate.ts`); a sale the
 * chain refused before the arrival in Town is sent again by itself once the arrival is due.
 */
export function MerchantScreen({ open, onClose }: SheetPanelProps) {
  const { client, instance } = useGame();
  const { account, profile } = usePlay();
  const refresh = usePlayerRefresh();
  const book = useRecordBook();
  const now = useChainNow();
  const { state, machine } = useTransactionMachine();
  const opener = useContainerOpener();
  const [sold, setSold] = useState<Sale>();
  const [armed, setArmed] = useState<ArmedSale>();
  const retries = useRef(0);

  const current = vehicleOf(profile);
  const vehicle = vehicleByClass(current);
  const cargo = useCargo(current);
  const held = cargo.value;
  const empty = held?.grams === 0n && held.value === 0n;
  const holds = inventoryOf(book.records, profile);
  const closedIn = (vehicleClass: ToolClass): number =>
    holds.find((hold) => hold.vehicleClass === vehicleClass)?.unopened.length ?? 0;
  const closed = holds.flatMap((hold) =>
    hold.unopened.filter(
      (item): item is Extract<HeldItem, { readonly kind: 'container' }> =>
        item.kind === 'container',
    ),
  );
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
  const opening = isBusy(opener.state);
  const arrivesIn = secondsUntil(profile.arrivalTime, now);
  const gate = saleGate({
    cargo: cargo.isError ? 'failed' : held === undefined ? 'reading' : empty ? 'empty' : 'loaded',
    readingBook,
    opening,
    arrivesIn,
    armed: armed !== undefined,
  });

  const sell = async (vehicleClass: ToolClass, value: bigint): Promise<void> => {
    // The merchant weighs the load at his counter while the sale goes through (decoration).
    useMerchantStore.getState().startWeigh();
    const outcome = await runTransaction(machine, {
      action: 'sell',
      submit: () => client.write(account, 'sellCargo', [vehicleClass]),
      confirm: (hash) => client.confirm(hash),
      describeFailure,
    });
    if (outcome.ok) {
      retries.current = 0;
      setSold((previous) => ({ key: (previous?.key ?? 0) + 1, value }));
    } else if (retriesOnArrival(outcome.failure.code, retries.current)) {
      // The chain has not reached the arrival in Town yet: the sale goes through then.
      retries.current += 1;
      setArmed({ vehicleClass, value });
    } else {
      retries.current = 0;
    }
    await refresh();
  };
  const latestSell = useRef(sell);
  latestSell.current = sell;

  // A sale refused before the arrival is sent again once the chain's arrival time has passed.
  useEffect(() => {
    if (armed === undefined || busy || arrivesIn > 0) return;
    const timer = setTimeout(() => {
      setArmed(undefined);
      void latestSell.current(armed.vehicleClass, armed.value);
    }, ARRIVAL_MARGIN_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [armed, busy, arrivesIn]);

  const closedLine = closedContainersLine(closed.length);
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Merchant"
      help="Every sale counts toward your score on the Tycoon board."
      footer={
        <Button
          busy={busy || armed !== undefined}
          disabled={gate.kind !== 'ready'}
          aria-label={`Sell the cargo of the ${vehicle.name}`}
          onClick={() => {
            if (held !== undefined) void sell(current, held.value);
          }}
        >
          Sell cargo
        </Button>
      }
    >
      {state.failure === undefined || armed !== undefined ? null : (
        <Notice tone="error">
          {state.failure.message} {state.failure.hint}
        </Notice>
      )}
      {sold === undefined ? null : (
        <div className="dp-tag-slot" role="status">
          <Tag key={sold.key} title="Sold" value={formatCoins(sold.value)} />
        </div>
      )}
      {gate.kind === 'wait' ? <Spinner label={gate.line} /> : null}
      {gate.kind === 'blocked' ? (
        <Notice tone={cargo.isError ? 'error' : 'info'}>{gate.line}</Notice>
      ) : null}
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

      <h3 className="dp-section">Cargo</h3>
      <RowList label="Cargo holds">
        {ownedVehicles(profile).map((vehicleClass) => (
          <HoldRow
            key={vehicleClass}
            vehicleClass={vehicleClass}
            closed={closedIn(vehicleClass)}
            sellable={!readingBook && !opening && armed === undefined}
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

      {closedLine === undefined && opener.opening === undefined ? null : (
        <>
          <h3 className="dp-section">Closed containers</h3>
          {closedLine === undefined ? null : <Notice tone="warning">{closedLine}</Notice>}
          {opener.opening === undefined ? null : (
            <ContainerOpening
              key={opener.opening.key}
              container={opener.opening.container}
              state={opener.state}
              content={opener.opening.content}
            />
          )}
          {closed.length === 0 ? null : (
            <RowList label="Closed containers">
              {closed.map((item) => (
                <ClosedRow
                  key={item.record.id.toString()}
                  held={item}
                  busy={opening}
                  disabled={busy || armed !== undefined}
                  onOpen={(recordId, container) => {
                    void opener.open(recordId, container);
                  }}
                />
              ))}
            </RowList>
          )}
        </>
      )}
    </Sheet>
  );
}
