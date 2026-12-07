import { vehicleByClass, type LocationId, type ToolClass } from '@deeppull/game-data';
import { Button, LockIcon, Notice, Row, RowList, Sheet } from '@deeppull/ui';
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
import { TravelPostRows } from '../fast-travel/TravelPostRows.tsx';
import { closePanel, type MapTripsClosed, type SheetPanelProps } from '../panels.ts';
import { WorldMap } from './WorldMap.tsx';

/** Why a trip cannot start, in a few words that follow the facts of the destination. */
function blockerText(option: TravelOption, vehicleName: string): string | undefined {
  switch (option.blocker) {
    case 'vehicle':
      return `closed to the ${vehicleName}`;
    case 'fuel':
      return 'not enough fuel';
    case undefined:
      return undefined;
  }
}

/** The facts of a destination under its name: distance, fuel, and what stands in the way. */
function destinationMeta(option: TravelOption, vehicleName: string, tankUnits: number): string {
  const parts = [formatDistance(option.meters)];
  if (option.fuelNeeded > 0 && tankUnits > 0) {
    parts.push(`${formatPercent(option.fuelNeeded / tankUnits)} of the tank`);
  }
  if (option.destination.shared) parts.push('shared lakebed');
  const blocker = blockerText(option, vehicleName);
  if (blocker !== undefined) parts.push(blocker);
  return parts.join(', ');
}

/** Why the map's trips wait, in one short line. */
export const TRIPS_CLOSED_TEXT: Readonly<Record<MapTripsClosed, string>> = {
  road: 'Your trip is under way. New trips start once you arrive.',
  ended: 'The season is over. No more trips.',
};

/** Closes the map once its trip is on its way, unless the player opened something else. */
function closeMap(): void {
  if (usePlayerStore.getState().panel === 'map') closePanel();
}

export interface MapScreenProps extends SheetPanelProps {
  /** Why trips cannot start now (on the road, after the season end), if they cannot. */
  readonly tripsClosed?: MapTripsClosed | undefined;
}

/**
 * The map: the region with the waypoint and its route (`WorldMap`), and every place the player
 * can set off for, with the distance, the minimum travel time, and the fuel of the chosen
 * vehicle. Setting off is one transaction of the session key; the waypoint never is. The map
 * opens everywhere (bug 162): on the road and after the season end it shows the region, the
 * waypoint, and the destinations, and its trips wait.
 */
export function MapScreen({ open, onClose, tripsClosed }: MapScreenProps) {
  const { client } = useGame();
  const { account, profile } = usePlay();
  const refresh = usePlayerRefresh();
  const { state, machine } = useTransactionMachine();
  const [chosen, setChosen] = useState<ToolClass>();

  const from = locationOf(profile);
  const vehicles = selectableVehicles(profile);
  const vehicleClass =
    chosen !== undefined && vehicles.includes(chosen) ? chosen : vehicleOf(profile);
  const vehicle = vehicleByClass(vehicleClass);
  const busy = isBusy(state);
  const stranded = tripsClosed === undefined && needsTow(profile);

  // The vehicle waits at the start of the route until the world shows the mined trip, and
  // goes back where it stood if the transaction fails (open world plan ruling 2). Then "Drive
  // for me" takes it to the destination's landing unless the player takes the wheel, and the
  // destination's counter opens on arrival (`map-trip.ts`). The map closes as the trip starts.
  const drive = async (destination: LocationId): Promise<void> => {
    const outcome = await setOff({ from, to: destination, vehicleClass, tow: false }, () =>
      runTransaction(machine, {
        action: 'travel',
        submit: () => client.write(account, 'travel', [destination, vehicleClass]),
        confirm: (hash) => client.confirm(hash),
        describeFailure,
      }),
    );
    if (outcome.ok) closeMap();
    await refresh();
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
    if (outcome.ok) closeMap();
    await refresh();
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Map"
      help="Tap the map to set a waypoint. A trip takes at least the time shown."
      className="dp-sheet--map"
      footer={
        stranded ? (
          <Button busy={busy} onClick={() => void callTow()}>
            Call the tow truck
          </Button>
        ) : undefined
      }
    >
      <WorldMap />
      {tripsClosed === undefined ? null : <Notice>{TRIPS_CLOSED_TEXT[tripsClosed]}</Notice>}
      {state.failure === undefined ? null : (
        <Notice tone="error">
          {state.failure.message} {state.failure.hint}
        </Notice>
      )}
      {vehicles.length > 1 ? (
        <div className="dp-segments" role="group" aria-label="Vehicle for the trip">
          {vehicles.map((candidate) => (
            <Button
              key={candidate}
              tone="quiet"
              aria-pressed={candidate === vehicleClass}
              disabled={busy || tripsClosed !== undefined}
              onClick={() => {
                setChosen(candidate);
              }}
            >
              {vehicleByClass(candidate).name}
            </Button>
          ))}
        </div>
      ) : null}

      {stranded ? (
        <>
          <Notice tone="warning">The tank does not reach Town.</Notice>
          <RowList label="Tow truck">
            <Row
              label="Tow to Town"
              meta={formatDuration(towSeconds(from))}
              value={formatCoins(BigInt(vehicle.towFee))}
              unit="coins"
            />
          </RowList>
        </>
      ) : null}

      {/* The travel posts the player marked (ADR 0011): fast travel, with the same trip rules. */}
      <TravelPostRows />

      <RowList label="Destinations">
        {travelOptions(profile, vehicleClass).map((option) => (
          <Row
            key={option.destination.id}
            icon={option.blocker === undefined ? undefined : <LockIcon />}
            label={option.destination.name}
            meta={destinationMeta(option, vehicle.name, vehicle.tankUnits)}
            value={formatDuration(option.seconds)}
            action={
              option.blocker === undefined && tripsClosed === undefined ? (
                <Button
                  tone="quiet"
                  busy={busy}
                  onClick={() => void drive(option.destination.id)}
                  aria-label={`Drive to ${option.destination.name}`}
                >
                  Drive
                </Button>
              ) : undefined
            }
          />
        ))}
      </RowList>
    </Sheet>
  );
}
