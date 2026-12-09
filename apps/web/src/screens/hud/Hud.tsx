import { cargoCapacityGrams, isLevel, vehicleByClass } from '@deeppull/game-data';
import {
  Badge,
  CargoIcon,
  CoinIcon,
  DetectorIcon,
  FuelIcon,
  Gauge,
  LockIcon,
  MapIcon,
  MossTuft,
  Notice,
  Stat,
} from '@deeppull/ui';
import type { ReactNode } from 'react';
import { useConnectors } from 'wagmi';

import { useGame } from '../../app/GameContext.tsx';
import { isJudgeConnector } from '../../app/judge-connector.ts';
import { usePlay } from '../../app/PlayContext.tsx';
import { useScanCharges } from '../../chain/use-player.ts';
import { useRecordBook } from '../../chain/use-record-book.ts';
import { useCargo, useCoins } from '../../chain/use-secrets.ts';
import { formatCoins, formatPercent, formatWeight } from '../../lib/format.ts';
import { useOpeningVeiled } from '../../systems/container-reveal/reveal-veil.ts';
import { detectorOf } from '../../systems/lake-tools.ts';
import { tankShare } from '../../systems/shop-offers.ts';
import { vehicleOf } from '../../systems/travel.ts';
import { Minimap } from './Minimap.tsx';
import { GasWarning } from './SessionGas.tsx';
import { TransactionChip } from './TransactionChip.tsx';
import { useCoinTicks } from './use-coin-ticks.ts';
import { useRevealHold, useRevealPending } from './use-reveal-hold.ts';
import { WorldClock } from './WorldClock.tsx';

/** A value that is still being decrypted: a turning ring, named for screen readers. */
function Decrypting() {
  return (
    <span className="dp-hud__wait">
      <span className="dp-chip__ring" aria-hidden="true" />
      <span className="dp-sr-only">decrypting</span>
    </span>
  );
}

/** The coin balance: encrypted on chain, decrypted here for the wallet only. */
function CoinBalance() {
  const coins = useCoins();
  // A cast's coins show once its magnet is out of the water, not before.
  const shown = useRevealHold(coins.value, useRevealPending());
  useCoinTicks(shown);
  if (coins.isError) return <Notice tone="error">Coins could not be decrypted. Retrying.</Notice>;
  return (
    <Stat
      label="Coins"
      icon={<CoinIcon />}
      value={shown === undefined ? <Decrypting /> : formatCoins(shown)}
      size="xl"
      tone="brass"
    />
  );
}

/** The hold of the vehicle the player drives: weight against capacity, and what it is worth. */
function CargoLine() {
  const { profile } = usePlay();
  const vehicleClass = vehicleOf(profile);
  const cargo = useCargo(vehicleClass);
  const level = profile.cargoLevel[vehicleClass - 1] ?? 0;
  const capacity = isLevel(level) ? cargoCapacityGrams(vehicleClass, level) : 0;
  // A cast's catch goes into the hold once its magnet is out of the water, not before, and an
  // opened container's content once its reveal bursts open (`reveal-veil.ts`).
  const casting = useRevealPending();
  const pending = useOpeningVeiled() || casting;
  const shownGrams = useRevealHold(cargo.value?.grams, pending);
  const shownValue = useRevealHold(cargo.value?.value, pending);

  if (cargo.isError) return <Notice tone="error">Cargo could not be decrypted. Retrying.</Notice>;
  if (shownGrams === undefined || shownValue === undefined) {
    return <Stat label="Cargo" icon={<CargoIcon />} value={<Decrypting />} />;
  }
  const grams = Number(shownGrams);
  return (
    <div className="dp-hud__line">
      <Gauge
        label="Cargo"
        icon={<CargoIcon />}
        value={grams}
        max={capacity}
        valueText={`${formatWeight(grams)} / ${formatWeight(capacity)}`}
        showValue
      />
      <Stat label="Cargo value" icon={<CoinIcon />} value={formatCoins(shownValue)} />
    </div>
  );
}

/** The tank of the vehicle the player drives. The starter car has none. */
function FuelGauge() {
  const { profile } = usePlay();
  const vehicleClass = vehicleOf(profile);
  if (vehicleByClass(vehicleClass).tankUnits === 0) return null;
  const share = tankShare(profile, vehicleClass);
  return (
    <span className="dp-hud__fuel">
      <Gauge
        label="Fuel"
        icon={<FuelIcon />}
        value={Math.round(share * 100)}
        max={100}
        valueText={formatPercent(share)}
      />
    </span>
  );
}

/** Detector charges once the player owns a detector, and the treasure maps once there are any. */
function ToolStats() {
  const { wallet, profile } = usePlay();
  const charges = useScanCharges(wallet);
  // A Torn Treasure Map from a container counts once its reveal bursts open.
  const mapCount = useRevealHold(useRecordBook().mapCount, useOpeningVeiled());
  const detector = detectorOf(profile.detectorLevel);
  const scans =
    detector === undefined || charges.data === undefined ? null : (
      <Stat
        label="Detector charges"
        icon={<DetectorIcon />}
        value={`${charges.data.charges} / ${detector.maxCharges}`}
      />
    );
  const maps =
    mapCount === undefined || mapCount === 0n ? null : (
      <Stat label="Treasure maps" icon={<MapIcon />} value={mapCount.toString()} />
    );
  if (scans === null && maps === null) return null;
  return (
    <div className="dp-hud__line">
      {scans}
      {maps}
    </div>
  );
}

/** What the player must keep in mind about this tab: a judge wallet, or a chain without FHE. */
function TabMarks() {
  const { network } = useGame();
  const judge = useConnectors().some(isJudgeConnector);
  return (
    <>
      {network.encrypted ? null : <Badge tone="warning">Local chain, not encrypted</Badge>}
      {judge ? <Badge tone="warning">Judge wallet</Badge> : null}
    </>
  );
}

/**
 * The HUD (ADR 0004): the player's values at the top left (the coins on a sand slab with the
 * lock of a private value, the hold, the tank and the tools on a slate one); at the top right the
 * transaction chip and the time of day, with the minimap under them; and between them whatever
 * the game board puts there (the trip under way, the season start). The gas warning shows only
 * when the session key runs low.
 *
 * @param panelOpen True while a panel covers the world: the minimap stops drawing.
 */
export function Hud({
  children,
  panelOpen = false,
}: {
  readonly children?: ReactNode;
  readonly panelOpen?: boolean;
}) {
  return (
    <div className="dp-top">
      <section className="dp-hud" aria-label="Your angler">
        <div className="dp-hud__coins dp-slab dp-slab--md dp-slab--plain dp-stone--sand dp-on-sand">
          <CoinBalance />
          <span
            className="dp-hud__lock dp-slab dp-slab--sm dp-slab--plain dp-stone--pebble"
            aria-hidden="true"
          >
            <LockIcon />
          </span>
          <MossTuft className="dp-hud__moss" size={30} variant={2} />
        </div>
        <div className="dp-hud__values dp-slab dp-slab--md dp-stone--slate dp-on-slate">
          <CargoLine />
          <FuelGauge />
          <ToolStats />
        </div>
        <GasWarning />
      </section>
      <div className="dp-top__center">{children}</div>
      <div className="dp-top__side">
        <div className="dp-status">
          <TabMarks />
          <TransactionChip />
          <WorldClock />
        </div>
        <Minimap hidden={panelOpen} />
      </div>
    </div>
  );
}
