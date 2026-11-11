import { CELL_COOLDOWN_SECONDS, CELL_COUNT, ZONES, cellZone } from '@deeppull/game-data';

import { formatCell, formatDuration } from '../../lib/format.ts';
import { secondsUntil } from '../../lib/time.ts';

export interface CellGridProps {
  readonly selected: number | undefined;
  readonly onSelect: (cell: number) => void;
  /** Cable level of the player: it decides which zones can be reached. */
  readonly cableLevel: number;
  /** Cell index to the time of its last cast, for the cells that may still be murky. */
  readonly cooldowns: ReadonlyMap<number, number>;
  /** The current chain time in seconds. */
  readonly now: number;
  /** True while a cast is under way: the target cannot change. */
  readonly disabled: boolean;
}

const SECONDS_PER_MINUTE = 60;
const CELLS = Array.from({ length: CELL_COUNT }, (_, cell) => cell);

/**
 * The lakebed as a 12 by 12 grid of targets. It shows public facts only: the zone of a cell,
 * whether the cable reaches it, and how long it stays murky after a cast. What a cell holds
 * is encrypted and appears nowhere.
 */
export function CellGrid({
  selected,
  onSelect,
  cableLevel,
  cooldowns,
  now,
  disabled,
}: CellGridProps) {
  return (
    <div className="dp-grid" role="group" aria-label="Lakebed cells">
      {CELLS.map((cell) => {
        const zone = ZONES[cellZone(cell)];
        const reachable = cableLevel >= zone.cableLevel;
        const lastCastAt = cooldowns.get(cell);
        const murkySeconds =
          lastCastAt === undefined ? 0 : secondsUntil(lastCastAt + CELL_COOLDOWN_SECONDS, now);
        const murky = murkySeconds > 0;

        const classes = ['dp-cell', `dp-cell--zone-${zone.id}`];
        if (cell === selected) classes.push('dp-cell--selected');
        if (murky) classes.push('dp-cell--murky');
        if (!reachable) classes.push('dp-cell--far');

        let state = '';
        if (!reachable) state = ', out of reach';
        else if (murky) state = `, murky for ${formatDuration(murkySeconds)}`;
        const label = `${formatCell(cell)}, ${zone.name}${state}`;

        return (
          <button
            key={cell}
            type="button"
            className={classes.join(' ')}
            disabled={disabled || !reachable}
            aria-pressed={cell === selected}
            aria-label={label}
            title={label}
            onClick={() => {
              onSelect(cell);
            }}
          >
            {murky ? `${Math.ceil(murkySeconds / SECONDS_PER_MINUTE)}m` : null}
          </button>
        );
      })}
    </div>
  );
}
