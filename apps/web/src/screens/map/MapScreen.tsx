import { vehicleByClass, type LocationId, type ToolClass } from '@deeppull/game-data';
import { Button, Card, Notice, Panel, Spinner } from '@deeppull/ui';
import { useState } from 'react';

import { useGame } from '../../app/GameContext.tsx';
import { usePlay } from '../../app/PlayContext.tsx';
import { describeFailure } from '../../chain/errors.ts';
import { isBusy, runTransaction } from '../../chain/transaction-machine.ts';
import { usePlayerRefresh } from '../../chain/use-player.ts';
import { useTransactionMachine } from '../../chain/use-transaction.ts';
import { formatCoins, formatDistance, formatDuration, formatPercent } from '../../lib/format.ts';
import { usePlayerStore } from '../../state/player-store.ts';
import { setOff } from '../../systems/driving/drive-store.ts';
import {
  locationOf,
  needsTow,
  selectableVehicles,
  towSeconds,
  travelOptions,
  vehicleOf,
  type TravelOption,
} from '../../systems/travel.ts';

/** Why a trip cannot start, in the words of the map. */
function blockerText(option: TravelOption, vehicleName: string, inTown: boolean): string {
  switch (option.blocker) {
    case 'permit':
      return `You need the ${option.destination.name} permit. The merchant in Town sells it.`;
    case 'vehicle':
      return `The road to ${option.destination.name} does not take the ${vehicleName}.`;
    case 'fuel':
      return inTown
        ? 'The tank does not cover this trip. Fill up at the workshop.'
        : 'The tank does not cover this trip.';
    case undefined:
      return '';
  }
}

/** How much of a full tank a trip burns. */
function fuelText(option: TravelOption, tankUnits: number): string {
  if (option.fuelNeeded === 0 || tankUnits === 0) return 'No fuel needed';
  return `Burns ${formatPercent(option.fuelNeeded / tankUnits)} of a full tank`;
}

/**
 * The map: every place the player can set off for, with the distance, the minimum travel
 * time, and the fuel of the chosen vehicle. Setting off is one transaction of the session key.
 */
export function MapScreen() {
  const { client } = useGame();
  const { account, profile } = usePlay();
  const refresh = usePlayerRefresh();
  const openPanel = usePlayerStore((store) => store.openPanel);
  const { state, machine } = useTransactionMachine();
  const [chosen, setChosen] = useState<ToolClass>();

  const from = locationOf(profile);
  const vehicles = selectableVehicles(profile);
  const vehicleClass =
    chosen !== undefined && vehicles.includes(chosen) ? chosen : vehicleOf(profile);
  const vehicle = vehicleByClass(vehicleClass);
  const busy = isBusy(state);
  const stranded = needsTow(profile);

  // The vehicle waits at the start of the route until the world shows the mined trip, and
  // goes back where it stood if the transaction fails (open world plan ruling 2).
  const drive = async (destination: LocationId): Promise<void> => {
    const outcome = await setOff({ from, to: destination, vehicleClass, tow: false }, () =>
      runTransaction(machine, {
        action: 'travel',
        submit: () => client.write(account, 'travel', [destination, vehicleClass]),
        confirm: (hash) => client.confirm(hash),
        describeFailure,
      }),
    );
    await refresh();
    if (outcome.ok) openPanel(destination === 0 ? 'merchant' : 'fishing');
  };

  const callTow = async (): Promise<void> => {
    const outcome = await setOff({ from, to: 0, vehicleClass: vehicleOf(profile), tow: true }, () =>
      runTransaction(machine, {
        action: 'tow',
        submit: () => client.write(account, 'towToTown', []),
        confirm: (hash) => client.confirm(hash),
        describeFailure,
      }),
    );
    await refresh();
    if (outcome.ok) openPanel('merchant');
  };

  return (
    <Panel title="Map">
      {vehicles.length > 1 ? (
        <div className="dp-row" role="group" aria-label="Vehicle for the trip">
          {vehicles.map((candidate) => (
            <Button
              key={candidate}
              tone={candidate === vehicleClass ? 'primary' : 'quiet'}
              aria-pressed={candidate === vehicleClass}
              disabled={busy}
              onClick={() => {
                setChosen(candidate);
              }}
            >
              {vehicleByClass(candidate).name}
            </Button>
          ))}
        </div>
      ) : null}

      <div className="dp-cards">
        {travelOptions(profile, vehicleClass).map((option) => (
          <Card
            key={option.destination.id}
            title={option.destination.name}
            subtitle={`${formatDistance(option.meters)}, at least ${formatDuration(option.seconds)}`}
          >
            <div className="dp-stack">
              <span>{fuelText(option, vehicle.tankUnits)}</span>
              {option.destination.shared ? (
                <span>One lakebed for everybody: other anglers fish the same cells.</span>
              ) : null}
              {option.blocker === undefined ? (
                <Button
                  busy={busy}
                  onClick={() => void drive(option.destination.id)}
                  aria-label={`Drive to ${option.destination.name}`}
                >
                  Drive there
                </Button>
              ) : (
                <Notice tone="warning">{blockerText(option, vehicle.name, from === 0)}</Notice>
              )}
            </div>
          </Card>
        ))}
      </div>

      {stranded ? (
        <div className="dp-stack">
          <Notice tone="warning">
            The tank does not reach Town. The tow truck brings the {vehicle.name} home in{' '}
            {formatDuration(towSeconds(from))} for {formatCoins(BigInt(vehicle.towFee))} coins.
          </Notice>
          <Button tone="quiet" busy={busy} onClick={() => void callTow()}>
            Call the tow truck
          </Button>
        </div>
      ) : null}

      {state.phase === 'preparing' || state.phase === 'pending' ? (
        <Spinner label="Setting off" />
      ) : null}
      {state.failure === undefined ? null : (
        <Notice tone="error">
          {state.failure.message} {state.failure.hint}
        </Notice>
      )}
    </Panel>
  );
}
