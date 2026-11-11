import { seasonPhase, type SeasonInstance } from '@deeppull/fhe-client';
import type { StatusTone } from '@deeppull/ui';

import { formatDuration } from '../../lib/format.ts';

/** Words of the season selector on the landing screen. */

const SEASON_LABELS: Readonly<Record<string, string>> = {
  live: 'Live season',
  showcase: 'Showcase',
};

/** The name a player reads for a season instance: `Live season`, `Showcase`. */
export function seasonLabel(season: string): string {
  return SEASON_LABELS[season] ?? `${season.charAt(0).toUpperCase()}${season.slice(1)}`;
}

/** Whether a season is open, in words: `Ends in 2 days`. */
export function seasonStatus(
  instance: SeasonInstance,
  nowSeconds: number,
): { readonly tone: StatusTone; readonly text: string } {
  switch (seasonPhase(instance, nowSeconds)) {
    case 'upcoming':
      return {
        tone: 'warning',
        text: `Starts in ${formatDuration(instance.seasonStart - nowSeconds)}`,
      };
    case 'running':
      return { tone: 'good', text: `Ends in ${formatDuration(instance.seasonEnd - nowSeconds)}` };
    case 'ended':
      return { tone: 'neutral', text: 'Over' };
  }
}
