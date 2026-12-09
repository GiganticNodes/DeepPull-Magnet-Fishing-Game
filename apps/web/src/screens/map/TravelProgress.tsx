import { LOCATIONS } from '@deeppull/game-data';
import { ClockIcon, Gauge, IconButton, Stat } from '@deeppull/ui';

import './travel-progress.css';

import { usePlay } from '../../app/PlayContext.tsx';
import { formatDistance } from '../../lib/format.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { useDriveStore } from '../../systems/driving/drive-store.ts';
import { useTripReadout } from '../../systems/driving/use-trip-readout.ts';
import { BackOnRoadIcon, RoadIcon, SteeringWheelIcon } from './trip-icons.tsx';
import { formatCountdown, roundedMeters } from './trip-values.ts';

export interface TravelProgressProps {
  /** Seconds until the chain lets the player act at the destination. */
  readonly remaining: number;
}

/**
 * The trip under way, at the top of the screen as values (ADR 0004): where to, the distance
 * left on a gauge, and the countdown to the arrival time the contract fixed. While a vehicle is
 * in the world, "Drive for me" follows the road at the normal pace, and "Back on the road"
 * appears when the vehicle is lost or tipped over. A tow drives itself.
 */
export function TravelProgress({ remaining }: TravelProgressProps) {
  const { profile } = usePlay();
  const trip = useWorldStore((store) => store.trip);
  const autoDrive = useDriveStore((store) => store.autoDrive);
  const setAutoDrive = useDriveStore((store) => store.setAutoDrive);
  const requestRescue = useDriveStore((store) => store.requestRescue);
  const readout = useTripReadout();

  const destinationId = trip?.to ?? profile.location;
  const destination = LOCATIONS.find((candidate) => candidate.id === destinationId)?.name ?? 'Road';
  const left = roundedMeters(readout.total - readout.covered);
  const drivable = readout.present && trip !== undefined && !trip.tow;

  return (
    <div
      className="dp-trip dp-slab dp-slab--md dp-slab--plain dp-stone--stone"
      role="group"
      aria-label={`Trip to ${destination}`}
    >
      <span className="dp-trip__place dp-plank dp-stone--brick">{destination}</span>
      <Gauge
        label="Distance left"
        icon={<RoadIcon />}
        value={readout.covered}
        max={readout.total}
        valueText={formatDistance(left)}
        showValue
      />
      <Stat label="Arrival" icon={<ClockIcon />} value={formatCountdown(remaining)} />
      {drivable ? (
        <span className="dp-trip__controls">
          <IconButton
            label="Drive for me"
            icon={<SteeringWheelIcon />}
            aria-pressed={autoDrive}
            onClick={() => {
              setAutoDrive(!autoDrive);
            }}
          />
          {readout.rescue ? (
            <IconButton
              label="Back on the road"
              icon={<BackOnRoadIcon />}
              onClick={requestRescue}
            />
          ) : null}
        </span>
      ) : null}
    </div>
  );
}
