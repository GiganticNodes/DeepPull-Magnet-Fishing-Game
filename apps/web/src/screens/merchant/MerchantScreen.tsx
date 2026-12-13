import {
  cargoCapacityGrams,
  isLevel,
  vehicleByClass,
  type Container,
  type TierIndex,
  type ToolClass,
} from '@deeppull/game-data';
import {
  Badge,
  Button,
  CargoIcon,
  Notice,
  Row,
  RowList,
  Sheet,
  Spinner,
  TIER_TONES,
  Tag,
  tierLabel,
} from '@deeppull/ui';
import { useEffect, useRef, useState } from 'react';

import { useGame } from '../../app/GameContext.tsx';
import { usePlay } from '../../app/PlayContext.tsx';
import { vehicleThumbnail } from '../../assets/icons.ts';
import { describeFailure } from '../../chain/errors.ts';
import {
  itemSaleSteps,
  runSale,
  saleValue,
  soldRecordIds,
  type ChosenItem,
  type SaleProgress,
  type SaleStep,
} from '../../chain/sell-items.ts';
import { isBusy } from '../../chain/transaction-machine.ts';
import { useBlockTime, useChainNow } from '../../chain/use-chain-now.ts';
import { usePlayerRefresh } from '../../chain/use-player.ts';
import { useRecordBook, useRecordRefresh } from '../../chain/use-record-book.ts';
import { useCargoes, type Cargo } from '../../chain/use-secrets.ts';
import { useTransactionMachine } from '../../chain/use-transaction.ts';
import {
  inventoryOf,
  saleWarnings,
  type CargoHold,
  type HeldItem,
  type SaleWarning,
} from '../../knowledge/inventory.ts';
import { formatCoins, formatDuration, formatWeight } from '../../lib/format.ts';
import { secondsUntil } from '../../lib/time.ts';
import { isTripRunning, useActivityStore } from '../../state/activity-store.ts';
import { useMerchantStore } from '../../state/merchant-store.ts';
import { useSaleStore } from '../../state/sale-store.ts';
import {
  useHeldWhileVeiled,
  useVeiledRecords,
} from '../../systems/container-reveal/reveal-veil.ts';
import { locationOf, ownedVehicles, vehicleOf } from '../../systems/travel.ts';
import { ContainerOpening } from '../inventory/ContainerOpening.tsx';
import { useContainerOpener } from '../inventory/use-container-opener.ts';
import type { SheetPanelProps } from '../panels.ts';
import '../shop/counter.css';
import { CatalogThumb, ThingThumb } from '../thumbs.tsx';
import './merchant.css';
import {
  cargoReading,
  chosenItem,
  chosenItems,
  choosable,
  closedChosen,
  holdChoice,
  listed,
  saleProgressLine,
  sellAllLabel,
  sellAllSteps,
  sellSelectedLabel,
  sellsOnItsOwn,
  toggled,
} from './sale-choice.ts';
import {
  ARRIVAL_MARGIN_MS,
  closedContainersLine,
  closedSaleLine,
  retriesOnArrival,
  saleGate,
  townArrival,
} from './sale-gate.ts';

type LastDay = Extract<SaleWarning, { readonly kind: 'lastDay' }>;

/** Which control started the sale that runs or waits: its button shows the work. */
type SaleSource =
  | { readonly kind: 'chosen' }
  | { readonly kind: 'all' }
  | { readonly kind: 'row'; readonly recordId: bigint };

/** A sale the chain refused before the arrival in Town, sent again once it is due. */
interface ArmedSale {
  readonly steps: readonly SaleStep[];
  readonly source: SaleSource;
}

/** The last sale of this visit: a new key makes its tag swing. */
interface Sale {
  readonly key: number;
  readonly value: bigint;
}

/** The tier of a catch and a detail, under its name. */
function TierMeta({ tier, detail }: { readonly tier: TierIndex; readonly detail: string }) {
  const tone = TIER_TONES[tier];
  return (
    <>
      <Badge tone={tone}>{tierLabel(tone)}</Badge> <span className="dp-sale-detail">{detail}</span>
    </>
  );
}

/**
 * The head of one hold: its vehicle, its load, and what it is worth. Its check box ticks every
 * catch of the hold that can be sold on its own.
 */
function HoldHead({
  hold,
  cargo,
  selected,
  disabled,
  onChoose,
}: {
  readonly hold: CargoHold;
  readonly cargo: Cargo | undefined;
  readonly selected: ReadonlySet<bigint>;
  readonly disabled: boolean;
  readonly onChoose: (ids: readonly bigint[], on: boolean) => void;
}) {
  const { profile } = usePlay();
  const vehicle = vehicleByClass(hold.vehicleClass);
  const level = profile.cargoLevel[hold.vehicleClass - 1] ?? 0;
  const capacity = isLevel(level) ? cargoCapacityGrams(hold.vehicleClass, level) : 0;
  const ids = choosable(hold).map((held) => held.record.id);
  // Ticking a hold ticks what sells on its own; clearing it clears a ticked closed container too.
  const all = listed(hold).map((held) => held.record.id);
  const choice = holdChoice(hold, selected);
  return (
    <Row
      media={
        <ThingThumb
          picture={vehicleThumbnail(hold.vehicleClass)}
          alt={vehicle.name}
          fallback={<CargoIcon />}
        />
      }
      label={vehicle.name}
      meta={
        cargo === undefined
          ? 'Decrypting'
          : `${formatWeight(Number(cargo.grams))} / ${formatWeight(capacity)}`
      }
      value={cargo === undefined ? undefined : formatCoins(cargo.value)}
      unit={cargo === undefined ? undefined : 'coins'}
      select={{
        checked: choice.checked,
        indeterminate: choice.indeterminate,
        disabled: disabled || ids.length === 0,
        onChange: (on) => {
          onChoose(on ? ids : all, on);
        },
      }}
    />
  );
}

/**
 * One catch at the counter. A catch that can be sold on its own has a check box and a quick
 * Sell; a closed container, which would sell for nothing, is greyed with an Open button. "Sell
 * all" leaves it in the hold; ticked on its own it can be sold unopened after a confirmation.
 */
function CatchRow({
  held,
  selected,
  disabled,
  saleDisabled,
  opening,
  veiled,
  selling,
  onChoose,
  onSell,
  onOpen,
}: {
  readonly held: HeldItem;
  readonly selected: boolean;
  /** True while a sale or an opening runs. */
  readonly disabled: boolean;
  /** True while no sale can be sent: one runs, or the chain has not settled the arrival. */
  readonly saleDisabled: boolean;
  readonly opening: boolean;
  /** True while the reveal of this container has not burst open yet: it still looks closed. */
  readonly veiled: boolean;
  /** True while this catch alone is being sold. */
  readonly selling: boolean;
  readonly onChoose: (on: boolean) => void;
  readonly onSell: () => void;
  readonly onOpen: (recordId: bigint, container: Container) => void;
}) {
  if (held.kind === 'container' && (veiled || !sellsOnItsOwn(held))) {
    return (
      <Row
        muted
        media={<CatalogThumb code={held.container.code} name={held.container.name} />}
        label={held.container.name}
        meta={`${veiled ? 'Opening' : 'Open first'}, ${formatWeight(held.grams)}`}
        select={{
          checked: selected && !veiled,
          disabled: saleDisabled || veiled,
          onChange: onChoose,
        }}
        action={
          veiled ? undefined : (
            <Button
              tone="quiet"
              busy={opening}
              disabled={disabled}
              aria-label={`Open the ${held.container.name}`}
              onClick={() => {
                onOpen(held.record.id, held.container);
              }}
            >
              Open
            </Button>
          )
        }
      />
    );
  }
  const shown =
    held.kind === 'item'
      ? {
          code: held.item.code,
          name: held.item.name,
          meta: <TierMeta tier={held.item.tier} detail={formatWeight(held.grams)} />,
        }
      : held.content === undefined
        ? { code: held.container.code, name: held.container.name, meta: 'Opened, empty' }
        : {
            code: held.content.code,
            name: held.content.name,
            meta: <TierMeta tier={held.content.tier} detail={`from a ${held.container.name}`} />,
          };
  return (
    <Row
      media={<CatalogThumb code={shown.code} name={shown.name} />}
      label={shown.name}
      meta={shown.meta}
      value={formatCoins(BigInt(held.value))}
      unit="coins"
      select={{ checked: selected, disabled: saleDisabled, onChange: onChoose }}
      action={
        <Button
          tone="quiet"
          busy={selling}
          disabled={saleDisabled}
          aria-label={`Sell the ${shown.name}`}
          onClick={onSell}
        >
          Sell
        </Button>
      }
    />
  );
}

/**
 * The scrap and antiques merchant (PRD 14, ADR 0019): buys the catches of every vehicle the
 * player owns. Each hold lists its catches with a check box and a quick Sell; the foot sells the
 * ticked ones or everything that sells on its own. Closed containers, which sell for nothing,
 * are greyed and open right at the counter: "Sell all" leaves them in the hold, and one ticked on
 * its own is sold unopened only after a confirmation. No sale is sent before the chain has
 * settled the arrival in Town (`townArrival`). A sale of more catches than one transaction takes goes out in
 * several transactions of the session key, shown as one action with one progress line; its
 * total hangs on a catch tag. When a sale cannot go through, one line says why
 * (`sale-gate.ts`); a sale the chain refused before the arrival in Town is sent again by itself
 * once the arrival is due. Every lake is open without a permit (ADR 0014), so the merchant sells
 * nothing.
 */
export function MerchantScreen({ open, onClose }: SheetPanelProps) {
  const { client, instance } = useGame();
  const { account, profile } = usePlay();
  const refresh = usePlayerRefresh();
  const refreshRecords = useRecordRefresh();
  const book = useRecordBook();
  const now = useChainNow();
  const blockTime = useBlockTime();
  const tripRunning = useActivityStore((store) => isTripRunning(store.activities));
  const { state, machine } = useTransactionMachine();
  const opener = useContainerOpener();
  const [sold, setSold] = useState<Sale>();
  const [armed, setArmed] = useState<ArmedSale>();
  const [progress, setProgress] = useState<SaleProgress>();
  const [running, setRunning] = useState<SaleSource>();
  const [selected, setSelected] = useState<ReadonlySet<bigint>>(new Set());
  /** True while the foot asks whether ticked closed containers are sold unopened. */
  const [asking, setAsking] = useState(false);
  const retries = useRef(0);

  const owned = ownedVehicles(profile);
  const cargoes = useCargoes(owned);
  // An opening's content stays veiled until its reveal bursts: the rows keep it closed and the
  // holds' values keep what they showed (`reveal-veil.ts`).
  const veiled = useVeiledRecords();
  const shownCargoes = useHeldWhileVeiled(cargoes.value, veiled.size > 0);
  const cargoOf = (vehicleClass: ToolClass): Cargo | undefined =>
    shownCargoes?.[owned.indexOf(vehicleClass)];
  const holds = inventoryOf(book.records, profile);
  const closed = holds.flatMap((hold) => hold.unopened);
  const chosen = chosenItems(holds, selected);
  const chosenValue = chosen.reduce((total, item) => total + item.value, 0n);
  const chosenClosed = closedChosen(holds, selected);
  const reading = cargoReading(cargoes);
  // "Sell all" never sells a closed container: it stays in the hold (`sellAllSteps`).
  const booked = book.ready && !book.failed;
  const allSteps = sellAllSteps(
    owned.map((vehicleClass) => ({
      vehicleClass,
      hold: holds.find((hold) => hold.vehicleClass === vehicleClass),
      cargo: cargoOf(vehicleClass),
    })),
    booked,
  );
  const allValue = saleValue(allSteps);

  const currentHold = holds.find((hold) => hold.vehicleClass === vehicleOf(profile));
  const currentCargo = cargoOf(vehicleOf(profile));
  const lastDay =
    currentHold === undefined || currentCargo === undefined
      ? undefined
      : saleWarnings(
          currentHold,
          currentCargo.grams > 0n || currentCargo.value > 0n,
          now,
          instance.seasonEnd,
        ).find((warning): warning is LastDay => warning.kind === 'lastDay');
  // "Sell all" waits for the first read of the catches: it would hide a closed container. After
  // a failed read it is allowed with a warning, so a relayer outage never locks the cargo.
  const readingBook = !book.ready && !book.failed;
  const selling = isBusy(state) || progress !== undefined;
  const opening = isBusy(opener.state);
  const arrivesIn = secondsUntil(profile.arrivalTime, now);
  // No sale is sent before the chain has settled the arrival in Town (`townArrival`).
  const arrival = townArrival({
    location: locationOf(profile),
    arrivalTime: Number(profile.arrivalTime),
    now,
    blockTime,
    tripRunning,
  });
  const gate = saleGate({
    cargo: reading,
    readingBook,
    opening,
    arrivesIn,
    armed: armed !== undefined,
    arrival,
    sellable: allSteps.length > 0,
  });
  const locked = selling || opening || armed !== undefined;
  const saleLocked = locked || arrival.kind !== 'arrived';

  const sell = async (steps: readonly SaleStep[], source: SaleSource): Promise<void> => {
    if (steps.length === 0) return;
    setRunning(source);
    // The merchant weighs the load at his counter while the sale goes through (decoration).
    useMerchantStore.getState().startWeigh();
    setProgress({ done: 0, total: steps.length });
    const outcome = await runSale(machine, steps, {
      send: (step) =>
        step.kind === 'items'
          ? client.write(account, 'sellItems', [step.vehicleClass, [...step.recordIds]])
          : client.write(account, 'sellCargo', [step.vehicleClass]),
      confirm: (hash) => client.confirm(hash),
      describeFailure,
      onProgress: setProgress,
      // His reaction names the best of what was sold (`use-talk.ts`).
      onStepDone: (step) => {
        useSaleStore.getState().noteItemsSold(soldRecordIds([step]));
      },
    });
    setProgress(undefined);
    setRunning(undefined);
    if (outcome.done.length > 0) {
      setSold((previous) => ({ key: (previous?.key ?? 0) + 1, value: saleValue(outcome.done) }));
    }
    if (outcome.ok) {
      retries.current = 0;
    } else if (retriesOnArrival(outcome.failure.code, retries.current)) {
      // The chain has not reached the arrival in Town yet: the rest goes through then.
      retries.current += 1;
      setArmed({ steps: outcome.left, source });
    } else {
      retries.current = 0;
    }
    const soldIds = soldRecordIds(outcome.done);
    setSelected((previous) => toggled(previous, soldIds, false));
    // Coins, cargo, and the list follow at once; a failed read is caught up by the next one.
    await Promise.all([
      soldIds.length === 0 ? undefined : refreshRecords(soldIds, (raw) => raw.sold),
      refresh(),
    ]).catch(() => undefined);
  };
  const latestSell = useRef(sell);
  latestSell.current = sell;

  // A sale refused before the arrival is sent again once the chain's arrival time has passed.
  useEffect(() => {
    if (armed === undefined || selling || arrivesIn > 0) return;
    const timer = setTimeout(() => {
      setArmed(undefined);
      void latestSell.current(armed.steps, armed.source);
    }, ARRIVAL_MARGIN_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [armed, selling, arrivesIn]);

  const sellItems = (items: readonly ChosenItem[], source: SaleSource): void => {
    void sell(itemSaleSteps(items), source);
  };
  const sellAll = (): void => {
    void sell(allSteps, { kind: 'all' });
  };
  const sellChosen = (): void => {
    setAsking(false);
    sellItems(chosen, { kind: 'chosen' });
  };
  const choose = (ids: readonly bigint[], on: boolean): void => {
    setSelected((previous) => toggled(previous, ids, on));
  };

  const working = running ?? armed?.source;
  const progressLine = progress === undefined ? undefined : saleProgressLine(progress);
  const closedLine = closedContainersLine(closed.length);
  const shownHolds = holds.filter(
    (hold) => hold.items.length > 0 || (cargoOf(hold.vehicleClass)?.value ?? 0n) > 0n,
  );
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Merchant"
      className="dp-counter"
      help="Tick what to sell, or sell everything at once. Every sale counts toward your score on the Tycoon board."
      footer={
        asking && chosenClosed.length > 0 ? (
          <div className="dp-confirm">
            <Notice tone="warning">{closedSaleLine(chosenClosed.length)}</Notice>
            <div className="dp-confirm__actions">
              <Button disabled={saleLocked} onClick={sellChosen}>
                Sell unopened
              </Button>
              <Button
                tone="confirm"
                onClick={() => {
                  setAsking(false);
                  setSelected((previous) => toggled(previous, chosenClosed, false));
                }}
              >
                Keep them
              </Button>
            </div>
          </div>
        ) : (
          <div className="dp-sale-foot">
            <Button
              tone={chosen.length > 0 ? 'primary' : 'quiet'}
              busy={working?.kind === 'chosen'}
              disabled={chosen.length === 0 || saleLocked}
              onClick={() => {
                // A closed container goes unopened only after the player says so.
                if (chosenClosed.length > 0) setAsking(true);
                else sellChosen();
              }}
            >
              {sellSelectedLabel(chosen.length, chosenValue)}
            </Button>
            <Button
              tone={chosen.length > 0 ? 'quiet' : 'primary'}
              busy={working?.kind === 'all'}
              disabled={gate.kind !== 'ready' || saleLocked}
              onClick={sellAll}
            >
              {sellAllLabel(reading === 'loaded' && gate.kind === 'ready' ? allValue : undefined)}
            </Button>
          </div>
        )
      }
    >
      {state.failure === undefined || armed !== undefined || selling ? null : (
        <Notice tone="error">
          {state.failure.message} {state.failure.hint}
        </Notice>
      )}
      {sold === undefined ? null : (
        <div className="dp-tag-slot" role="status">
          <Tag key={sold.key} title="Sold" value={formatCoins(sold.value)} />
        </div>
      )}
      {progressLine === undefined ? null : <Spinner label={progressLine} />}
      {gate.kind === 'wait' && progressLine === undefined ? <Spinner label={gate.line} /> : null}
      {gate.kind === 'blocked' ? (
        <Notice tone={reading === 'failed' ? 'error' : 'info'}>{gate.line}</Notice>
      ) : null}
      {book.failed ? (
        <Notice tone="warning">
          Catches could not be read. Sell all still works, but it sells whole holds, closed
          containers too.
        </Notice>
      ) : null}
      {lastDay === undefined ? null : (
        <Notice tone="warning">
          The season ends in {formatDuration(lastDay.secondsLeft)}. Unsold cargo will not count.
        </Notice>
      )}
      {closedLine === undefined ? null : <Notice tone="warning">{closedLine}</Notice>}
      {opener.opening === undefined ? null : (
        <ContainerOpening
          key={opener.opening.key}
          recordId={opener.opening.recordId}
          container={opener.opening.container}
          state={opener.state}
          content={opener.opening.content}
        />
      )}

      {shownHolds.map((hold) => (
        <section key={hold.vehicleClass} className="dp-sale-hold">
          <div className="dp-sale-head dp-on-stone">
            <RowList label={`${vehicleByClass(hold.vehicleClass).name} hold`}>
              <HoldHead
                hold={hold}
                cargo={cargoOf(hold.vehicleClass)}
                selected={selected}
                disabled={saleLocked}
                onChoose={choose}
              />
            </RowList>
          </div>
          {hold.items.length === 0 ? null : (
            <RowList label={`Catches in the ${vehicleByClass(hold.vehicleClass).name}`}>
              {listed(hold).map((held) => (
                <CatchRow
                  key={held.record.id.toString()}
                  held={held}
                  selected={selected.has(held.record.id)}
                  disabled={locked}
                  saleDisabled={saleLocked}
                  opening={opening}
                  veiled={veiled.has(held.record.id)}
                  selling={working?.kind === 'row' && working.recordId === held.record.id}
                  onChoose={(on) => {
                    choose([held.record.id], on);
                  }}
                  onSell={() => {
                    sellItems([chosenItem(hold, held)], { kind: 'row', recordId: held.record.id });
                  }}
                  onOpen={(recordId, container) => {
                    void opener.open(recordId, container);
                  }}
                />
              ))}
            </RowList>
          )}
        </section>
      ))}
    </Sheet>
  );
}
