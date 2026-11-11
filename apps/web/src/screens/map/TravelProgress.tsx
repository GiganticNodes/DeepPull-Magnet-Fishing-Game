import { LOCATIONS } from '@deeppull/game-data';
import { Gauge, MapIcon } from '@deeppull/ui';
import { useState } from 'react';

import { usePlay } from '../../app/PlayContext.tsx';
import { formatDuration } from '../../lib/format.ts';

export interface TravelProgressProps {
  /** Seconds until the player arrives. */
  readonly remaining: number;
}

/**
 * The trip that is under way, at the top of the screen: where to, and how long until the
 * arrival the contract fixed when the player set off.
 */
export function TravelProgress({ remaining }: TravelProgressProps) {
  const { profile } = usePlay();
  // The length of the trip is not stored on chain: the bar starts at what was left when the
  // trip came into view.
  const [total] = useState(remaining);
  const destination =
    LOCATIONS.find((candidate) => candidate.id === profile.location)?.name ?? 'Destination';
  return (
    <div className="dp-trip">
      <span className="dp-trip__place">{destination}</span>
      <Gauge
        label={`Arriving at ${destination}`}
        icon={<MapIcon />}
        value={total - remaining}
        max={total}
        valueText={`in ${formatDuration(remaining)}`}
        showValue
      />
    </div>
  );
}
