import { LOCATIONS } from '@deeppull/game-data';
import { Meter, Panel } from '@deeppull/ui';
import { useState } from 'react';

import { usePlay } from '../../app/PlayContext.tsx';
import { formatDuration } from '../../lib/format.ts';

export interface TravelProgressProps {
  /** Seconds until the player arrives. */
  readonly remaining: number;
}

/**
 * The trip that is under way. The contract fixes the arrival time when the player sets off;
 * nothing can be done at either end until then.
 */
export function TravelProgress({ remaining }: TravelProgressProps) {
  const { profile } = usePlay();
  // The length of the trip is not stored on chain: the bar starts at what was left when the
  // screen opened.
  const [total] = useState(remaining);
  const destination = LOCATIONS.find((candidate) => candidate.id === profile.location);
  return (
    <Panel title={`On the road to ${destination?.name ?? 'your destination'}`}>
      <Meter
        label="Arriving"
        value={total - remaining}
        max={total}
        valueText={`in ${formatDuration(remaining)}`}
      />
      <p>
        The road takes its time: the game holds every trip to a minimum travel time, so nobody is at
        two lakes at once.
      </p>
    </Panel>
  );
}
