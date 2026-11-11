import { LOCATIONS, cargoCapacityGrams, isLevel, vehicleByClass } from '@deeppull/game-data';
import { Badge, Button, Meter, Notice, Panel, Spinner } from '@deeppull/ui';
import { useDisconnect } from 'wagmi';

import { usePlay } from '../../app/PlayContext.tsx';
import { useCargo, useCoins } from '../../chain/use-secrets.ts';
import { formatCoins, formatPercent, formatWeight, shortAddress } from '../../lib/format.ts';
import { tankShare } from '../../systems/shop-offers.ts';
import { vehicleOf } from '../../systems/travel.ts';
import { SessionGas } from './SessionGas.tsx';

/** The coin balance: encrypted on chain, decrypted here for the wallet only. */
function CoinBalance() {
  const coins = useCoins();
  if (coins.isError) return <Notice tone="error">Your coins could not be decrypted.</Notice>;
  return coins.value === undefined ? (
    <Spinner label="Decrypting your coins" />
  ) : (
    <strong>{formatCoins(coins.value)} coins</strong>
  );
}

/** The hold of the vehicle the player drives: weight against capacity, and what it is worth. */
function CargoBar() {
  const { profile } = usePlay();
  const vehicleClass = vehicleOf(profile);
  const cargo = useCargo(vehicleClass);
  const level = profile.cargoLevel[vehicleClass - 1] ?? 0;
  const capacity = isLevel(level) ? cargoCapacityGrams(vehicleClass, level) : 0;

  if (cargo.isError) return <Notice tone="error">Your cargo could not be decrypted.</Notice>;
  if (cargo.value === undefined) return <Spinner label="Decrypting your cargo" />;
  const grams = Number(cargo.value.grams);
  return (
    <Meter
      label="Cargo"
      value={grams}
      max={capacity}
      valueText={`${formatWeight(grams)} of ${formatWeight(capacity)}, worth ${formatCoins(cargo.value.value)} coins`}
    />
  );
}

/** The tank of the vehicle the player drives. The starter car has none. */
function FuelGauge() {
  const { profile } = usePlay();
  const vehicleClass = vehicleOf(profile);
  if (vehicleByClass(vehicleClass).tankUnits === 0) return null;
  const share = tankShare(profile, vehicleClass);
  return <Meter label="Fuel" value={share} max={1} valueText={formatPercent(share)} />;
}

/** Who is playing, where they are, what they drive, and what they own. */
export function Hud({ traveling }: { readonly traveling: boolean }) {
  const { wallet, profile } = usePlay();
  const { mutate: disconnect } = useDisconnect();
  const location = LOCATIONS.find((candidate) => candidate.id === profile.location);
  const place = location?.name ?? 'Somewhere';
  return (
    <Panel
      title="Your angler"
      className="dp-hud"
      actions={
        <Button
          tone="quiet"
          onClick={() => {
            disconnect();
          }}
        >
          Disconnect
        </Button>
      }
    >
      <div className="dp-hud__grid">
        <div className="dp-stack">
          <p className="dp-row">
            <Badge>{shortAddress(wallet)}</Badge>
            <Badge tone={traveling ? 'warning' : 'good'}>
              {traveling ? `On the road to ${place}` : place}
            </Badge>
            <Badge>{vehicleByClass(vehicleOf(profile)).name}</Badge>
          </p>
          <CoinBalance />
          <SessionGas />
        </div>
        <div className="dp-hud__meters">
          <CargoBar />
          <FuelGauge />
        </div>
      </div>
    </Panel>
  );
}
