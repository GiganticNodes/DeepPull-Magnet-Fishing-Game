import { CELL_COOLDOWN_SECONDS, CELL_COUNT, ZONES, cellZone } from '@deeppull/game-data';

import type { CellKnowledge } from '../../knowledge/cell-knowledge.ts';
import { secondsUntil } from '../../lib/time.ts';
import { cellLabel } from './cell-label.ts';

export interface CellGridProps {
  readonly selected: number | undefined;
  readonly onSelect: (cell: number) => void;
  /** Cable level of the player: it decides which zones can be reached. */
  readonly cableLevel: number;
  /** Cell index to the time of its last cast, for the cells that may still be murky. */
  readonly cooldowns: ReadonlyMap<number, number>;
  /** What the player privately knows, by cell. */
  readonly knowledge: ReadonlyMap<number, CellKnowledge>;
  /** Cells to highlight, such as the window of a detector scan. */
  readonly highlighted?: ReadonlySet<number>;
  /** The current chain time in seconds. */
  readonly now: number;
  /** True while a move is under way: the target cannot change. */
  readonly disabled: boolean;
}

const SECONDS_PER_MINUTE = 60;
const CELLS = Array.from({ length: CELL_COUNT }, (_, cell) => cell);
const SIGNAL_CLASS = ['nothing', 'metal', 'valuable'] as const;

/** The marks of what the player knows about a cell. They carry no text: the label does. */
function KnowledgeMarks({ knowledge }: { readonly knowledge: CellKnowledge | undefined }) {
  if (knowledge === undefined) return null;
  const { stuck, signal, treasure } = knowledge;
  return (
    <>
      {stuck === undefined ? null : (
        <span
          aria-hidden="true"
          className={[
            'dp-cell__stuck',
            `dp-cell__stuck--${stuck.strain}`,
            stuck.liftable ? 'dp-cell__stuck--liftable' : '',
            stuck.stale ? 'dp-cell__mark--stale' : '',
          ].join(' ')}
        />
      )}
      {signal === undefined || signal.value === 0 ? null : (
        <span
          aria-hidden="true"
          className={[
            'dp-cell__signal',
            `dp-cell__signal--${SIGNAL_CLASS[signal.value] ?? 'metal'}`,
            signal.stale ? 'dp-cell__mark--stale' : '',
          ].join(' ')}
        />
      )}
      {treasure === undefined ? null : <span aria-hidden="true" className="dp-cell__treasure" />}
    </>
  );
}

/**
 * The lakebed as a 12 by 12 grid of targets. It shows the public facts of a cell (zone, reach,
 * murk after a cast) and what this player privately learned about it. What a cell holds is
 * encrypted and appears nowhere else.
 */
export function CellGrid({
  selected,
  onSelect,
  cableLevel,
  cooldowns,
  knowledge,
  highlighted,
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
        const known = knowledge.get(cell);

        const classes = ['dp-cell', `dp-cell--zone-${zone.id}`];
        if (cell === selected) classes.push('dp-cell--selected');
        if (murkySeconds > 0) classes.push('dp-cell--murky');
        if (!reachable) classes.push('dp-cell--far');
        if (highlighted?.has(cell) === true) classes.push('dp-cell--highlighted');

        const label = cellLabel({ cell, zone, reachable, murkySeconds, knowledge: known, now });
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
            {murkySeconds > 0 ? `${Math.ceil(murkySeconds / SECONDS_PER_MINUTE)}m` : null}
            <KnowledgeMarks knowledge={known} />
          </button>
        );
      })}
    </div>
  );
}
